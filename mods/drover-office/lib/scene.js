// The office scene (spec 5, 6): one pure pass from Herdr's lists (or the demo fixture) to what is drawn.
// Rooms, seats, poses with hysteresis, the layout, and per character where it stands, sits or sleeps, in room-local
// art px. Walks, arrivals and leavers come out as spot-to-spot requests; main.js animates them.
// Pure: imports only the other pure modules, so node:test runs it exactly as the engine does.

import { demoData } from "./demo.js";
import {
  collect, rackCharacters, edges, newEdges, poseAll, settle, nextPoseAt, animated, spotOf,
  trackCron, cronTermsByRoom, trackSince, tabTimes, remember,
} from "./model.js";
import { assignSeats, maxDeskSeat } from "./seats.js";
import { rackSlots } from "./services.js";
import { castRoom, subCast, sheetFor, SHIRT_BY, mugFor, phaseOf } from "./cast.js";
import { fit, seatVisible, HEADER, WALL, TILE, RACK_PER_COL } from "./layout.js";

/** Monitor screen colours by pose (spec 5). */
export const SCREEN = Object.freeze({ green: "#3ec46d", amber: "#e0b000", red: "#b13e53", blue: "#3b5dc9" });
/** Rack LED colours (Sweetie-16 lime and red). */
export const LED = Object.freeze({ green: "#a7f070", red: "#b13e53" });
/** Manifest desk numbers (art px, slot-local). */
export const DESK_ART = Object.freeze({ sitX: 20, sitY: 44, clipBottom: 40, screen: { x: 18, y: 14, w: 5, h: 5 }, bezel: { x: 17, y: 14, w: 7, h: 6 } });
/** Robots stand in a row in front of the rack, this far apart (art px). */
const ROBOT_STEP = 10;
const ROBOT_MIN_STEP = 6;
/** Coffee drinkers stand side by side from the machine towards the water cooler (art px). */
const COFFEE_STEP = [0, 12, 24];

/** A fresh per-view scene state. `seats` is the stored seat map (loadSeats()). */
export function newSceneState(seats = {}) {
  return { edges: newEdges(), settle: new Map(), seats: seats ?? {}, cron: {}, since: {}, remembered: {}, known: null };
}

const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Where a character stands to walk from or to a spot (feet, art px). Desk and its front are one spot. */
function spotPoint(geo, spot, d) {
  const a = geo.anchors;
  if (spot === "coffee") return a.coffee;
  if (spot === "couch") return a.couch[Math.min(2, Math.max(0, d?.couchSeat ?? 0))];
  if (spot === "desk" && d?.seat != null) return geo.frontFeet(d.seat);
  return null;
}

function robotSpot(geo, k, n) {
  const rack = geo.lounge.find((p) => p.part === "rack");
  const x0 = rack.x + rack.w + 6, x1 = geo.wArt - 6;
  // Robots line up right of the rack, closing ranks (down to half a robot apart) before any stands left of it.
  const step = n > 1 ? Math.max(ROBOT_MIN_STEP, Math.min(ROBOT_STEP, (x1 - x0) / (n - 1))) : ROBOT_STEP;
  const fitRight = x1 >= x0 ? Math.floor((x1 - x0) / step) + 1 : 0;
  const x = k < fitRight ? x0 + k * step : rack.x - 5 - (k - fitRight) * ROBOT_STEP;
  return { x: Math.round(x), y: HEADER + WALL };
}

/**
 * Builds the scene. Returns the new state (the one passed in is not modified) and what to draw.
 * @param {object} input collect() input plus `cronTerms` (room → list, demo only) and `services` (room → snapshot)
 * @param {ReturnType<typeof newSceneState>} st
 * @param {number} now
 * @param {{ W?: number, H?: number, mode?: "panel"|"popup", prefs?: object }} view
 */
export function buildScene(input, st, now, view = {}) {
  const prefs = view.prefs ?? {};
  const sinceRes = input.agentList?.some((a) => a.since == null)
    ? trackSince(st.since, input.agentList, tabTimes(input.spaceList), now) : { memo: st.since, changed: false };
  const { rooms: allRooms, byRoom } = collect({
    ...input, now, sinceMemo: sinceRes.memo,
    remembered: { ...st.remembered, ...(input.remembered ?? {}) }, seatStore: st.seats,
  });
  const rooms = prefs.showOffline === false ? allRooms.filter((r) => r.state === "online") : allRooms;
  // Hidden by the setting, each shown as a one-line plate (main.js).
  const hiddenRooms = prefs.showOffline === false
    ? allRooms.filter((r) => r.state !== "online").map((r) => ({ key: r.key, name: r.name, state: r.state, why: r.why ?? null, since: r.since ?? null }))
    : [];
  const cronMemo = input.cronTerms ? st.cron : trackCron(st.cron, input.all, now, input.spaceList);
  const cronBy = input.cronTerms ? new Map(Object.entries(input.cronTerms)) : cronTermsByRoom(cronMemo, now);
  const services = prefs.services === false ? null : input.services ?? null;

  // Seats, room by room (cron terminals and services take rack slots).
  let store = st.seats;
  let seatsChanged = false;
  const per = rooms.map((r) => {
    const slots = rackSlots(cronBy.get(r.key) ?? [], services?.[r.key] ?? null);
    const rack = rackCharacters(r.key, slots.slots);
    const people = byRoom.get(r.key) ?? [];
    const chars = [...people, ...rack];
    const res = assignSeats(r, chars, store, now);
    store = res.store;
    seatsChanged ||= res.changed;
    const maxSeat = r.state === "online" ? res.maxSeat : maxDeskSeat(store[r.key]);
    return { room: r, chars, seats: res.seats, more: res.more, maxSeat, rackMore: slots.more, racks: slots.slots.length };
  });

  // Edges once over every room (the state keeps only the keys it is given).
  const everyone = per.flatMap((p) => p.chars);
  const edgeState = edges(st.edges, everyone, now);
  const current = new Map([...st.settle].map(([k, v]) => [k, { place: v.pose.place }]));
  const wanted = new Map();
  for (const p of per) {
    const poses = poseAll(p.chars, { now, roomState: p.room.state, celebrate: edgeState.celebrate, current });
    for (const [k, v] of poses) wanted.set(k, v);
  }
  const prevPose = new Map([...st.settle].map(([k, v]) => [k, v.pose]));
  const sett = settle(st.settle, wanted, now);

  const layout = fit(view.W ?? 900, view.H ?? 600, {
    mode: view.mode ?? "popup", compact: prefs.compact ?? "auto",
    rooms: per.map((p) => ({ key: p.room.key, maxSeat: p.maxSeat, racks: p.racks })),
  });
  const S = layout.scale;
  const geoOf = new Map(layout.rooms.map((g) => [g.key, g]));

  const outRooms = [];
  const draws = new Map();
  const known = new Map();
  for (const p of per) {
    const r = p.room, geo = geoOf.get(r.key);
    const online = r.state === "online";
    const deskOf = (k) => { const s = p.seats.get(k); return s?.ns === "desk" ? s.seat : null; };
    const agents = p.chars.filter((c) => c.kind === "agent").sort((a, b) => ((deskOf(a.key) ?? 1e9) - (deskOf(b.key) ?? 1e9)) || byKey(a.key, b.key));
    const cast = castRoom(agents.map((c) => c.key));
    const screens = [];
    const leds = [];
    const list = [];
    let deskHidden = 0;
    let robotIx = 0;
    const robots = p.chars.filter((c) => (c.kind === "cron" || c.kind === "service") && wanted.get(c.key)?.pose !== "robot-sched").length;
    let coffeeIx = 0;
    const rackChars = p.chars.filter((c) => c.kind === "cron" || c.kind === "service")
      .sort((a, b) => (p.seats.get(a.key)?.seat ?? 99) - (p.seats.get(b.key)?.seat ?? 99));

    for (const c of [...agents, ...p.chars.filter((c) => c.kind === "sub"), ...rackChars]) {
      const pose = sett.shown.get(c.key) ?? wanted.get(c.key);
      if (!pose) continue;
      const seatInfo = p.seats.get(c.key);
      const base = {
        key: c.key, room: r.key, kind: c.kind, name: c.name ?? c.label ?? c.key, status: c.status ?? (c.running ? "running" : "idle"),
        program: c.program ?? "other", pose: pose.pose, frame: pose.frame, anim: online ? pose.anim : null,
        bubble: online ? pose.bubble : null, dim: Boolean(pose.dim), opacity: pose.opacity ?? 1, phase: phaseOf(c.key),
        seat: null, couchSeat: pose.couchSeat ?? null,
        // For clicks (spec 9): what to focus, peek or describe.
        address: c.address ?? null, pane: c.pane ?? null, source: c.source ?? null, live: c.live ?? null,
        exit: c.exit ?? null, svc: c.svc ?? null,
      };
      if (c.kind === "cron" || c.kind === "service") {
        const n = seatInfo?.seat ?? 0;
        if (pose.led && pose.led !== "off") {
          const col = Math.floor(n / RACK_PER_COL), j = n % RACK_PER_COL;
          const rack = geo.lounge.find((q) => q.part === "rack");
          leds.push({ x: rack.x + col * TILE + 11, y: HEADER + 2 + 4 + 7 * j, color: LED[pose.led] ?? LED.green });
        }
        if (pose.pose === "robot-sched") continue;
        const at = robotSpot(geo, robotIx++, robots);
        list.push({ ...base, mode: "robot", at, standAt: at, head: { x: at.x, y: at.y - 16 } });
        continue;
      }
      const member = c.kind === "sub" ? subCast(cast, c.parent, c.key) : cast.get(c.key) ?? 0;
      const d = { ...base, member, sheet: sheetFor(member) };
      if (c.kind === "sub") {
        const parentSeat = deskOf(c.parent);
        if (parentSeat == null || seatInfo?.ns !== "sub" || !seatVisible(geo, parentSeat)) continue;
        const at = geo.stoolFeet(parentSeat, seatInfo.seat);
        const s2 = Math.max(1, S - 1);
        list.push({ ...d, mode: S >= 2 ? "stool" : "dot", subScale: s2, at, standAt: at, head: { x: at.x, y: at.y - Math.round(28 * s2 / S) } });
        continue;
      }
      const seat = deskOf(c.key);
      d.seat = seat;
      if (seat != null && !seatVisible(geo, seat)) { deskHidden++; continue; }
      if (seat != null) {
        const sc = pose.place === "desk" || pose.place === "front" ? SCREEN[pose.screen] ?? null : null;
        screens.push({ seat, bezel: SHIRT_BY[c.program] ?? SHIRT_BY.other, screen: online ? sc : null });
      }
      const front = seat != null ? geo.frontFeet(seat) : geo.anchors.door;
      if (pose.place === "coffee") {
        const k = coffeeIx++;
        const at = { x: geo.anchors.coffee.x + COFFEE_STEP[k % COFFEE_STEP.length], y: geo.anchors.coffee.y + (k >= COFFEE_STEP.length ? 3 : 0) };
        list.push({ ...d, mode: "stand", at, standAt: at, mug: mugFor(c.program), head: { x: at.x, y: at.y - 28 } });
      } else if (pose.place === "couch") {
        const at = geo.anchors.couch[pose.couchSeat ?? 0];
        const sleeping = pose.pose === "zzz" || pose.pose === "asleep";
        list.push({ ...d, mode: sleeping ? "sleep" : "couch", at, standAt: at, head: { x: at.x, y: at.y - 26 } });
      } else if (pose.place === "front" && seat != null) {
        list.push({ ...d, mode: "stand", at: front, standAt: front, spark: pose.pose === "celebrate", head: { x: front.x, y: front.y - 28 } });
      } else if (seat != null) {
        const dx = geo.deskXY(seat);
        const at = { x: dx.x + DESK_ART.sitX, y: dx.y + DESK_ART.sitY };
        list.push({ ...d, mode: "sit", at, standAt: front, desk: dx, head: { x: at.x, y: dx.y + 16 } });
      }
    }
    for (const x of list) {
      draws.set(x.key, x);
      if (online && (x.kind === "agent")) known.set(x.key, x);
    }
    const sheets = [...new Set(list.filter((x) => x.sheet).map((x) => x.sheet))].sort();
    outRooms.push({
      key: r.key, name: r.name, state: r.state, why: r.why, since: r.since, geo, draws: list,
      roomProps: {
        key: r.key, S, wArt: geo.wArt, hArt: geo.hArt, cols: geo.cols, rows: geo.rows, capacity: geo.capacity,
        rackCols: geo.rackCols, lounge: geo.lounge, state: r.state, name: r.name, why: r.why ?? null, since: r.since ?? null,
        screens: screens.sort((a, b) => a.seat - b.seat), leds, deskMore: deskHidden, rackMore: p.rackMore,
        racks: p.racks, sheets, subScale: Math.max(1, S - 1),
      },
    });
  }

  // Walks between spots (hysteresis passed), from where the character stood before.
  const walks = [];
  if (prefs.animations !== false) {
    for (const w of sett.walks) {
      const d = draws.get(w.key);
      if (!d || d.kind !== "agent") continue;
      const geo = geoOf.get(d.room);
      const prev = prevPose.get(w.key);
      const from = st.known?.get(w.key)?.standAt ?? spotPoint(geo, w.from, { seat: d.seat, couchSeat: prev?.couchSeat });
      const to = d.standAt ?? spotPoint(geo, w.to, d);
      if (from && to && (from.x !== to.x || from.y !== to.y)) walks.push({ key: w.key, room: d.room, from, to });
    }
  }
  // Arrivals (new in an online room) walk in from the door; leavers walk out to it.
  const arrivals = [];
  const departures = [];
  if (st.known && prefs.animations !== false) {
    for (const [k, d] of known) {
      if (st.known.has(k) || walks.some((w) => w.key === k)) continue;
      const geo = geoOf.get(d.room);
      arrivals.push({ key: k, room: d.room, from: geo.anchors.door, to: d.standAt });
    }
    for (const [k, d] of st.known) {
      if (known.has(k)) continue;
      const geo = geoOf.get(d.room);
      const room = rooms.find((r) => r.key === d.room);
      if (!geo || room?.state !== "online") continue;
      departures.push({ key: k, room: d.room, from: d.standAt, to: geo.anchors.door, draw: d });
    }
  }

  const onlineKeys = new Set(rooms.filter((r) => r.state === "online").map((r) => r.key));
  const animList = [...draws.values()].filter((d) => onlineKeys.has(d.room)).map((d) => ({ key: d.key, anim: d.anim }));
  const next = nextPoseAt(everyone, now, { celebrate: edgeState.celebrate, settle: sett.state, cron: cronMemo, rooms });

  const state = {
    edges: edgeState, settle: sett.state, seats: store, cron: cronMemo, since: sinceRes.memo,
    remembered: remember(st.remembered, rooms, byRoom), known,
  };
  return {
    state,
    scene: {
      now, layout, S, rooms: outRooms, hiddenRooms, draws, walks, arrivals, departures,
      animated: prefs.animations === false ? new Set() : animated(animList), next, seatsChanged,
    },
  };
}

/** Rough element count of one render of the scene (spec 7 budget: ≤ 450 without Room entities). */
export function elementEstimate(scene) {
  // Root and content, the header controls (gear, ⤢ or ×: box + icon each, up to 3) and the open gear menu (1 + 4 rows of 3).
  let n = 2 + 6 + 13;
  n += 3 * (scene.hiddenRooms?.length ?? 0);
  for (const r of scene.rooms) {
    n += 2 + (r.state !== "online" ? 1 : 0);
    for (const d of r.draws) {
      n += d.mode === "sit" ? 3 : d.mode === "dot" ? 1 : 3;
      if (d.bubble) n += 2;
      if (d.mug || d.spark) n += 1;
    }
    if (r.draws.some((d) => d.mode === "couch" || d.mode === "sleep")) n += 1;
  }
  return n;
}

// ---------------------------------------------------------------- demo

const AGE = { work: 90e3, idle: 50 * 60e3, coffee: 3 * 60e3 };

/**
 * Demo input for a variant, with the state seeds that make the fixture's edges and walks fire.
 *   "demo": the fixture (every pose); "idle": everyone asleep at their desk, nothing moves;
 *   "typing": 10 typing, 2 asleep; "busy": 20 typing and 4 live robots (24 animated);
 *   "walk": a1-a3 go for coffee and back (opts.phase "coffee" | "desk"), the rest asleep; "small": one room, 4 agents.
 * @returns {{ input: object, seed: { edges: object, settle: Map } }}
 */
export function demoInput(variant = "demo", now = Date.now(), opts = {}) {
  const d = demoData(now);
  const all = d.all.map((k) => {
    if (k.parent) return { ...k, state: "live" };
    if (k.address === "a11") return { ...k, labels: { ...k.labels, settled: "demo:1" } };
    return k;
  });
  let agentList = d.agentList;
  let allList = all;
  let cronTerms = d.cronTerms;
  let services = d.services;
  let rooms = d.rooms;
  let remembered = d.remembered;
  let seats = d.seats;
  let bg = d.bg;
  const seedPrev = new Map([...d.prev].map(([a, s]) => [`ag:${a}`, s]));
  const seedSettle = new Map();
  for (const w of d.walks) seedSettle.set(`ag:${w.address}`, { pose: { pose: w.from, place: w.from }, pending: null });

  const quiet = () => { cronTerms = { local: [], "build-box": [], "gpu-rig": [] }; services = null; bg = new Map(); seedPrev.clear(); seedSettle.clear(); };
  const noSubs = () => { allList = allList.filter((k) => !k.parent && !k.labels?.["office.kind"]); };
  const set = (a, status, age) => ({ ...a, status, since: now - age });
  if (variant === "idle") {
    quiet(); noSubs();
    agentList = agentList.map((a) => set(a, "idle", AGE.idle));
  } else if (variant === "typing") {
    quiet(); noSubs();
    agentList = agentList.map((a, i) => (i < 10 ? set(a, "working", AGE.work) : set(a, "idle", AGE.idle)));
  } else if (variant === "busy") {
    quiet(); noSubs();
    const extra = Array.from({ length: 8 }, (_, i) => ({ ...agentList[i], address: `a${13 + i}`, pane: `p${13 + i}`, tab: `t${13 + i}`, focused: false }));
    agentList = [...agentList, ...extra].map((a) => set(a, "working", AGE.work));
    allList = [...allList, ...extra.map((a) => ({ address: a.address, status: "working", program: a.program, cwd: "~/demo", labels: {}, parent: null }))];
    cronTerms = { local: [0, 1, 2, 3].map((i) => ({ key: `local:job-${i}`, label: `job-${i}`, live: true, exit: null })), "build-box": [], "gpu-rig": [] };
    seats = { ...seats, local: {} };
  } else if (variant === "walk") {
    quiet(); noSubs();
    const away = opts.phase === "coffee";
    agentList = agentList.map((a, i) => (i < 3 ? (away ? set(a, "idle", AGE.coffee) : set(a, "working", AGE.work)) : set(a, "idle", AGE.idle)));
  } else if (variant === "small") {
    quiet(); noSubs();
    agentList = agentList.slice(0, 4);
    rooms = rooms.slice(0, 1);
    remembered = {};
    seats = { local: Object.fromEntries(Object.entries(seats.local).slice(0, 4)) };
  }
  const listed = new Set(agentList.map((a) => a.address));
  allList = allList.map((k) => {
    const a = agentList.find((x) => x.address === k.address);
    return a ? { ...k, status: a.status } : k;
  }).filter((k) => k.parent || k.labels?.["office.kind"] || listed.has(k.address));
  return {
    input: {
      agentList, spaceList: d.spaceList, machineList: d.machineList, all: allList, bg, localName: d.localName,
      hcStates: d.hcStates, rooms, remembered, cronTerms, services: services ?? null,
    },
    seed: { edges: { seeded: true, prev: seedPrev, celebrate: new Map() }, settle: seedSettle, seats },
  };
}

/** A scene state seeded for a demo variant (no stored seats are read or written in demo mode). */
export function demoState(seed) {
  return { ...newSceneState(seed.seats), edges: seed.edges, settle: seed.settle, known: null };
}

export { spotOf };
