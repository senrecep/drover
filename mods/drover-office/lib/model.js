// What the office shows (spec 5, data model 1-5): rooms from machines(), characters from agents() and terminals(),
// and the pose each character takes from its status and the clock. Pure: Herdr's lists, the clock (`now`) and every
// per-view memory (edges, hysteresis, cron, since) are passed in and handed back, never kept here, so a panel view
// and a popup view of the office never share state. Imports only tree.js (the shared copy) and cast.js.

import { ownStatus, kidStatus, descendants, treeStatus, stillSettled } from "./tree.js";
import { programOf } from "./cast.js";

export const CELEBRATE_MS = 8000;
export const COFFEE_MS = 10 * 60e3;
export const COUCH_MS = 30 * 60e3;
export const BLOCKED_LONG_MS = 60e3;
export const HOLD_MS = 3000;
export const CRON_KEEP_MS = 60e3;
export const COUCH_SEATS = 3;
export const ANIM_CAP = 24;

/** Every pose name a character can be given. "walking" is set by the view while a walk is on. */
export const POSE_NAMES = Object.freeze([
  "typing", "watching", "blocked", "blocked-long", "celebrate", "done-wait", "coffee", "couch", "zzz", "asleep",
  "walking", "sub-idle", "robot-live", "robot-done", "robot-sched", "offline",
]);

// ---------------------------------------------------------------- rooms

/** Room key: "local" for this computer, else the machine name. */
export const roomKey = (name) => name ?? "local";

/**
 * Rooms in machines() order with this computer first (Herdr already leaves temporary machines out of machines()).
 * @param {{name:string|null, layout:"loading"|"ready"|"unavailable"}[]} machineList
 * @param {string} localName
 * @param {Map<string,{state?:string, why?:string|null, since_ms?:number|null}>|null} [hcStates] from `hc machine ls --json`
 */
export function deriveRooms(machineList, localName, hcStates = null) {
  const list = (machineList ?? []).filter(Boolean);
  const local = list.filter((m) => m.name == null);
  const rest = list.filter((m) => m.name != null);
  const seen = new Set();
  const out = [];
  for (const m of [...(local.length ? local.slice(0, 1) : [{ name: null, layout: "ready" }]), ...rest]) {
    const key = roomKey(m.name);
    if (seen.has(key)) continue;
    seen.add(key);
    const state = m.name == null ? "online" : m.layout === "ready" ? "online" : m.layout === "loading" ? "connecting" : "offline";
    const hs = m.name == null ? null : hcStates?.get?.(m.name) ?? null;
    out.push({ key, name: m.name ?? localName, machine: m.name, state, why: hs?.why ?? null, since: hs?.since_ms ?? null });
  }
  return out;
}

/** Machine of a terminal: its space's machine, else the address's "machine/" prefix, else this computer (null). */
export function machineOf(address, space, spaceById) {
  const s = space != null ? spaceById?.get?.(space) : undefined;
  if (s) return s.machine ?? null;
  const a = String(address ?? "");
  const i = a.indexOf("/");
  return i > 0 ? a.slice(0, i) : null;
}

/** Whether a terminal is running: Herdr says "live"; anything else with an exit code is finished. */
export const isLive = (k) => k?.state === "live" || k?.state === "running";

// ---------------------------------------------------------------- identity

/** Character key: agents and sub-agents by address (it survives core restarts), cron by room + its office.name. */
export function charKey(k) {
  if (k.kind === "cron") return `cron:${k.room}:${k.labels?.["office.name"] ?? k.name ?? k.address}`;
  if (k.kind === "service") return `svc:${k.room}:${k.unit ?? k.id}`;
  return `ag:${k.address}`;
}

const phaseOfBg = (bg, address) => (bg == null ? undefined : typeof bg.get === "function" ? bg.get(address) : bg[address]);

// ---------------------------------------------------------------- since

/**
 * Change times for agents whose `since` is null (older cores, remote agents): overview's track(). A status change
 * stamps now; a first-seen agent takes its tab's changed_at (or now). Done and idle count as one, as looking turns
 * done into idle. Records gone for 7 days are dropped.
 * @returns {{ memo: object, changed: boolean }} a new memo; the one passed in is not modified
 */
export function trackSince(memo, agentList, tabChangedAt, now) {
  const out = { ...(memo ?? {}) };
  let changed = false;
  for (const a of agentList ?? []) {
    const s = a.status === "done" ? "idle" : a.status;
    const had = out[a.address];
    if (had?.s === s) continue;
    const tabAt = tabChangedAt?.get?.(a.tab);
    out[a.address] = { s, at: had ? now : (tabAt ?? now) };
    changed = true;
  }
  if (changed) {
    const listed = new Set((agentList ?? []).map((a) => a.address));
    for (const [k, c] of Object.entries(out)) if (!listed.has(k) && now - c.at > 7 * 864e5) delete out[k];
  }
  return { memo: out, changed };
}

/** tab id → changed_at, from spaces(). */
export function tabTimes(spaceList) {
  const m = new Map();
  for (const s of spaceList ?? []) for (const t of s.tabs ?? []) if (t.changed_at != null) m.set(t.id, t.changed_at);
  return m;
}

// ---------------------------------------------------------------- cron terminals

/**
 * Labelled cron terminals (`hc run --label office.kind=cron --label office.name=<name>`), remembered so a finished
 * run stays on the rack for 60 s. Each run has a new address; the character key is the room + office.name.
 * @returns {object} a new memo { [cronKey]: { room, label, address, live, exit, endedAt } }
 */
export function trackCron(memo, all, now, spaceList = []) {
  const spaceById = new Map((spaceList ?? []).map((s) => [s.id, s]));
  const prev = memo ?? {};
  const out = {};
  const terms = (all ?? []).filter((k) => k?.labels?.["office.kind"] === "cron");
  // Live runs win over finished ones of the same name; among finished, the latest end.
  const pick = new Map();
  for (const k of terms) {
    const room = roomKey(machineOf(k.address, k.space, spaceById));
    const key = charKey({ kind: "cron", room, labels: k.labels, name: k.name, address: k.address });
    const live = isLive(k);
    const cur = pick.get(key);
    const end = k.finished_at ?? 0;
    if (!cur || (live && !cur.live) || (!live && !cur.live && end > (cur.k.finished_at ?? 0))) pick.set(key, { k, live, room });
  }
  for (const [key, { k, live, room }] of pick) {
    const label = String(k.labels?.["office.name"] ?? k.name ?? k.address);
    const p = prev[key];
    if (live) out[key] = { room, label, address: k.address, live: true, exit: null, endedAt: null };
    else {
      const exit = k.exit_code ?? null;
      const endedAt = p && !p.live && p.address === k.address && p.endedAt != null ? p.endedAt : (k.finished_at ?? now);
      out[key] = { room, label, address: k.address, live: false, exit, endedAt };
    }
  }
  // A live run that vanished from terminals() finished now, exit unknown; a finished one is kept for 60 s.
  for (const [key, p] of Object.entries(prev)) {
    if (out[key]) continue;
    if (p.live) out[key] = { ...p, live: false, exit: null, endedAt: now };
    else if (now - p.endedAt < CRON_KEEP_MS) out[key] = { ...p };
  }
  return out;
}

/** Cron terminals to show per room, in rackSlots()'s shape { key, label, live, exit }. */
export function cronTermsByRoom(cronMemo, now) {
  const m = new Map();
  for (const [key, c] of Object.entries(cronMemo ?? {})) {
    if (!c.live && !(now - c.endedAt < CRON_KEEP_MS)) continue;
    if (!m.has(c.room)) m.set(c.room, []);
    m.get(c.room).push({ key, label: c.label, live: c.live, exit: c.exit, address: c.address });
  }
  return m;
}

/** Rack characters of one room from rackSlots(...).slots. */
export function rackCharacters(room, slots) {
  return (slots ?? []).map((s) => ({
    // Spec keys (charKey): cron:<room>:<name> for labelled cron terminals, svc:<room>:<unit> for services.
    key: s.source === "service" ? `svc:${room}:${s.svc?.id ?? s.key}` : s.term?.key ?? `cron:${room}:${s.label}`,
    slot: s.key, unit: s.svc?.id ?? null,
    kind: s.source === "service" ? "service" : "cron", room, name: s.label, label: s.label,
    source: s.source, running: Boolean(s.running), led: s.led,
    address: s.term?.address ?? null, live: s.source === "cron-term" ? Boolean(s.term?.live) : null,
    exit: s.term?.exit ?? s.svc?.lastExit ?? null, svc: s.svc ?? null,
  }));
}

// ---------------------------------------------------------------- collect

const tail = (addr) => String(addr ?? "").split("/").pop();

/** Characters a room had, rebuilt from its seat records alone (after a restart, for a room that isn't online). */
export function fromSeats(roomKeyName, roomMap) {
  const out = [];
  for (const [key, e] of Object.entries(roomMap ?? {})) {
    if (!key.startsWith("ag:")) continue;
    const address = key.slice(3);
    out.push({
      key, kind: e.parent != null ? "sub" : "agent", room: roomKeyName, address, pane: null,
      parent: e.parent ?? null, app: null, programKey: "agent", program: "other", name: tail(address),
      status: "idle", since: e.seen, bg: undefined, notNews: false, snoozedUntil: null, remembered: true,
    });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "agent" ? -1 : 1));
}

/** What is kept of a character for an offline room (no functions, no live-only fields). */
export const rememberChar = (c) => ({
  key: c.key, kind: c.kind, room: c.room, address: c.address, pane: c.pane ?? null, parent: c.parent ?? null,
  app: c.app ?? null, programKey: c.programKey ?? "agent", program: c.program ?? "other", name: c.name,
  status: c.status, since: c.since,
});

/** Updates the per-room memory of characters: online rooms take what is there now, others keep theirs. */
export function remember(memo, rooms, byRoom) {
  const out = { ...(memo ?? {}) };
  for (const r of rooms) if (r.state === "online") out[r.key] = (byRoom.get(r.key) ?? []).map(rememberChar);
  return out;
}

/**
 * Characters per room. Top agents (not nested under another listed agent) sit at desks; their live sub-agents
 * (nested agents included, shown once) sit on stools with `parent` = the nearest agent ancestor's key.
 * Rooms that are not online show what was there last: live entries if Herdr still lists any, else `remembered`,
 * else the seat records.
 * @param {{ agentList: object[], spaceList?: object[], machineList?: object[], all?: object[], now: number,
 *           bg?: Map<string,"held"|"bg">|object, localName?: string, hcStates?: Map|null, rooms?: object[],
 *           sinceMemo?: object, remembered?: object, seatStore?: object }} input
 * @returns {{ rooms: object[], byRoom: Map<string, object[]> }}
 */
export function collect(input) {
  const { agentList = [], spaceList = [], machineList = [], all = [], now, bg, localName = "This Mac" } = input;
  const rooms = input.rooms ?? deriveRooms(machineList, localName, input.hcStates ?? null);
  const roomByKey = new Map(rooms.map((r) => [r.key, r]));
  const spaceById = new Map(spaceList.map((s) => [s.id, s]));
  const listed = new Map(agentList.map((a) => [a.address, a.status]));
  const agentByAddr = new Map(agentList.map((a) => [a.address, a]));
  const termByAddr = new Map(all.map((k) => [k.address, k]));
  const sinceMemo = input.sinceMemo ?? {};
  const byRoom = new Map(rooms.map((r) => [r.key, []]));

  const descOf = new Map(agentList.map((a) => [a.address, descendants(all, a.address)]));
  const nested = new Set();
  for (const d of descOf.values()) for (const k of d) nested.add(k.address);
  const top = agentList.filter((a) => !nested.has(a.address));
  const agentAddrs = new Set([...top.map((a) => a.address), ...nested]);

  const sinceOf = (addr, own) => own ?? agentByAddr.get(addr)?.since ?? sinceMemo[addr]?.at ?? termByAddr.get(addr)?.since ?? now;
  const nearestAgent = (k) => {
    const seen = new Set();
    let p = k.parent;
    while (p != null && !seen.has(p)) {
      if (agentAddrs.has(p)) return p;
      seen.add(p);
      p = termByAddr.get(p)?.parent;
    }
    return null;
  };

  const placed = new Set();
  for (const a of top) {
    const room = roomKey(machineOf(a.address, a.space, spaceById));
    if (!roomByKey.has(room)) continue;
    const kids = descOf.get(a.address) ?? [];
    const kidWords = kids.map((k) => kidStatus(k, listed));
    const own = ownStatus(a.status, a.address, all);
    const status = treeStatus(own, kidWords);
    const term = termByAddr.get(a.address);
    const snoozedUntil = Number(term?.labels?.snoozed) || null;
    const key = charKey({ kind: "agent", address: a.address });
    byRoom.get(room).push({
      key, kind: "agent", room, address: a.address, pane: a.pane ?? null, parent: null, app: a.app ?? null,
      programKey: a.program?.key ?? "agent", program: programOf(a.app, a.program?.key),
      name: a.pane_name || a.title || a.program?.name || tail(a.address), status, own,
      since: a.since ?? sinceMemo[a.address]?.at ?? now, bg: phaseOfBg(bg, a.address),
      notNews: stillSettled(term, own, kidWords) || (snoozedUntil != null && snoozedUntil > now),
      snoozedUntil: snoozedUntil != null && snoozedUntil > now ? snoozedUntil : null,
      focused: Boolean(a.focused), subs: kids.length,
    });
    placed.add(a.address);
    for (const k of kids) {
      if (placed.has(k.address)) continue;
      placed.add(k.address);
      const parentAddr = nearestAgent(k) ?? a.address;
      const listedK = agentByAddr.get(k.address);
      byRoom.get(room).push({
        key: charKey({ kind: "sub", address: k.address }), kind: "sub", room, address: k.address,
        pane: listedK?.pane ?? k.pane ?? null, parent: charKey({ kind: "agent", address: parentAddr }),
        app: listedK?.app ?? k.app ?? null, programKey: k.program?.key ?? "agent", program: programOf(listedK?.app ?? k.app, k.program?.key),
        name: listedK?.pane_name || k.name || k.title || k.program?.name || tail(k.address),
        status: kidStatus(k, listed), own: k.status ?? null, since: sinceOf(k.address, listedK?.since ?? null),
        bg: undefined, notNews: false, snoozedUntil: null, focused: Boolean(listedK?.focused),
      });
    }
  }

  for (const r of rooms) {
    if (r.state === "online") continue;
    if (byRoom.get(r.key).length) continue;
    const mem = input.remembered?.[r.key];
    byRoom.set(r.key, mem?.length ? mem.map((c) => ({ ...c, remembered: true })) : fromSeats(r.key, input.seatStore?.[r.key]));
  }
  return { rooms, byRoom };
}

// ---------------------------------------------------------------- edges

/** A fresh per-view edge state. The first edges() call seeds it without starting any celebration. */
export const newEdges = () => ({ seeded: false, prev: new Map(), celebrate: new Map() });

/**
 * Status edges: only working → done starts a celebration, which lasts until the done's `since` + 8 s.
 * Not replayed on reload: the first call only seeds `prev`. Returns a new state.
 * @param {{seeded:boolean, prev:Map<string,string>, celebrate:Map<string,number>}} state
 * @param {{key:string, status:string, since?:number}[]} chars
 */
export function edges(state, chars, now) {
  const s = state ?? newEdges();
  const prev = new Map();
  const celebrate = new Map();
  for (const c of chars) {
    const before = s.prev.get(c.key);
    prev.set(c.key, c.status);
    const kept = s.celebrate.get(c.key);
    if (c.status !== "done") continue;
    if (kept != null && kept > now) { celebrate.set(c.key, kept); continue; }
    if (s.seeded && before === "working") {
      const start = c.since != null && c.since <= now && now - c.since < CELEBRATE_MS ? c.since : now;
      celebrate.set(c.key, start + CELEBRATE_MS);
    }
  }
  return { seeded: true, prev, celebrate };
}

// ---------------------------------------------------------------- poses

const POSE = {
  typing: { place: "desk", frame: "type", anim: "type", screen: "green" },
  watching: { place: "desk", frame: "type", screen: "amber" },
  blocked: { place: "front", frame: "handup", anim: "hop", bubble: "!", screen: "red" },
  "blocked-long": { place: "front", frame: "handup", anim: "hop", bubble: "!!", screen: "red" },
  celebrate: { place: "front", frame: "cheer", anim: "cheer", bubble: "check" },
  "done-wait": { place: "desk", frame: "type", bubble: "check", screen: "blue" },
  coffee: { place: "coffee", frame: "stand", mug: true },
  couch: { place: "couch", frame: "stand" },
  zzz: { place: "desk", frame: "slump", bubble: "zzz" },
  asleep: { place: "desk", frame: "slump", bubble: "zzz" },
  "sub-idle": { place: "stool", frame: "stand" },
  "robot-live": { place: "rack", frame: "robot", anim: "robot", led: "green" },
  "robot-done": { place: "rack", frame: "robot", led: "green" },
  "robot-sched": { place: "rack", frame: "robot", opacity: 0.5, led: "off" },
  offline: { place: "desk", frame: "slump", dim: true },
};

const make = (pose, extra = {}) => ({
  pose, place: "desk", frame: "stand", anim: null, bubble: null, screen: null, led: null, mug: false, dim: false, opacity: 1,
  ...POSE[pose], ...extra,
});

/**
 * The pose of one character (spec 5 table). Not the couch limit or hysteresis: see poseAll() and settle().
 * @param {object} ch a collect() / rackCharacters() character
 * @param {{ now:number, roomState?:string, celebrateUntil?:number|null }} ctx
 */
export function poseFor(ch, ctx) {
  const now = ctx.now;
  const offline = (ctx.roomState ?? "online") !== "online";
  if (ch.kind === "cron" || ch.kind === "service") {
    const red = ch.led === "red";
    if (offline) return make("robot-sched", { opacity: 1, dim: true, led: "off" });
    if (ch.source === "cron-term") {
      return ch.live ? make("robot-live") : make("robot-done", { led: red ? "red" : "green", bubble: red ? "!" : null });
    }
    return ch.running ? make("robot-live") : make("robot-sched", { led: red ? "red" : "off" });
  }
  if (offline) {
    const awake = ch.status === "working" || ch.status === "blocked";
    return make("offline", { frame: awake ? "stand" : "slump", place: ch.kind === "sub" ? "stool" : "desk" });
  }
  const age = now - (ch.since ?? now);
  if (ch.kind === "sub") {
    if (ch.status === "blocked") return make(age >= BLOCKED_LONG_MS ? "blocked-long" : "blocked", { place: "stool" });
    if (ch.status === "working") return make("typing", { place: "stool", screen: null });
    return make("sub-idle");
  }
  if (ch.status === "blocked") return make(age >= BLOCKED_LONG_MS ? "blocked-long" : "blocked");
  if (ch.status === "working" || ch.bg === "held") return make("typing");
  if (ch.bg === "bg") return make("watching");
  if (ch.notNews) return make("asleep");
  if (ch.status === "done") return ctx.celebrateUntil != null && ctx.celebrateUntil > now ? make("celebrate") : make("done-wait");
  return make(age < COFFEE_MS ? "coffee" : age < COUCH_MS ? "couch" : "zzz");
}

/**
 * Poses for one room's characters, with the couch limit: 3 seats; those already on it keep theirs, then the
 * longest idle. An idle 10-30 min character without a couch seat waits at its desk; a sleeper on the couch stays.
 * @param {object[]} chars
 * @param {{ now:number, roomState?:string, celebrate?:Map<string,number>, current?:Map<string,{place:string}> }} ctx
 * @returns {Map<string, object>}
 */
export function poseAll(chars, ctx) {
  const out = new Map();
  for (const c of chars) out.set(c.key, poseFor(c, { now: ctx.now, roomState: ctx.roomState, celebrateUntil: ctx.celebrate?.get(c.key) }));
  const onCouch = (k) => ctx.current?.get(k)?.place === "couch";
  const want = chars.filter((c) => {
    const p = out.get(c.key).pose;
    return p === "couch" || ((p === "zzz" || p === "asleep") && onCouch(c.key));
  });
  want.sort((a, b) => (onCouch(b.key) - onCouch(a.key)) || ((a.since ?? 0) - (b.since ?? 0)) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  want.forEach((c, i) => {
    const p = out.get(c.key);
    out.set(c.key, { ...p, place: i < COUCH_SEATS ? "couch" : "desk", couchSeat: i < COUCH_SEATS ? i : null });
  });
  return out;
}

// ---------------------------------------------------------------- hysteresis

/** Where a place is, for walking: the desk and its front are one spot. */
export const spotOf = (place) => (place === "front" ? "desk" : place);

const IMMEDIATE = new Set(["typing", "watching", "blocked", "blocked-long"]);

/**
 * Hysteresis (spec 5): a pose change that needs a walk must hold for 3 s; going back to work or getting blocked
 * switches (and walks back) at once; changes at the same spot are immediate. First-seen characters take their pose.
 * @param {Map<string,{pose:object, pending:{pose:object, at:number}|null}>} state per view; not modified
 * @param {Map<string, object>} wanted poseAll() output
 * @returns {{ state: Map, shown: Map<string, object>, walks: {key:string, from:string, to:string}[] }}
 */
export function settle(state, wanted, now) {
  const next = new Map();
  const shown = new Map();
  const walks = [];
  for (const [key, w] of wanted) {
    const cur = state?.get(key);
    if (!cur) { next.set(key, { pose: w, pending: null }); shown.set(key, w); continue; }
    const from = spotOf(cur.pose.place), to = spotOf(w.place);
    if (from === to || IMMEDIATE.has(w.pose)) {
      if (from !== to) walks.push({ key, from, to });
      next.set(key, { pose: w, pending: null });
      shown.set(key, w);
      continue;
    }
    const pend = cur.pending && spotOf(cur.pending.pose.place) === to ? cur.pending : { pose: w, at: now };
    if (now - pend.at >= HOLD_MS) {
      walks.push({ key, from, to });
      next.set(key, { pose: w, pending: null });
      shown.set(key, w);
    } else {
      next.set(key, { pose: cur.pose, pending: { pose: w, at: pend.at } });
      shown.set(key, cur.pose);
    }
  }
  return { state: next, shown, walks };
}

// ---------------------------------------------------------------- clock

/**
 * The next time a pose changes on the clock alone (one timer.after, never a per-second tick), or null.
 * Covers: celebration end, idle 10 min / 30 min, blocked 60 s ("!!"), a snooze ending, the 3 s hold, and a finished
 * cron run leaving the rack after 60 s. Characters in rooms that are not online never change on the clock.
 * @param {object[]} chars
 * @param {number} now
 * @param {{ celebrate?: Map<string,number>, settle?: Map, cron?: object, rooms?: {key:string, state:string}[] }} [extra]
 */
export function nextPoseAt(chars, now, extra = {}) {
  let best = Infinity;
  const consider = (t) => { if (t != null && Number.isFinite(t) && t > now && t < best) best = t; };
  const offline = new Set((extra.rooms ?? []).filter((r) => r.state !== "online").map((r) => r.key));
  for (const c of chars ?? []) {
    if (offline.has(c.room) || c.kind === "cron" || c.kind === "service") continue;
    const since = c.since ?? now;
    if (c.status === "blocked") { consider(since + BLOCKED_LONG_MS); continue; }
    if (c.status === "working" || c.bg === "held" || c.bg === "bg") continue;
    if (c.snoozedUntil != null) consider(c.snoozedUntil);
    if (c.notNews) continue;
    if (c.status === "done") { consider(extra.celebrate?.get(c.key)); continue; }
    if (c.kind === "sub") continue;
    consider(since + COFFEE_MS);
    consider(since + COUCH_MS);
  }
  for (const v of extra.settle?.values?.() ?? []) if (v.pending) consider(v.pending.at + HOLD_MS);
  for (const c of Object.values(extra.cron ?? {})) {
    if (!c.live && c.endedAt != null && !offline.has(c.room)) consider(c.endedAt + CRON_KEEP_MS);
  }
  return best === Infinity ? null : best;
}

// ---------------------------------------------------------------- ticker

const ANIMATES = new Set(["type", "cheer", "robot", "walk", "walkR", "walkL", "walkF"]);

/**
 * Which characters move on the ticker: typing, celebrating, walking and live robots, at most `cap` (24), in the order
 * given; the blocked hop only while fewer than `cap` others move. Rooms not online are passed with anim null.
 * @param {{key:string, anim:string|null}[]} list
 * @returns {Set<string>} its size is the view's animatedCount
 */
export function animated(list, cap = ANIM_CAP) {
  const out = new Set();
  for (const c of list) if (c.anim && ANIMATES.has(c.anim) && out.size < cap) out.add(c.key);
  for (const c of list) if (c.anim === "hop" && out.size < cap) out.add(c.key);
  return out;
}
