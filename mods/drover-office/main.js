// Office: every coding agent on every connected machine as a pixel-art character, one room per machine (spec 1-7).
// lib/scene.js turns Herdr's lists into rooms and characters; this view draws them, runs the one 250 ms ticker for
// typing hands and walking feet (only while something animates and the view is shown), the single pose timer
// (coffee, couch, zzz, the end of a celebration) and the walks (at most 3 at once, moved by native transitions).
// "Office: demo" (drover-office.demo) toggles a fixture office; drover-office.demo-<variant> picks a variant.
// Live data besides Herdr's lists (spec 5.x, D1): a services snapshot every 30 s per ready machine, `hc machine ls`
// every 60 s while a room isn't online, and Background fallback A every 5 s; each only while the view is shown.
// Clicks (spec 9) focus an agent, peek a live cron terminal or open a small card; the gear and palette commands
// change the settings (spec 8). With props().card this copy is that card and nothing else.

import { View, div, image, svg } from "gpui-kit";
import {
  agents, spaces, machines, terminals, nextCommand, props, checking, window as hwindow, theme, shared, setShared,
  exec, hc, run, openOverlay, closeOverlay, panes,
} from "herdr";
import { Room, roomLayer, COUCH_FRONT } from "./lib/room.js";
import { buildScene, demoInput, demoState, newSceneState } from "./lib/scene.js";
import { artImage, artPath, box, castFrame, strip, FRAME_PX, SHEET_FRAMES, SLEEP_FRAMES } from "./lib/sprite.js";
import { path, admit, frameFor, pruneGens, WALK_SPEED } from "./lib/walk.js";
import { FRAME, frameAt, fnv1a, SHIRT_BY } from "./lib/cast.js";
import { pruneRooms } from "./lib/seats.js";
import { readPrefs, readPrefsRecord, commandPrefs, readSeats, writeSeats, seatsDue } from "./lib/persist.js";
import { HEADER } from "./lib/layout.js";
import { roomKey } from "./lib/model.js";
import { lookAt, hopDy, bangText } from "./lib/tick.js";
import { SCRIPT, parseSnapshot, SNAPSHOT_TIMEOUT } from "./lib/services.js";
import { BackgroundProbe, BG_SWEEP } from "./lib/background.js";
import { isAgent } from "./lib/tree.js";
import { metaColor, mono } from "./lib/panel-ui.js";
import {
  prefRows, PREF_COMMANDS, hcStatesFrom, hcSig, unreachableText,
  svcSig, cardFor, trackEnded, bgPhases, sharedBg, bgSig, SERVICES_MS, HC_POLL_MS, BG_SHARED_GRACE, BG_SHARED_KEY,
} from "./lib/live.js";

const TICK_MS = 250;
const STAND_MS = 16;
const FADE_MS = 600;
const PROBE_H = 5000;
const DEMO_KEY = "drover-office.demo";
/** The panel window's key: opening it again replaces the open one in its place, so no id is kept. */
const WINDOW_OVERLAY_KEY = "drover-office-panel";
const ICON = { gear: "mods/drover-office/ui/settings.svg", open: "mods/drover-office/ui/maximize-2.svg", close: "mods/drover-office/ui/close.svg" };
const HIDDEN_H = 22;
const DEMO_VARIANTS = new Set(["demo", "idle", "typing", "busy", "walk", "small"]);
const WALK_PHASE_MS = 8000;
const PLATE = { bg: "#1a1c2c", fg: "#f4f4f4", dim: "#94b0c2" };
const VEIL = "#0b1226";

const shownNow = () => hwindow()?.visible !== false;
/** Settings and seats live in shared() (every copy sees them); this copy's localStorage is read once, for values an
 *  older build left there (lib/persist.js). */
const legacyItem = (key) => { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } };

/** Un-zooms the tab of the pane `found` picks when another pane there is zoomed (drover-agent-tree zoom.js). */
function zoomTo(found) {
  const ps = panes() ?? [];
  const p = ps.find(found);
  if (p && !p.zoomed && ps.some((q) => q.tab === p.tab && q.zoomed)) run("pane.zoom", { pane: p.pane });
}
function focusAgent(terminal) { zoomTo((p) => p.terminal === terminal); run("agent.focus", { terminal }); }
function focusPane(pane) { zoomTo((p) => p.pane === pane); run("pane.focus", { pane }); }

const jsonCache = new WeakMap();
/** JSON of a room's props, computed once per props object (scenes are rebuilt, ticks reuse them). */
function propsJson(p) {
  let j = jsonCache.get(p);
  if (j == null) { j = JSON.stringify(p); jsonCache.set(p, j); }
  return j;
}

const BANG = { color: "#b13e53" };

/**
 * The inside of an animated sprite's box at tick fi, from its spec (lib/tick.js): what a Sprite entity draws, and
 * what the office draws in its place while that entity is not made or not up to date yet.
 */
function spriteInner(p, fi) {
  const S = p.S, t = fi + (p.phase ?? 0);
  if (p.kind === "bang") {
    return div().size_full().flex().items_center().justify_center().text_size(7 * S).line_height(`${8 * S}px`)
      .font_weight(900).text_color(BANG.color).child(bangText(fi));
  }
  const root = div().absolute().left(0).top(0).w(p.w).h(p.h);
  if (p.kind === "sit") return root.child(strip(S, p.sheet, FRAME_PX, FRAME_PX, SHEET_FRAMES, frameAt(p.anim, t, 0)));
  if (p.kind === "stool") return root.child(strip(p.s2, p.sheet, FRAME_PX, FRAME_PX, SHEET_FRAMES, frameAt(p.anim, t, 0)));
  if (p.kind === "robot") return root.child(strip(S, "robot.png", 12, 16, 2, t & 1));
  if (p.kind === "walk") return root.children(castFrame(S, p.sheet, frameFor(p.dir, t)));
  // "stand": a blocked hop (1 art px up inside the box; frame row 0 is clear) or a cheer with its spark.
  const hop = p.anim === "hop";
  const frame = hop ? p.frame : frameAt(p.anim, t, 0);
  return root
    .child(div().absolute().left(0).top((hop ? hopDy(fi) : 0) * S).w(p.w).h(p.h).children(castFrame(S, p.sheet, frame)))
    .when(Boolean(p.spark) && (t & 1) === 0, (el) => el.child(artImage(S, "spark.png", 22 * S, S, 7, 7)));
}

/**
 * One animated sprite as a child entity. The ticker hands it the new tick with set_props only when its look
 * changes, so a tick repaints a few sprites and never rebuilds the office around them.
 */
class Sprite extends View {
  init(p) { this.p = p; }
  update(p) { this.p = p; }
  render() { return spriteInner(this.p, this.p.fi ?? 0); }
}

export default class Office extends View {
  init(_p, cx) {
    const p = props() ?? {};
    // A service or finished-cron card (spec 9): drawn from its props, no data, no timers.
    if (p.card) { this.card = p.card; return; }
    // props().panel: the 368 px panel view in a window of its own ("Office: open as panel window").
    this.panelWin = Boolean(p.overlay && p.panel);
    this.popup = Boolean(p.overlay) && !p.panel;
    this.host = { shared, setShared, legacy: legacyItem };
    this.prefs = readPrefs(this.host);
    this.prefsSeen = JSON.stringify(readPrefsRecord(this.host));
    this.menu = false; this.menuClosedAt = 0;
    this.services = {}; this.svcPending = new Set(); this.svcSigStr = "";
    this.hcStates = null; this.hcPending = false; this.hcSigStr = "";
    this.ended = new Map(); this.bgMissingSince = null; this.bgRows = []; this.bgAsked = new Map(); this.bgNextAt = null;
    this.bg = new BackgroundProbe({ exec: (...args) => exec(...args), now: () => Date.now(), isAgent });
    const want = typeof p.demo === "string" ? p.demo : p.demo ? "demo" : shared(DEMO_KEY);
    this.demo = DEMO_VARIANTS.has(want) ? want : null;
    this.liveSt = newSceneState(readSeats(this.host));
    this.seatsAt = null;
    this.startDemo();
    this.W = 0; this.H = 0; this.availH = null; this.reqH = PROBE_H;
    this.fi = 0;
    this.rooms = new Map();          // room key -> { ent, json }
    this.sprites = new Map();        // sprite key -> { ent, json, p, fi }
    this.inlineAnim = false;         // the last render drew an animated sprite inline (no entity for it yet)
    this.walkers = new Map();        // char key -> walker
    this.leavers = new Map();        // char key -> { draw, to, fading }
    this.gens = new Map();           // char key -> element generation
    this.token = 0;
    this.hover = null;
    this.sceneKey = null;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        if (PREF_COMMANDS.includes(c)) { this.prefCommand(c, cx, true); cx.notify(); continue; }
        if (c === "open-window") { if (!checking()) this.openWindow(); continue; }
        if (c !== "demo" && !c.startsWith("demo-")) continue;
        const v = c === "demo" ? "demo" : c.slice(5);
        if (!DEMO_VARIANTS.has(v)) continue;
        // "demo" toggles; demo-<variant> always shows that variant (every open copy gets it: idempotent).
        this.demo = c === "demo" ? (this.demo ? null : "demo") : v;
        if (!checking()) setShared(DEMO_KEY, this.demo);
        this.reset();
        this.startDemo();
        cx.notify();
      }
    });
  }

  /** Fresh demo clock and state for the current variant. */
  startDemo() {
    if (!this.demo) { this.demoSt = null; this.demoIn = null; return; }
    this.demoPhase = "desk";
    const { input, seed } = demoInput(this.demo, Date.now(), { phase: this.demoPhase });
    this.demoIn = input;
    this.demoSt = demoState(seed);
  }

  /** Drop everything that belongs to the previous office (demo switch). */
  reset() {
    this.walkers.clear(); this.leavers.clear(); this.gens.clear();
    this.token++;
    this.sceneKey = null; this.scene = null;
    this.poseTask?.cancel(); this.poseTask = null; this.poseAt = null;
    this.phaseTask?.cancel(); this.phaseTask = null;
  }

  // ------------------------------------------------------------ data

  liveInput(cx) {
    const agentList = agents() ?? [], all = terminals() ?? [];
    return {
      agentList, spaceList: spaces() ?? [], machineList: machines() ?? [], all,
      bg: this.computeBg(agentList, all, Date.now(), cx), hcStates: this.hcStates,
      services: this.prefs.services ? this.services : null,
    };
  }

  // ------------------------------------------------------------ settings (spec 8)

  /** One setting command, from the palette (`palette`: a second open copy may get it too) or the gear menu. */
  prefCommand(cmd, cx, palette = false) {
    const next = commandPrefs(this.host, this.prefs, cmd, Date.now(), { palette, write: !checking() });
    if (!next) return;
    this.prefsSeen = JSON.stringify(readPrefsRecord(this.host));
    this.applyPrefs(next);
  }

  applyPrefs(next) {
    const old = this.prefs;
    this.prefs = next;
    if (old.animations !== next.animations) { this.walkers.clear(); this.leavers.clear(); }
    if (!next.services) { this.services = {}; this.svcSigStr = ""; }
    this.dirty = true;
  }

  /** Another copy changed the settings (the shared record changed): take the stored ones. */
  syncPrefs() {
    const rec = JSON.stringify(readPrefsRecord(this.host));
    if (rec === this.prefsSeen) return;
    this.prefsSeen = rec;
    const p = readPrefs(this.host);
    if (JSON.stringify(p) !== JSON.stringify(this.prefs)) this.applyPrefs(p);
  }

  /** The panel-sized office in a window of its own. Its key makes a second open replace the open window in place
   *  (every open copy gets the palette command), so nothing is remembered; the window closes with its ×. */
  openWindow() {
    if (this.panelWin) return;
    openOverlay({ mod: "drover-office", kind: "window", key: WINDOW_OVERLAY_KEY, width: 368, height: 720, props: { panel: true } });
  }

  closeWindow() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  // ------------------------------------------------------------ live data timers (spec 5.x, D1)

  /** Starts or stops the three data timers from what the view is now. Runs from render; each first sweep is on show. */
  syncTimers(cx) {
    const live = !checking() && !this.demo;
    const shown = live && shownNow();
    const wantSvc = shown && this.prefs.services;
    // Each timer stops itself on the first tick that finds the window hidden; render starts it again on show.
    if (wantSvc && !this.svcTimer) {
      this.svcTimer = cx.timer.every(SERVICES_MS, (cx) => { if (this.stopHidden("svcTimer")) return; this.sweepServices(cx); });
      this.sweepServices(cx);
    } else if (!wantSvc && this.svcTimer) { this.svcTimer.cancel(); this.svcTimer = null; }
    const wantHc = shown && (machines() ?? []).some((m) => m && m.name != null && m.layout !== "ready");
    if (wantHc && !this.hcTimer) {
      this.hcTimer = cx.timer.every(HC_POLL_MS, (cx) => { if (this.stopHidden("hcTimer")) return; this.pollHc(cx); });
      this.pollHc(cx);
    } else if (!wantHc && this.hcTimer) { this.hcTimer.cancel(); this.hcTimer = null; }
    const wantBg = shown && hwindow()?.active === true && this.bgMissingSince != null;
    if (wantBg && !this.bgTimer) this.bgTimer = cx.timer.every(BG_SWEEP, (cx) => { if (this.stopHidden("bgTimer")) return; this.bgSweep(cx); });
    else if (!wantBg && this.bgTimer) { this.bgTimer.cancel(); this.bgTimer = null; }
  }

  /** In a repeating timer: true (and the timer cancelled) when the window is hidden. */
  stopHidden(field) {
    if (shownNow()) return false;
    this[field]?.cancel();
    this[field] = null;
    return true;
  }

  /** In a one-shot timer: the next render must rebuild; notify only when shown (render runs again on show). */
  wake(cx) {
    this.dirty = true;
    if (shownNow()) cx.notify();
  }

  /** One snapshot exec per machine (this one and each ready one), at most one in flight per machine. */
  sweepServices(cx) {
    if (checking() || this.demo || !this.prefs.services || !shownNow()) return;
    const remote = (machines() ?? []).filter((m) => m && m.name != null && m.layout === "ready").map((m) => m.name);
    const keys = new Set([roomKey(null), ...remote.map(roomKey)]);
    for (const k of Object.keys(this.services)) {
      if (!keys.has(k)) { const { [k]: _gone, ...rest } = this.services; this.services = rest; }
    }
    for (const on of [null, ...remote]) {
      const k = roomKey(on);
      if (this.svcPending.has(k)) continue;
      this.svcPending.add(k);
      cx.spawn(async (cx) => {
        try {
          const r = await exec("sh", ["-c", SCRIPT], on == null ? { timeout: SNAPSHOT_TIMEOUT } : { on, timeout: SNAPSHOT_TIMEOUT });
          const snap = parseSnapshot(r?.stdout ?? "", Date.now());
          // A truncated sweep, a timeout or a machine that went away keeps the last snapshot.
          if (snap && this.prefs.services) this.services = { ...this.services, [k]: snap };
        } catch { /* unreachable or timed out: the last snapshot stays */ } finally {
          this.svcPending.delete(k);
        }
        const sig = svcSig(this.services);
        if (sig !== this.svcSigStr) { this.svcSigStr = sig; this.dirty = true; cx.notify(); }
      });
    }
  }

  /** `hc machine ls --json`: why a machine is unreachable, and since when this view has seen it so. */
  pollHc(cx) {
    if (this.hcPending || checking() || this.demo || !shownNow()) return;
    this.hcPending = true;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        const st = hcStatesFrom(r?.stdout ?? "", this.hcStates, Date.now());
        if (st) this.hcStates = st;
      } catch { /* hc couldn't run: keep what we had */ } finally {
        this.hcPending = false;
      }
      const sig = hcSig(this.hcStates);
      if (sig !== this.hcSigStr) { this.hcSigStr = sig; this.dirty = true; cx.notify(); }
    });
  }

  /**
   * Background phases: drover-agent-tree's shared key when it publishes one, else (after BG_SHARED_GRACE without
   * it) fallback A, decided here and read by the vendored probe. Runs inside render; reads it starts notify later.
   */
  computeBg(list, all, now, cx) {
    this.ended = trackEnded(this.ended, list, now);
    const pub = sharedBg(shared(BG_SHARED_KEY));
    if (pub) { this.bgSince = null; this.bgMissingSince = null; this.bgRows = []; return pub; }
    if (checking()) return null;
    if (this.bgSince == null) this.bgSince = now;
    if (now - this.bgSince < BG_SHARED_GRACE) {
      if (cx && !this.graceTask) this.graceTask = cx.timer.after(BG_SHARED_GRACE + 50, (cx) => { this.graceTask = null; this.wake(cx); });
      return null;
    }
    this.bgMissingSince ??= now;
    const r = bgPhases({ list, all, ended: this.ended, probe: this.bg, now, isAgent });
    this.bgRows = r.rows;
    if (cx) {
      // A hold that just ended: one read for this turn, now.
      for (const row of r.ask) {
        if (this.bgAsked.get(row.a.address) === row.key) continue;
        this.bgAsked.set(row.a.address, row.key);
        if (this.bg.ask(row)) cx.spawn(async (cx) => { if (await this.bg.drain()) { this.dirty = true; cx.notify(); } });
      }
      const listed = new Set(list.map((a) => a.address));
      for (const k of [...this.bgAsked.keys()]) if (!listed.has(k)) this.bgAsked.delete(k);
      if (r.next != null && r.next !== this.bgNextAt) {
        this.bgNextTask?.cancel();
        this.bgNextAt = r.next;
        this.bgNextTask = cx.timer.after(Math.max(STAND_MS, r.next - now + 5), (cx) => {
          this.bgNextTask = null; this.bgNextAt = null; this.wake(cx);
        });
      }
    }
    return r.phases;
  }

  /** Every BG_SWEEP while shown and the window is in front: a few reads of idle Claude Code agents past their hold. */
  bgSweep(cx) {
    if (!shownNow() || hwindow()?.active !== true || this.demo) return;
    this.bg.prune(new Set((agents() ?? []).map((a) => a.address)));
    const planned = this.bgRows.length ? this.bg.plan(this.bgRows) : 0;
    if (planned || this.bg.inFlight !== null || this.bg.queue.length) {
      cx.spawn(async (cx) => { if (await this.bg.drain()) { this.dirty = true; cx.notify(); } });
    }
  }

  /** Cheap signature for ticker renders: agent statuses and machine states only. */
  quickSig() {
    if (this.demo) return `demo:${this.demo}:${this.demoPhase}`;
    let s = "";
    for (const a of agents() ?? []) s += `${a.address}=${a.status};`;
    for (const m of machines() ?? []) s += `${m.name}:${m.layout};`;
    return s;
  }

  fullSig(input) {
    if (this.demo) return `demo:${this.demo}:${this.demoPhase}`;
    return JSON.stringify([
      input.agentList.map((a) => [a.address, a.status, a.since ?? null, a.program ?? null, a.name ?? null, a.space ?? null]),
      input.machineList.map((m) => [m.name, m.layout]),
      input.all.map((k) => [k.address, k.parent ?? null, k.status ?? null, k.state ?? null, k.labels?.settled ?? null, k.labels?.["office.kind"] ?? null]),
      bgSig(input.bg), this.hcSigStr, input.services ? this.svcSigStr : "",
    ]);
  }

  /** Rebuilds the scene when the data, the size or the clock says so. Runs inside render; never notifies. */
  refresh(cx) {
    const tick = this.tickOnly;
    this.tickOnly = false;
    const quick = this.quickSig();
    if (tick && this.scene && quick === this.lastQuick && !this.dirty) return;
    const input = this.demo ? this.demoIn : this.liveInput(cx);
    const key = `${this.fullSig(input)}|${this.W}|${this.H}|${this.availH ?? "probe"}`;
    if (key === this.sceneKey && !this.dirty) return;
    this.dirty = false;
    this.sceneKey = key;
    this.lastQuick = quick;
    const now = Date.now();
    const st = this.demo ? this.demoSt : this.liveSt;
    const H = this.popup ? (this.availH ?? PROBE_H) : (this.H || 600);
    const { state, scene } = buildScene(input, st, now, { W: this.W || 1100, H, mode: this.popup ? "popup" : "panel", prefs: this.prefs });
    if (this.demo) this.demoSt = state; else this.liveSt = state;
    this.scene = scene;
    if (!this.demo && !checking() && seatsDue(scene.seatsChanged, this.seatsAt, now)) this.saveSeatsSoon(cx);
    this.startWalks(scene, cx);
    pruneGens(this.gens, scene.draws, this.walkers, this.leavers);
    this.schedulePose(scene.next, now, cx);
    if (this.demo === "walk" && !this.phaseTask) {
      this.phaseTask = cx.timer.after(WALK_PHASE_MS, (cx) => {
        this.phaseTask = null;
        if (this.demo !== "walk") return;
        this.demoPhase = this.demoPhase === "desk" ? "coffee" : "desk";
        this.demoIn = demoInput("walk", Date.now(), { phase: this.demoPhase }).input;
        this.wake(cx);
      });
    }
  }

  saveSeatsSoon(cx) {
    if (this.saveTask) return;
    this.saveTask = cx.timer.after(1000, () => {
      this.saveTask = null;
      if (this.demo || checking()) return;
      const now = Date.now();
      // Rooms of machines that were removed go after a week; the rest is written whole (one store for every copy).
      const keep = new Set([roomKey(null), ...(machines() ?? []).filter((m) => m && m.name != null).map((m) => roomKey(m.name))]);
      const seats = pruneRooms(this.liveSt.seats, keep, now);
      if (seats !== this.liveSt.seats) this.liveSt = { ...this.liveSt, seats };
      writeSeats(this.host, seats);
      this.seatsAt = now;
    });
  }

  /** One timer for the next pose change on the clock (coffee, couch, zzz, celebration end, settle hold). */
  schedulePose(next, now, cx) {
    if (next == null) { this.poseTask?.cancel(); this.poseTask = null; this.poseAt = null; return; }
    if (this.poseAt === next && this.poseTask) return;
    this.poseTask?.cancel();
    this.poseAt = next;
    this.poseTask = cx.timer.after(Math.max(STAND_MS, next - now + 5), (cx) => {
      this.poseTask = null; this.poseAt = null;
      this.wake(cx);
    });
  }

  // ------------------------------------------------------------ walks

  startWalks(scene, cx) {
    if (this.prefs.animations === false) { this.walkers.clear(); this.leavers.clear(); return; }
    const reqs = [...scene.walks, ...scene.arrivals, ...scene.departures.map((d) => ({ ...d, leaving: true }))];
    if (!reqs.length) return;
    for (const a of scene.arrivals) this.gens.set(a.key, (this.gens.get(a.key) ?? 0) + 1);
    // A character already walking re-plans from where it is heading now; the rest queue for the 3 walking slots.
    const fresh = [];
    for (const r of reqs) {
      const w = this.walkers.get(r.key);
      if (w) this.beginWalk({ ...r, from: walkerAt(w) }, cx);
      else fresh.push(r);
    }
    const ok = new Set(admit(this.walkers.size, fresh.map((r) => r.key)).walk);
    for (const r of fresh) if (ok.has(r.key)) this.beginWalk(r, cx);
  }

  beginWalk(r, cx) {
    const corner = r.from.y > r.to.y ? "v" : "h";
    const p = path(r.from, r.to, { speed: WALK_SPEED, corner });
    if (!p.legs.length) { this.walkers.delete(r.key); return; }
    const w = { key: r.key, room: r.room, from: r.from, legs: p.legs, leg: -1, token: ++this.token };
    this.walkers.set(r.key, w);
    if (r.leaving) this.leavers.set(r.key, { draw: r.draw, to: r.to, fading: false });
    cx.timer.after(STAND_MS, (cx) => this.advance(r.key, w.token, cx));
  }

  advance(key, token, cx) {
    const w = this.walkers.get(key);
    if (!w || w.token !== token) return;
    w.leg++;
    if (w.leg >= w.legs.length) {
      this.walkers.delete(key);
      const l = this.leavers.get(key);
      if (l) {
        l.fading = true;
        cx.timer.after(FADE_MS, (cx) => { if (this.leavers.get(key) === l) { this.leavers.delete(key); this.wake(cx); } });
      }
    } else {
      cx.timer.after(w.legs[w.leg].ms, (cx) => this.advance(key, token, cx));
    }
    this.wake(cx);
  }

  // ------------------------------------------------------------ ticker

  syncTicker(cx) {
    const want = shownNow() && this.prefs.animations !== false && ((this.scene?.animated.size ?? 0) > 0 || this.walkers.size > 0);
    if (want && !this.ticker) {
      // A tick hands the new frame only to the sprite entities whose look changes (lib/tick.js). The office itself
      // re-renders on a tick only while some animated sprite is still drawn inline, before its entity exists.
      this.ticker = cx.timer.every(TICK_MS, (cx) => {
        if (!shownNow()) { this.ticker?.cancel(); this.ticker = null; return; }
        this.fi = (this.fi + 1) & 3;
        for (const s of this.sprites.values()) {
          if (lookAt(s.p, s.fi) === lookAt(s.p, this.fi)) continue;
          s.fi = this.fi;
          s.ent.set_props({ ...s.p, fi: this.fi });
        }
        if (this.inlineAnim) { this.tickOnly = true; cx.notify(); }
      });
    } else if (!want && this.ticker) {
      this.ticker.cancel();
      this.ticker = null;
    }
  }

  /** Room entities are created and updated outside render, from one timer per render that needs it. */
  syncRooms(cx) {
    const want = new Map((this.scene?.rooms ?? []).map((r) => [r.key, this.roomPropsOf(r)]));
    const stale = [...want].some(([k, p]) => this.rooms.get(k)?.json !== propsJson(p)) || [...this.rooms.keys()].some((k) => !want.has(k));
    if (!stale || this.roomSync) return;
    this.roomSync = cx.timer.after(0, (cx) => {
      this.roomSync = null;
      // Rooms gone from the scene (a machine removed, a demo switch) are released, as sprites are.
      const keys = new Set((this.scene?.rooms ?? []).map((r) => r.key));
      for (const [k, have] of this.rooms) if (!keys.has(k)) { this.rooms.delete(k); have.ent.release(); }
      let created = false;
      for (const r of this.scene?.rooms ?? []) {
        const rp = this.roomPropsOf(r);
        const json = propsJson(rp);
        const have = this.rooms.get(r.key);
        if (!have) { this.rooms.set(r.key, { ent: cx.new(Room, rp), json }); created = true; }
        else if (have.json !== json) { have.ent.set_props(rp); have.json = json; created = true; }
      }
      // The parent drew these rooms inline while their entities were stale; repaint it onto the entities.
      if (created) cx.notify();
    });
  }

  /** Sprite entities are made, updated and dropped outside render too, from what the last render drew. */
  syncSprites(cx) {
    if (this.spriteSync) return;
    const want = this.wantSprites;
    const stale = [...want].some(([k, w]) => { const s = this.sprites.get(k); return !s || s.json !== w.json || lookAt(w.p, s.fi) !== lookAt(w.p, this.fi); })
      || [...this.sprites.keys()].some((k) => !want.has(k));
    if (!stale) return;
    this.spriteSync = cx.timer.after(0, (cx) => {
      this.spriteSync = null;
      const want = this.wantSprites;
      let drawn = false;
      for (const [k, s] of this.sprites) if (!want.has(k)) { this.sprites.delete(k); s.ent.release(); }
      for (const [k, w] of want) {
        const s = this.sprites.get(k);
        const p = { ...w.p, fi: this.fi };
        if (!s) { this.sprites.set(k, { ent: cx.new(Sprite, p), json: w.json, p: w.p, fi: this.fi }); drawn = true; }
        else if (s.json !== w.json || lookAt(w.p, s.fi) !== lookAt(w.p, this.fi)) { s.ent.set_props(p); s.json = w.json; s.p = w.p; s.fi = this.fi; drawn = true; }
      }
      // The office drew these sprites inline; repaint it onto the entities.
      if (drawn) cx.notify();
    });
  }

  // ------------------------------------------------------------ drawing

  setHover(key, on, cx) {
    const next = on ? key : this.hover === key ? null : this.hover;
    if (next === this.hover) return;
    this.hover = next;
    cx.notify();
  }

  /**
   * An animated sprite for the inside of its box: its Sprite entity when that holds this spec at this tick's look,
   * else the same drawing inline (the entity is made or updated a timer later; see syncSprites).
   */
  animSprite(key, p) {
    const json = JSON.stringify(p);
    this.wantSprites.set(key, { p, json });
    const have = this.sprites.get(key);
    if (have && have.json === json && lookAt(p, have.fi) === lookAt(p, this.fi)) return have.ent;
    this.inlineAnim = true;
    return spriteInner(p, this.fi);
  }

  /** Elements of one character (or leaver), logical px relative to its room. */
  character(d, S, animOk, out, top) {
    const w = this.walkers.get(d.key);
    const leaver = this.leavers.get(d.key);
    const gen = this.gens.get(d.key) ?? 0;
    const id = `ch-${fnv1a(d.key).toString(36)}-${gen}`;
    const hover = (el) => this.clickable(el.on_hover((h, cx) => this.setHover(d.key, h, cx)), d);
    const anim = animOk.has(d.key) ? d.anim : null;
    const full = FRAME_PX * S;

    if (w || leaver) {
      // Walking, or a leaver standing at the door while it fades out.
      const at = w ? walkerAt(w) : leaver.to;
      const dir = w ? w.legs[Math.max(0, w.leg)].dir : "F";
      const dur = w && w.leg >= 0 ? w.legs[w.leg].ms : STAND_MS;
      const el = box({ id, x: (at.x - 16) * S, y: (at.y - 31) * S, w: full, h: full, dur, fade: leaver ? FADE_MS : null, opacity: leaver?.fading ? 0 : null });
      const inner = w ? [this.animSprite(d.key, { kind: "walk", S, sheet: d.sheet, dir, phase: d.phase, w: full, h: full })] : castFrame(S, d.sheet, FRAME.stand);
      out.push({ y: at.y, els: [hover(el.children(inner))] });
      if (this.hover === d.key) top.push(this.nameplate(d, at.x, at.y - 31, S));
      return;
    }

    const els = [];
    const fx = d.at.x, fy = d.at.y;
    let headTop = fy - 31, bubbleX = fx + 4;
    const still = (name) => (Array.isArray(FRAME[name]) ? FRAME[name][0] : FRAME[name] ?? FRAME.stand);
    const typing = anim && anim !== "hop";
    const frame = typing ? frameAt(anim, this.fi + d.phase, 0) : still(d.frame);
    const dim = d.dim ? 0.6 : null;
    if (d.mode === "sit") {
      const clip = d.desk.y + 40 - (fy - 31);
      const b = hover(box({ id, x: (fx - 16) * S, y: (fy - 31) * S, w: full, h: clip * S, dur: STAND_MS, opacity: dim }));
      els.push(typing ? b.child(this.animSprite(d.key, { kind: "sit", S, sheet: d.sheet, anim, phase: d.phase, w: full, h: full }))
        : b.child(strip(S, d.sheet, FRAME_PX, FRAME_PX, SHEET_FRAMES, frame)));
      els.push(artImage(S, "desk-front.png", d.desk.x * S, d.desk.y * S, 40, 40));
    } else if (d.mode === "stand") {
      // Animated (a blocked hop, a cheer): one sprite entity; its spark is drawn inside the box, where it fits.
      const b = hover(box({ id, x: (fx - 16) * S, y: (fy - 31) * S, w: full, h: full, dur: STAND_MS, opacity: dim }));
      els.push(anim ? b.child(this.animSprite(d.key, { kind: "stand", S, sheet: d.sheet, anim, phase: d.phase, frame: still(d.frame), spark: Boolean(d.spark), w: full, h: full }))
        : b.children(castFrame(S, d.sheet, frame)));
      if (d.mug) els.push(artImage(S, d.mug, (fx + 3) * S, (fy - 15) * S, 8, 7));
      if (d.spark && !anim) els.push(artImage(S, "spark.png", (fx + 6) * S, (fy - 30) * S, 7, 7));
    } else if (d.mode === "couch" || d.mode === "sleep") {
      const couch = this.couchCell(d.room);
      if (d.mode === "sleep") {
        els.push(hover(box({ id, x: (fx - 10) * S, y: (fy - 34) * S, w: full, h: full, dur: STAND_MS, opacity: dim })
          .child(strip(S, "sleep.png", FRAME_PX, FRAME_PX, SLEEP_FRAMES, d.member))));
        headTop = fy - 30; bubbleX = fx + 6;
      } else {
        els.push(hover(box({ id, x: (fx - 16) * S, y: (fy - 31) * S, w: full, h: full, dur: STAND_MS, opacity: dim })
          .child(strip(S, d.sheet, FRAME_PX, FRAME_PX, SHEET_FRAMES, FRAME.stand))));
      }
      if (couch) els.push(artImage(S, COUCH_FRONT.file, (couch.x + COUCH_FRONT.x) * S, (HEADER + COUCH_FRONT.y) * S, COUCH_FRONT.w, COUCH_FRONT.h));
    } else if (d.mode === "robot") {
      const b = hover(box({ id, x: (fx - 6) * S, y: (fy - 16) * S, w: 12 * S, h: 16 * S, dur: STAND_MS, opacity: d.opacity !== 1 ? d.opacity : null }));
      els.push(anim === "robot" ? b.child(this.animSprite(d.key, { kind: "robot", S, phase: d.phase, w: 12 * S, h: 16 * S }))
        : b.child(strip(S, "robot.png", 12, 16, 2, 0)));
      headTop = fy - 16; bubbleX = fx + 2;
    } else if (d.mode === "stool") {
      const s2 = d.subScale;
      const b = hover(box({ id, x: fx * S - 16 * s2, y: fy * S - 31 * s2, w: FRAME_PX * s2, h: FRAME_PX * s2, dur: STAND_MS, opacity: dim }));
      els.push(typing ? b.child(this.animSprite(d.key, { kind: "stool", S, s2, sheet: d.sheet, anim, phase: d.phase, w: FRAME_PX * s2, h: FRAME_PX * s2 }))
        : b.child(strip(s2, d.sheet, FRAME_PX, FRAME_PX, SHEET_FRAMES, frame)));
      headTop = fy - Math.ceil((31 * s2) / S);
      bubbleX = fx + 2;
    } else if (d.mode === "dot") {
      els.push(hover(div().id(id).absolute().left((fx - 3) * S).top((fy - 6) * S).w(6 * S).h(6 * S).bg(SHIRT_BY[d.program] ?? SHIRT_BY.other).when(dim != null, (el) => el.opacity(dim))));
      headTop = fy - 6;
    }
    out.push({ y: fy, els });
    const g = this.scene.rooms.find((r) => r.key === d.room)?.geo;
    if (d.bubble) top.push(this.bubble(d, Math.min(bubbleX, (g?.wArt ?? 1e4) - 14), headTop - 5, S, Boolean(anim)));
    if (this.hover === d.key) top.push(this.nameplate(d, fx, headTop, S));
  }

  // ------------------------------------------------------------ clicks (spec 9)

  /** Left click acts on the character; right click on a sub-agent or cron terminal gives it a pane. */
  clickable(el, d) {
    const keepable = (d.kind === "sub" || (d.kind === "cron" && d.live)) && d.address;
    return el.cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.clickChar(d); })
      .when(Boolean(keepable), (x) => x.on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        if (!this.demo && !checking()) run("terminal.keep", { terminal: d.address });
      }));
  }

  clickChar(d) {
    if (checking()) return;
    if (d.kind === "agent" || d.kind === "sub") {
      if (this.demo || !d.address) return;
      if (d.address.startsWith("pane:")) focusPane(d.pane ?? d.address.slice(5));
      else focusAgent(d.address);
      this.closeSelf();
      return;
    }
    if (d.kind === "cron" && d.live && d.address) {
      if (this.demo) return;
      run("terminal.peek", { terminal: d.address });
      this.closeSelf();
      return;
    }
    this.openCard(d);
  }

  /** The popup closes itself after sending you somewhere; the panel and its window stay. */
  closeSelf() {
    const id = props()?.overlay;
    if (this.popup && id) closeOverlay(id);
  }

  /** A finished cron or a service: a small popup card, with the elapsed time brought up to now. */
  openCard(d) {
    let svc = d.svc;
    if (d.kind === "service" && svc) {
      const snap = this.demo ? null : this.services[d.room];
      const cur = [...(snap?.running ?? []), ...(snap?.scheduled ?? [])].find((v) => v.id === svc.id);
      if (cur) svc = cur;
      if (svc.running && svc.sinceS != null && snap?.at != null) svc = { ...svc, sinceS: svc.sinceS + Math.max(0, Math.round((Date.now() - snap.at) / 1000)) };
    }
    const card = cardFor({ ...d, svc }, Date.now());
    openOverlay({ mod: "drover-office", kind: "popup", props: { card }, width: 260, height: 44 + 20 * card.lines.length });
  }

  renderCard() {
    const t = theme() ?? {};
    const c = this.card;
    const meta = metaColor(t, t.background ?? PLATE.bg);
    return div().id("office-card").size_full().p(10).flex().flex_col().gap(4).bg(t.background ?? PLATE.bg)
      .text_color(t.foreground ?? PLATE.fg).text_size(12)
      .child(div().text_size(13).font_weight(600).whitespace_nowrap().overflow_hidden().text_ellipsis().child(String(c.title ?? "")))
      .children((c.lines ?? []).map(([k, v], i) => div().id(`card-${i}`).flex().flex_row().gap(8).h(16).items_center()
        .child(div().w(64).flex_none().text_color(meta).child(String(k)))
        .child(mono(div().min_w(0).flex_1().whitespace_nowrap().overflow_hidden().text_ellipsis().child(String(v))))));
  }

  // ------------------------------------------------------------ header controls

  /** A small square button in a room header: an icon, its tooltip, stop_propagation on press. */
  headerButton(id, icon, label, h, onClick) {
    const t = theme() ?? {};
    const size = Math.max(10, Math.min(20, h - 2));
    return div().id(id).flex_none().w(size + 4).h(h).flex().items_center().justify_center().cursor_pointer().rounded(4)
      .tooltip(label).hover((st) => st.bg(t.hover ?? "#333c57"))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); cx.notify(); })
      .child(svg(icon).size(Math.max(8, Math.min(14, size - 4))).text_color(PLATE.dim));
  }

  /** Over the first room's header, at the right: gear, ⤢ (panel only), × (the panel window). */
  headerControls(g, S) {
    const h = HEADER * S;
    const btns = [this.headerButton("office-gear", ICON.gear, "Office settings", h, () => {
      if (!this.menu && Date.now() - this.menuClosedAt < 250) return;
      this.menu = !this.menu;
    })];
    if (!this.popup) {
      btns.push(this.headerButton("office-open", ICON.open, "Open the office", h, () => { if (!checking()) run("mod.open", { name: "drover-office" }); }));
    }
    if (this.panelWin) {
      btns.push(this.headerButton("office-close", ICON.close, "Close", h, () => { if (!checking()) this.closeWindow(); }));
    }
    return div().absolute().top(0).right(2).h(h).flex().flex_row().items_center().gap(2).bg(PLATE.bg).children(btns);
  }

  /** The gear's menu: one row per setting, under the first room's header. */
  menuEl(g, S) {
    const t = theme() ?? {};
    const rows = prefRows(this.prefs).map((r) => div().id(`menu-${r.cmd}`).h(22).px(8).flex().flex_row().items_center().gap(8)
      .cursor_pointer().rounded(4).hover((st) => st.bg(t.hover ?? "#333c57"))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.prefCommand(r.cmd, cx); cx.notify(); })
      .child(div().flex_1().child(r.label))
      .child(div().flex_none().text_color(PLATE.dim).child(r.value)));
    return div().id("office-menu").absolute().top(g.y + HEADER * S + 2).left(Math.max(0, g.x + g.w - 172)).w(168)
      .p(4).flex().flex_col().rounded(6).bg(PLATE.bg).border_1().border_color("#333c57").text_size(12).text_color(PLATE.fg)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { this.menu = false; this.menuClosedAt = Date.now(); cx.notify(); })
      .children(rows);
  }

  /** A room hidden by "Offline rooms: one line": its plate, with the same tooltip. */
  hiddenPlate(h, i) {
    const dot = { connecting: "#ffcd75", offline: "#566c86" }[h.state] ?? "#566c86";
    return div().id(`hidden-${h.key}`).absolute().left(0).top(i * HIDDEN_H).w_full().h(HIDDEN_H - 2).px(8)
      .flex().flex_row().items_center().gap(6).bg(PLATE.bg).text_size(11).text_color(PLATE.fg).whitespace_nowrap().overflow_hidden()
      .tooltip(unreachableText(h))
      .child(div().flex_none().w(6).h(6).rounded_full().bg(dot))
      .child(div().flex_none().child(String(h.name)))
      .child(div().min_w(0).text_ellipsis().text_color(PLATE.dim).child(h.state === "connecting" ? "connecting" : h.why ? `offline · ${h.why}` : "offline"));
  }

  couchCell(roomKey) {
    return this.scene?.rooms.find((r) => r.key === roomKey)?.geo.lounge.find((c) => c.part === "couch") ?? null;
  }

  bubble(d, x, y, S, blink) {
    const at = (el) => el.absolute().left(x * S).top(y * S).w(14 * S).h(12 * S);
    if (d.bubble === "check") return at(image(artPath(S, "bubble-check.png")));
    if (d.bubble === "zzz") return at(image(artPath(S, "bubble-zzz.png")));
    if (d.bubble === "!") {
      // The "!" blinks on the ticker its owner's hop already runs, so it adds no clock of its own (spec 7).
      const bang = div().id(`bang-${fnv1a(d.key).toString(36)}`).absolute().left(2 * S).top(1 * S).w(10 * S).h(8 * S);
      return at(div())
        .child(image(artPath(S, "bubble.png")).absolute().left(0).top(0).w(14 * S).h(12 * S))
        .child(blink ? bang.child(this.animSprite(`bang:${d.key}`, { kind: "bang", S }))
          : bang.flex().items_center().justify_center().text_size(7 * S).line_height(`${8 * S}px`).font_weight(900).text_color(BANG.color).child("!"));
    }
    if (d.bubble === "!!") return at(image(artPath(S, "bubble-bang.png")));
    return at(image(artPath(S, "bubble.png")));
  }

  nameplate(d, fx, headTop, S) {
    const status = d.kind === "agent" || d.kind === "sub" ? String(d.status) : d.pose.replace("robot-", "");
    return div().absolute().left(fx * S - 60).top(Math.max(0, headTop * S - 22)).w(120).h(18)
      .flex().items_center().justify_center().px(6).rounded(4).bg(PLATE.bg).text_color(PLATE.fg).text_size(11)
      .whitespace_nowrap().overflow_hidden()
      .child(div().min_w(0).text_ellipsis().child(String(d.name)))
      .child(div().flex_none().pl(4).text_color(PLATE.dim).child(status));
  }

  drawRoom(r, S, animOk, first) {
    const g = r.geo;
    const ent = this.rooms.get(r.key);
    const rp = this.roomPropsOf(r);
    // An entity still holding older props (it gets the new ones a timer later) would show the old room for that while.
    const layer = ent && ent.json === propsJson(rp) ? ent.ent : roomLayer(rp);
    const items = [];
    const top = [];
    for (const d of r.draws) this.character(d, S, animOk, items, top);
    for (const [k, l] of this.leavers) {
      if (l.draw.room !== r.key || r.draws.some((d) => d.key === k)) continue;
      this.character({ ...l.draw, key: k }, S, animOk, items, top);
    }
    items.sort((a, b) => a.y - b.y);
    const veil = r.state === "online" ? null
      : div().absolute().left(0).top(HEADER * S).w(g.w).h(g.h - HEADER * S).bg(VEIL).opacity(r.state === "offline" ? 0.72 : 0.5);
    // Over the header, above the veil: the reason a room is dark, on hover.
    const why = r.state === "online" ? null
      : div().id(`plate-why-${r.key}`).absolute().left(0).top(0).w(g.w).h(HEADER * S).tooltip(unreachableText(r));
    return div().id(`room-${r.key}`).absolute().left(g.x).top(g.y).w(g.w).h(g.h).overflow_hidden()
      .child(layer).children(items.flatMap((i) => i.els)).when(veil != null, (el) => el.child(veil)).children(top)
      .when(why != null, (el) => el.child(why))
      .when(first, (el) => el.child(this.headerControls(g, S)));
  }

  /** Room props as drawn. */
  roomPropsOf(r) {
    return r.roomProps;
  }

  /** Sprites that appear later (bubbles, the sleeper strip), decoded ahead so they never flash in. */
  preload(S) {
    const files = ["bubble.png", "bubble-check.png", "bubble-zzz.png", "bubble-bang.png", "sleep.png", "spark.png", "shadow.png"];
    return div().absolute().left(0).top(0).w(1).h(1).overflow_hidden().opacity(0)
      .children(files.map((f) => image(artPath(S, f)).w(1).h(1)));
  }

  render(cx) {
    if (this.card) return this.renderCard();
    this.wantSprites = new Map();
    this.inlineAnim = false;
    this.syncPrefs();
    this.refresh(cx);
    this.syncRooms(cx);
    this.syncTicker(cx);
    this.syncTimers(cx);
    const t = theme() ?? {};
    const sc = this.scene;
    const S = sc?.S ?? 2;
    const contentH = sc?.layout.contentH ?? 0;
    const animOk = sc?.animated ?? new Set();
    const rooms = (sc?.rooms ?? []).map((r, i) => this.drawRoom(r, S, animOk, i === 0));
    const hidden = sc?.hiddenRooms ?? [];
    const roomsH = contentH;
    const fullH = roomsH + (hidden.length ? hidden.length * HIDDEN_H + 4 : 0);
    if (hidden.length) {
      rooms.push(div().absolute().left(0).top(roomsH + 4).w_full().h(hidden.length * HIDDEN_H).children(hidden.map((h, i) => this.hiddenPlate(h, i))));
    }
    const firstGeo = sc?.rooms?.[0]?.geo;
    if (this.menu && firstGeo) rooms.push(this.menuEl(firstGeo, S));
    if (this.demo) {
      rooms.push(div().absolute().top(4).right(84).h(16).px(6).rounded(4).bg(PLATE.bg).text_color("#ffcd75").text_size(11)
        .flex().items_center().child(`demo · ${this.demo}`));
    }
    const content = div().id("office-content").relative().w_full().h(fullH).flex_none().child(this.preload(S)).children(rooms);
    let root = div().id("office").relative().w_full().bg(t.background ?? PLATE.bg).text_color(t.foreground ?? PLATE.fg)
      .overflow_y_scroll()
      .on_size_change((size, cx) => this.onSize(size, cx));
    if (this.popup) {
      // A popup is as tall as its content, up to a cap: probe tall once to learn the cap, then fit the content.
      this.reqH = this.availH == null ? PROBE_H : Math.min(this.availH, Math.max(fullH, 120));
      root = root.h(this.reqH);
    } else {
      root = root.h_full();
    }
    this.syncSprites(cx);
    return root.child(content);
  }

  onSize(size, cx) {
    const w = Math.round(size.width), h = Math.round(size.height);
    let changed = false;
    if (w !== this.W) {
      this.W = w; changed = true;
      if (this.popup && this.availH != null) this.availH = null;   // window resized: learn the new cap
    }
    if (this.popup) {
      if (this.reqH === PROBE_H && h < PROBE_H - 1 && h !== this.availH) { this.availH = h; changed = true; }
    } else if (h !== this.H) { this.H = h; changed = true; }
    if (changed) cx.notify();
  }
}

/** Where a walker is heading now (art px): the end of its current leg, or its start before the first. */
function walkerAt(w) {
  if (w.leg < 0) return w.from;
  const l = w.legs[Math.min(w.leg, w.legs.length - 1)];
  return { x: l.x, y: l.y };
}
