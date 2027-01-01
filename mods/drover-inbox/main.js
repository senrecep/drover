// The inbox: no spaces, only the agents still asking for attention, as cards, latest news first.
// Below: Working (busy agents, folded) and Settled (put away by hand until new work brings them back).
// Settled lives on the agent's own terminal as `settled=<ms>:<turn>`: it ends with the terminal, every mod
// sees it, and a turn ended since says there was new work even while no window watched. Looking doesn't count.
// A mod pane has a card too if its mod asks (`inbox: true` in
// shared("<mod>.program")): it goes by what its mod reports as an agent does. It's a view whose state lives elsewhere, so
// Settle closes it: no Settled, no Undo, no pin and no drag.
// Snoozed: `snoozed=<wake ms>` hides an agent, working or not, on a shelf of its own until then, and it wakes
// where it was, marked Woke until looked at. It shows meanwhile while it needs the person; a failure, a new turn in
// view, Wake, a pin or Settle ends it.

import { View } from "gpui-kit";
import { v_flex, InputState } from "gpui-base";
import { agents, terminals, panes, spaces, focused, hc, exec, checking, notify, theme, shared, setShared, setAgentOrder, props, nextCommand, settings, layout, window } from "herdr";
import { modStatus, programOf } from "./name.js";
import { descendants, kidStatus, ownStatus, stillSettled, treeStatus, isAgent } from "./tree.js";
import { stopsInit, stopsEnd, focusRoot, enter } from "./focus.js";
import { FIRST, trackInboxRows, inboxInView, inboxFields, inboxSections } from "./row-model.js";
import { DAY, initCustom, customView } from "./snooze.js";
import { inboxMatches, pickInboxSpace } from "./filter.js";
import { inboxActions, asked } from "./actions.js";
import { inboxDrag } from "./drag.js";
import { inboxRowView } from "./row-view.js";
import { readAsks } from "./answer.js";
import { inboxList } from "./list-view.js";
import { sidebarParts } from "./sidebar.js";
import { narrow, inboxRail } from "./rail.js";
import { TYPE } from "./lib/panel-ui.js";
import { BackgroundProbe, eligible, childKinds, bgAny, BG_HOLD, BG_SWEEP } from "./lib/background.js";

// How often (ms) a blocked agent's question is read again, in case it was answered or replaced in the terminal.
const ASK_SWEEP = 3000;

// A label write render keeps asking for waits this long (ms) after failing.
const RETRY = 60000;

// The sidebar's copy and the side panel's can both show, and the settle key reaches each. It toggles, so only the first to hear it acts.
let settledAt = 0;
function taken() {
  const now = Date.now(), again = now - settledAt < 50;
  if (!again) settledAt = now;
  return again;
}

export default class Inbox extends View {
  async close() { stopsEnd(this); }

  init(_props, cx) {
    if (props()?.customSnooze) return initCustom(this, cx);
    stopsInit(this, cx);
    // A menu of its own holds the keyboard off every stop for as long as it's open, and gives it back to the one it opened from.
    // Only while the keyboard's really in it: one left open as the Inbox hid would hold the mode with the keyboard back in the terminal.
    /** @type {any} */ (this).fs.hold = () => (this.napMenu && this.napKeys.is_focused()) || (this.scopeOpen && this.searching);
    // Each agent's last state, when we saw it set going or come back (ms; 0: before we were watching), the turns
    // it had ended then, and for one that just stopped, when its run started.
    this.changed = JSON.parse(localStorage.getItem("changes") ?? "{}");
    this.open = localStorage.getItem("open") === "true";
    this.workOpen = localStorage.getItem("working-open") === "true";
    this.napOpen = localStorage.getItem("snoozed-open") === "true";
    // The card whose snooze menu is open, and the row its keys are on.
    this.napMenu = null;
    this.undoRequest = shared("drover-inbox.undo");
    this.napAt = -1;
    this.napKeys = cx.focus_handle();
    this.limit = FIRST;
    // Labels written but not back from the core yet: label → address → value ("" = removed).
    this.pending = { settled: {}, snoozed: {} };
    this.unsettledBefore = { ...(shared("drover-inbox.unsettled") ?? {}) };
    // Labels with writes under way, by `key address`: how many, and whether the label can't yet be taken at its word.
    this.writing = {};
    // Writes that failed, and when.
    this.refused = {};
    this.hovered = null;
    // Each row's drawn height (logical px, by `kind:address`), for where rows sit when the list moves.
    this.rowH = {};
    // The spaces shown; none: all of them.
    this.scope = JSON.parse(localStorage.getItem("scope") ?? "[]");
    this.scopeOpen = false;
    this.scopeAt = 0;
    this.search = InputState.new({ placeholder: "Search spaces…" });
    this.search.on("change", (_e, cx) => { this.scopeAt = 0; cx.notify(); });
    this.search.on("submit", (_e, cx) => this.pick(this.matches()[this.scopeAt], false, cx));
    // An input can't be asked whether it has the keyboard.
    this.search.on("focus", () => { this.searching = true; });
    this.search.on("blur", () => { this.searching = false; });
    // Takes the keyboard while a row is lifted, so Esc can put it back.
    this.keys = cx.focus_handle();
    // "Working 9s" counts up only while such a card shows.
    // Render says so again each time, so a list hidden meanwhile draws nothing.
    cx.timer.every(1000, (cx) => {
      if (this.ticking) { this.ticking = false; cx.notify(); }
    });
    // The questions blocked agents wait on (answer.js), by address, and when one last came or went. `asking`: the blocked
    // cards drawn since the last read. A hidden list draws none, so nothing is read for it.
    this.asks = new Map();
    this.asksAt = 0;
    this.asking = new Set();
    this.askedAt = 0;
    if (!checking()) cx.timer.every(500, (cx) => this.sweepAsks(cx));
    // The cards' times (5m, 2h) move on by the minute.
    cx.timer.every(60000, (cx) => cx.notify());
    // Background work under a finished Claude Code turn (lib/background.js): in memory only. Redraw timers already
    // set, by when they fire, so a wait asked for again on every draw sets one.
    this.waitsAt = new Set();
    this.bg = new BackgroundProbe({ exec: (...args) => exec(...args), now: () => Date.now(), isAgent });
    // The turn each agent's hold-end read was asked for.
    this.bgAsked = new Map();
    if (!checking()) cx.timer.every(BG_SWEEP, (cx) => this.bgSweep(cx));
    // `drover-inbox.clear`: Clear's confirm dialog. `drover-inbox.settle`: the settle key (bind it in keys.json; none is bound by default).
    // `drover-inbox.custom-snooze:<address>:<wake ms>`: the Custom dialog, a copy of this mod with no loop of its own.
    // `drover-inbox.undo`: the undo notice's Undo. The list draws that notice itself.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        // Clear closes what the asking copy listed: the other may be filtered to other spaces.
        if (command === "clear") { if (asked.by === this) /** @type {any} */ (this).clearSettled?.(); }
        else if (command === "settle") { if (!taken()) /** @type {any} */ (this).settleKey?.(cx); }
        else if (command.startsWith("custom-snooze:")) { if (asked.by === this) /** @type {any} */ (this).customSnooze?.(command.slice("custom-snooze:".length), cx); }
        else if (command === "undo") this.undo(cx);
        // pane.go onto this list (mod.json's "focusable"): the keyboard starts at Search.
        else if (command === "focus") enter(this, cx, "inbox-search");
        cx.notify();
      }
    });
  }

  sweepAsks(cx) {
    if (this.readingAsks || (!this.asking.size && !this.asks.size) || !window()?.active) return;
    const addrs = [...this.asking], now = Date.now();
    // A card new to blocked is read at once.
    if (now - this.askedAt < ASK_SWEEP && addrs.every((a) => this.askedFor?.includes(a))) return;
    this.askedAt = now;
    this.askedFor = addrs;
    this.asking.clear();
    this.readingAsks = true;
    cx.spawn(async (cx) => {
      // Drawn again either way: that says which blocked cards still show.
      try { await readAsks(this, addrs, cx); } finally { this.readingAsks = false; cx.notify(); }
    });
  }

  matches() { return inboxMatches(this); }

  pick(s, shift, cx) { pickInboxSpace(this, s, shift, cx); }

  track(list, all, now, cx) {
    const { changes, waits, dirty } = trackInboxRows(this.changed, list, all, now);
    for (const at of [...this.waitsAt]) if (at <= now) this.waitsAt.delete(at);
    for (const ms of waits) {
      const due = now + ms;
      if (this.waitsAt.has(due)) continue;
      this.waitsAt.add(due);
      // Its entry goes as it fires: a timer that fires a little early must not leave the wait it was for unset.
      cx.timer.after(ms, (cx) => { this.waitsAt.delete(due); cx.notify(); });
    }
    if (!dirty) return;
    // The row fields and handlers read this object live.
    for (const key of Object.keys(this.changed)) if (!(key in changes)) delete this.changed[key];
    Object.assign(this.changed, changes);
    localStorage.setItem("changes", JSON.stringify(this.changed));
  }

  // Shown at once; the label comes back from the core a moment later.
  setLabel(key, addr, value, cx, failed = null) {
    this.pending[key][addr] = value;
    const slot = `${key} ${addr}`, w = this.writing[slot] ?? (this.writing[slot] = { out: 0, unsure: false });
    // Overlapping writes can land either way round: keep the last intent until all have answered, then say it again.
    w.unsure = w.unsure || w.out > 0;
    w.out++;
    cx.spawn(async (cx) => {
      const r = await hc(["label", addr, `${key}=${value}`]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (--w.out === 0) delete this.writing[slot];
      if (r.code !== 0) {
        if (this.pending[key][addr] === value) delete this.pending[key][addr];
        failed?.();
        this.refused[`${key} ${addr} ${value}`] = Date.now();
        notify({ title: "Couldn't update the agent", body: r.stderr.trim(), level: "error" });
        // A Settle or Snooze that didn't happen: the notice says one fewer, or goes. Its Undo would only rewrite what's there.
        if (value && this.notice?.live) { if (--this.notice.count > 0) this.publishNotice(); else this.forget(cx); }
      }
      if (w.out === 0 && w.unsure && this.pending[key][addr] !== undefined) this.setLabel(key, addr, this.pending[key][addr], cx);
      cx.notify();
    });
  }

  // For what render asks for on every draw until the label changes: unchecked, a failing write would be retried and
  // reported on every draw.
  setLabelDue(key, addr, value, cx) {
    const write = `${key} ${addr} ${value}`;
    if (Date.now() - (this.refused[write] ?? -Infinity) < RETRY) return;
    delete this.refused[write];
    this.setLabel(key, addr, value, cx);
  }

  // The undo notice: the latest run of one action, "Settled 2 agents", undone together for
  // 5s, then gone. A new notice fades in (a frame clear first: Herdr eases only later changes); it fades out going.
  remember(action, count, undo, cx) {
    const live = this.notice?.live && shared("drover-inbox.notice")?.owner !== "tabs" && this.notice.action === action ? this.notice : null;
    const n = live ?? { action, count: 0, undos: [], gen: (this.notice?.gen ?? 0) + 1, shown: false };
    n.count += count; n.undos.push(undo); n.live = true; n.at = Date.now();
    this.notice = n;
    this.publishNotice(true);
    const ran = n.undos.length;
    if (!live) cx.timer.after(16, (cx) => { if (this.notice === n && n.live) { n.shown = true; this.publishNotice(); cx.notify(); } });
    cx.timer.after(5000, (cx) => {
      if (this.notice === n && n.undos.length === ran) { this.consumeUndo(cx); this.forget(cx); }
    });
  }

  forget(cx) {
    const n = this.notice;
    if (!n?.live) return;
    n.live = false; n.shown = false;
    this.publishNotice();
    cx.timer.after(250, (cx) => { if (this.notice === n) { this.notice = null; this.publishNotice(); cx.notify(); } });
    cx.notify();
  }

  // Latest first: each puts back what it found, as the runs happened.
  undo(cx) {
    if (!this.notice?.live) return;
    for (const undo of [...this.notice.undos].reverse()) undo(cx);
    this.forget(cx);
  }

  consumeUndo(cx) {
    const undo = shared("drover-inbox.undo");
    if (JSON.stringify(undo) === JSON.stringify(this.undoRequest)) return;
    this.undoRequest = undo;
    if (undo && undo.gen === this.notice?.gen && undo.at === this.notice?.at && undo.requestedAt < undo.at + 5000) this.undo(cx);
  }

  publishNotice(fresh = false) {
    const n = this.notice;
    const said = n ? { action: n.action, count: n.count, gen: n.gen, shown: n.shown, live: n.live, at: n.at } : null;
    const before = this.said;
    this.said = JSON.stringify(said);
    if (this.said !== before && (fresh || JSON.stringify(shared("drover-inbox.notice") ?? null) === before)) setShared("drover-inbox.notice", said);
  }

  compute(cx, publish = true) {
    this.consumeUndo(cx);
    const now = Date.now();
    const runs = agents(), all = terminals(), ps = panes(), sp = spaces(), f = focused();
    // `pane:<id>` is a mod card's address, in drover-inbox.rows too. One card per tab with no agent in it.
    const every = [...runs, ...sp.flatMap((s) => s.tabs.flatMap((c) => {
      const cards = ps.filter(x => x.tab === c.id && x.mod && programOf(x)?.inbox);
      return (runs.some(a => a.tab === c.id) ? [] : cards.slice(0, 1)).map(p => ({ ...p,
        address: `pane:${p.pane}`, status: modStatus(p) ?? "idle", focused: p.pane === f?.pane,
        space: s.id, space_name: s.name, program: { name: p.title, ...programOf(p) } }));
    }))];
    const inView = inboxInView(every, all, f);
    // An agent brought into view from elsewhere (a key, the picker, its pane) that the space
    // filter hides widens the filter to every space, kept. Not on the first draw, and a filter you pick isn't undone.
    // Only while the Inbox is the mode (or docked alone): moving about in Lists isn't bringing a card into view.
    const { stack } = sidebarParts(layout());
    if ((!stack || stack.active === "inbox") && this.inView !== undefined && inView && inView !== this.inView && this.scope.length) {
      const a = every.find((x) => x.address === inView);
      if (a && !this.scope.includes(a.space)) { this.scope = []; localStorage.setItem("scope", "[]"); this.limit = FIRST; }
    }
    this.inView = inView;
    // A space that's gone reads as all; its id stays stored, so the scope returns with it.
    // The rail has no room to say it's filtered, so it shows every space.
    const scope = narrow(props(), layout()) ? [] : this.scope.filter((id) => sp.some((s) => s.id === id));
    const term = new Map(all.map((k) => [k.address, k]));
    // The key reports an explicit return; a label cleared by Undo, even in another window, keeps its place.
    const unsettled = shared("drover-inbox.unsettled") ?? {};
    const returned = new Set(all.filter((k) => unsettled[k.address] !== undefined && unsettled[k.address] !== this.unsettledBefore[k.address]
      && !k.labels?.settled && this.pending.settled[k.address] === undefined).map((k) => k.address));
    for (const addr of returned) this.unsettledBefore[addr] = unsettled[addr];
    for (const [key, of] of Object.entries(this.pending)) {
      for (const [k, v] of Object.entries(of)) if (!term.has(k) || (!this.writing[`${key} ${k}`]?.unsure && (term.get(k).labels?.[key] ?? "") === v)) delete of[k];
    }
    const fields = inboxFields({ every, all, term, pending: this.pending, changed: this.changed, now, inView });
    const { viewing, settledAt, kids, state, running, napUntil, hidden, since, working, begun } = fields;
    // New work brings a settled agent back (tree.js). Hidden ones too.
    for (const a of every) {
      const label = this.pending.settled[a.address] ?? term.get(a.address)?.labels?.settled;
      if (label && !stillSettled({ labels: { settled: label }, turn: term.get(a.address)?.turn }, ownStatus(a.status, a.address, all), kids.get(a.address))) this.setLabelDue("settled", a.address, "", cx);
    }
    // Pins are the agents list's, one set for both: pinned agents stay up top in pin order, whatever their state.
    const pins = shared("agents.pins") ?? [];
    const wake = (a, cx) => this.setLabel("snoozed", a.address, "", cx);
    // A snooze ends on a failure in its tree (a program's error doesn't stay said), a new turn in view (the person gave
    // it work), or being looked at once it has woken. A pin ends it too, as the pinning writes the label.
    const failed = (a) => term.get(a.address)?.status === "error" || descendants(all, a.address).some((k) => k.status === "error");
    for (const a of every) {
      const until = napUntil(a);
      if (!until) continue;
      const turned = window().active && viewing(a) && running(a) && ["idle", "done"].includes(this.changed[a.address]?.s);
      if (failed(a) || turned || (window().active && viewing(a) && until <= now)) this.setLabelDue("snoozed", a.address, "", cx);
    }
    // Background work under a finished Claude Code turn (lib/background.js). Started again, what was read is over.
    const bgInfo = new Map(every.map((a) => {
      const r = { a, own: ownStatus(a.status, a.address, all), tree: state(a), key: String(term.get(a.address)?.turn ?? 0) };
      if (r.own === "working" || r.own === "blocked") this.bg.forget(a.address);
      const ok = eligible(a, r.own, r.tree);
      const k = ok ? { ...(this.bg.kinds(a.address, r.key) ?? {}), ...childKinds(all, a.address, isAgent) } : null;
      const kinds = bgAny(k) ? k : null;
      return [a.address, { r, ok, kinds, bg: !ok ? "no" : kinds ? "yes" : this.bg.answered(a.address, r.key) || this.bg.off() ? "no" : "pending" }];
    }));
    const tabs = new Map(sp.flatMap((s) => s.tabs.map((c) => [c.id, c])));
    this.track(every.map((a) => ({
      address: a.address, s: state(a) === "blocked" ? "blocked" : running(a) ? "working"
        : state(a) === "done" && kids.get(a.address).includes("working") ? "done" : "idle",
      turn: term.get(a.address)?.turn ?? 0, excluded: pins.includes(a.address) || Boolean(settledAt(a)) || hidden(a), returned: returned.has(a.address),
      // A mod pane first seen is one just opened.
      first: /** @type {any} */ (a).mod ? now : 0,
      // Its own word's change: with a sub-agent speaking for it, the tab's time needn't be about that.
      // shortcut: a tab's time is its latest agent's, so two agents changing in one hidden tab both read the later; fine until agents() gives each its own.
      changed: state(a) === ownStatus(a.status, a.address, all) ? tabs.get(a.tab)?.changed_at : null,
      hold: bgInfo.get(a.address).ok ? BG_HOLD : undefined, bg: bgInfo.get(a.address).bg,
    })), all, now, cx);
    // Its hold over and not read yet: one read for this turn, now, even with the window behind. Only while this list draws.
    if ((!stack || stack.active === "inbox") && !checking()) for (const a of every) {
      const b = bgInfo.get(a.address), m = this.changed[a.address];
      if (b.bg !== "pending" || m?.s !== "idle" || m.start == null || now - m.at < BG_HOLD || this.bgAsked.get(a.address) === b.r.key) continue;
      this.bgAsked.set(a.address, b.r.key);
      if (this.bg.ask(b.r)) cx.spawn(async (cx) => { if (await this.bg.drain()) cx.notify(); });
    }
    for (const k of [...this.bgAsked.keys()]) if (!bgInfo.has(k)) this.bgAsked.delete(k);
    const bgKinds = (a) => bgInfo.get(a.address)?.kinds ?? null;
    // Kept on the Working shelf with something still running under it.
    const bgShown = (a) => this.changed[a.address]?.s === "idle" && this.changed[a.address].start != null && Boolean(bgKinds(a));
    const sections = inboxSections(every.map((a) => ({ a, address: a.address, settledAt: settledAt(a), hidden: hidden(a),
      working: working(a), viewing: viewing(a), since: since(a), begun: begun(a), napUntil: napUntil(a) })),
      { scope, pins, workOpen: this.workOpen, napOpen: this.napOpen, open: this.open, limit: this.limit });
    const { pinned, out, work, nap, put, busyRows, napRows, rows, next } = sections;
    // A menu whose card went (snoozed, gone) or now needs the person closes.
    if (this.napMenu && ![...pinned, ...out, ...busyRows].some((a) => a.address === this.napMenu && state(a) !== "blocked")) this.napMenu = null;
    // Back on time: the next wake redraws (the minute tick would be up to a minute late).
    if (next !== this.nextWake) {
      this.wakeTimer?.cancel();
      this.nextWake = next;
      this.wakeTimer = next < Infinity ? cx.timer.after(Math.min(next - now, DAY), (cx) => { this.nextWake = null; cx.notify(); }) : null;
    }
    if (publish) this.publishRows([...pinned, ...out, ...busyRows, ...napRows, ...rows], inView,
      [...pinned, ...out, ...work, ...nap, ...put]);
    return { now, all, ps, sp, f, every, inView, scope, term, pins, wake, bgKinds, bgShown, ...fields, ...sections };
  }

  // Every BG_SWEEP while this list draws and the window is in front: keeps a Background card's reading fresh, a few
  // agents a sweep, each no more than every BG_MIN_GAP. Only cards past their hold with something found running (`bgSince`).
  bgSweep(cx) {
    const { stack } = sidebarParts(layout());
    if (stack && stack.active !== "inbox") return;
    const runs = agents(), all = terminals();
    this.bg.prune(new Set(runs.map((a) => a.address)));
    if (!window().active) return;
    const listed = new Map(runs.map((a) => [a.address, a.status]));
    const rows = runs.filter((a) => {
      const m = this.changed[a.address];
      return m?.s === "idle" && m.start != null && m.bgSince != null;
    }).map((a) => {
      const own = ownStatus(a.status, a.address, all);
      const tree = treeStatus(own, descendants(all, a.address).map((k) => kidStatus(k, listed)));
      return { a, own, tree, key: String(all.find((k) => k.address === a.address)?.turn ?? 0) };
    });
    const planned = rows.length ? this.bg.plan(rows) : 0;
    // A read in flight or one queued drains too: a read that hung is let go only in drain, even with one agent.
    if (planned || this.bg.inFlight !== null || this.bg.queue.length) cx.spawn(async (cx) => { if (await this.bg.drain()) cx.notify(); });
  }

  publishRows(rows, view, ordered = rows) {
    const { stack: mode } = sidebarParts(layout());
    if (mode && mode.active !== "inbox") { this.agentOrder = null; return; }
    const drawn = { order: rows.map((a) => a.address), view };
    if (JSON.stringify(drawn) !== JSON.stringify(shared("drover-inbox.rows") ?? null)) setShared("drover-inbox.rows", drawn);
    const order = ordered.filter((a) => !a.mod).map((a) => a.address);
    if (JSON.stringify(order) !== this.agentOrder || shared("drover.agent-order") !== "inbox") {
      this.agentOrder = JSON.stringify(order);
      setAgentOrder(order);
      if (shared("drover.agent-order") !== "inbox") setShared("drover.agent-order", "inbox");
    }
  }

  render(cx) {
    if (props()?.customSnooze) return customView(this);
    const t = theme(), zoom = Number(settings()?.zoom) || 1;
    const model = this.compute(cx, false);
    const actions = inboxActions(this, model);
    if (narrow(props(), layout())) return focusRoot(this, inboxRail(this, t, model, actions.go));
    const drag = inboxDrag(this, t, model, actions);
    this.publishRows([...model.pinned, ...model.out, ...model.busyRows, ...model.napRows, ...drag.rows], model.inView,
      [...model.pinned, ...model.out, ...model.work, ...model.nap, ...model.put]);
    const draw = inboxRowView(this, t, model, actions, drag);
    const { top, list } = inboxList(this, t, model, actions, drag, draw, cx);
    const tree = drag.root(v_flex().id("drover-inbox-root").relative().size_full().min_h(0).bg(props()?.tabbed ? t.chrome : t.background).text_size(TYPE.md)
      .on_size_change((size) => { this.height = size.height / zoom; this.width = size.width / zoom; }))
      .child(top).child(list);
    const ghost = drag.ghost(draw);
    if (ghost) tree.child(ghost);
    // A row that left the list under the pointer (to the folded Working shelf, or filtered out) never reports the pointer
    // leaving it: forget it, or its card and Settle come back with it.
    const gone = this.hovered;
    if (gone && !drag.drawn.order.includes(gone)) {
      this.hovered = null;
      /** @type {any} */ (this).detailsWait?.cancel();
      if (this.details === gone) this.details = null;
      if (this.detailsOut === gone) this.detailsOut = null;
    }
    return focusRoot(this, tree);
  }
}
