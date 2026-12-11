// Seats (spec 5, data model 4): every character keeps its place while others come and go. Three namespaces share
// one flat map per room, stored in localStorage "drover-office.seats" as { [roomKey]: { [key]: entry } }:
//   desk  agents:          key "ag:<address>"            entry { seat: n, seen }            → id "desk:<n>"
//   sub   sub-agents:      key "ag:<address>", parent    entry { seat: i, seen, parent }    → id "sub:<parentSeat>:<i>"
//   rack  cron + services: key "rack:<...>" (rackSlots)  entry { seat: n, seen }            → id "rack:<n>"
// A newcomer takes the lowest free seat; seats never compact. A character that left keeps its seat as a ghost for
// `grace` ms (it walks to the door), and its record for 7 days so it sits in the same place when it comes back,
// unless someone took the seat meanwhile. A room that is not online is frozen: nothing moves, nothing is pruned.
// Pure: assignSeats returns a new store and never touches the one passed in. Imports nothing.

export const SEATS_KEY = "drover-office.seats";
export const GRACE_MS = 1500;
export const PRUNE_MS = 7 * 864e5;
export const SUB_MAX = 2;
export const RACK_MAX = 8;

const isRackKey = (k) => k.startsWith("rack:") || k.startsWith("cron:") || k.startsWith("svc:");
const nsOfChar = (c) => (isRackKey(c.key) || c.kind === "cron" || c.kind === "service" ? "rack" : c.kind === "sub" ? "sub" : "desk");
const nsOfEntry = (k, e) => (isRackKey(k) ? "rack" : e.parent != null ? "sub" : "desk");

function copyRoom(map) {
  const out = {};
  for (const [k, v] of Object.entries(map ?? {})) out[k] = { ...v };
  return out;
}

/**
 * One namespace's allocation. `present` keys in caller order (seat order for newcomers).
 * Claims: present keys with a record, most recently seen first; a clash or a seat past `limit` makes it a newcomer.
 * Then ghosts (absent, seen within grace) hold their seats; then newcomers take the lowest free seat below `limit`.
 */
function allocate(map, keys, present, now, grace, limit) {
  const taken = new Set();
  const placed = new Map();
  const newcomers = [];
  const withRec = present.filter((k) => map[k]).sort((a, b) => (map[b].seen - map[a].seen) || (a < b ? -1 : a > b ? 1 : 0));
  for (const k of withRec) {
    const s = map[k].seat;
    if (Number.isInteger(s) && s >= 0 && s < limit && !taken.has(s)) { taken.add(s); placed.set(k, s); } else newcomers.push(k);
  }
  const presentSet = new Set(present);
  const ghosts = [];
  for (const k of keys) {
    if (presentSet.has(k)) continue;
    const e = map[k];
    if (now - e.seen < grace && !taken.has(e.seat)) { taken.add(e.seat); ghosts.push(k); }
  }
  for (const k of present) if (!map[k]) newcomers.push(k);
  newcomers.sort((a, b) => present.indexOf(a) - present.indexOf(b));
  const overflow = [];
  for (const k of newcomers) {
    let s = 0;
    while (taken.has(s)) s++;
    if (s >= limit) { overflow.push(k); continue; }
    taken.add(s);
    placed.set(k, s);
  }
  return { placed, ghosts, overflow };
}

/** Seat signature for write-back: keys, seats and parents only (not `seen`, which changes every render). */
export function seatSig(store) {
  const rooms = Object.keys(store ?? {}).sort();
  return JSON.stringify(rooms.map((r) => [r, Object.keys(store[r]).sort().map((k) => [k, store[r][k].seat, store[r][k].parent ?? null])]));
}

/** Desk seat id, sub stool id, rack slot id. */
export const deskId = (n) => `desk:${n}`;
export const subId = (parentSeat, i) => `sub:${parentSeat}:${i}`;
export const rackId = (n) => `rack:${n}`;

/**
 * Seats for one room.
 * @param {{ key: string, state: "online"|"connecting"|"offline" }} room
 * @param {{ key: string, kind: string, parent?: string|null }[]} chars present characters, in seat-preference order.
 *   Agents → desks, sub-agents (with `parent` = the parent's key) → stools, cron/service (key "rack:...") → rack.
 * @param {object} store the whole seat store (not modified)
 * @param {number} now
 * @param {{ grace?: number, subMax?: number, rackMax?: number }} [opts]
 * @returns {{ store: object, changed: boolean, seats: Map<string, {ns:string, seat:number, id:string, parent?:string}>,
 *            ghosts: {key:string, ns:string, seat:number, id:string, parent?:string}[],
 *            more: { rack: number, sub: Map<string, number>, desk: number }, maxSeat: number }}
 */
export function assignSeats(room, chars, store, now, opts = {}) {
  const grace = opts.grace ?? GRACE_MS;
  const subMax = opts.subMax ?? SUB_MAX;
  const rackMax = opts.rackMax ?? RACK_MAX;
  const before = store?.[room.key] ?? {};
  const map = copyRoom(before);
  const seats = new Map();
  const ghosts = [];
  const more = { rack: 0, sub: new Map(), desk: 0 };
  const outStore = { ...(store ?? {}), [room.key]: map };

  const describe = (k, e, ns) => {
    if (ns === "desk") return { ns, seat: e.seat, id: deskId(e.seat) };
    if (ns === "rack") return { ns, seat: e.seat, id: rackId(e.seat) };
    const ps = map[e.parent]?.seat;
    return { ns, seat: e.seat, parent: e.parent, id: ps == null ? null : subId(ps, e.seat) };
  };

  if (room.state !== "online") {
    // Frozen: every remembered character keeps its seat; no seen update, no prune, no ghosts.
    for (const [k, e] of Object.entries(map)) seats.set(k, describe(k, e, nsOfEntry(k, e)));
    return { store: outStore, changed: false, seats, ghosts, more, maxSeat: maxDeskSeat(map) };
  }

  const byNs = { desk: [], sub: [], rack: [] };
  const seenKeys = new Set();
  for (const c of chars) {
    if (seenKeys.has(c.key)) continue;
    seenKeys.add(c.key);
    byNs[nsOfChar(c)].push(c);
  }
  // A key that changed namespace (or a sub that changed parent) starts over.
  for (const c of chars) {
    const e = map[c.key];
    if (!e) continue;
    const ns = nsOfChar(c);
    if (nsOfEntry(c.key, e) !== ns || (ns === "sub" && e.parent !== (c.parent ?? null))) delete map[c.key];
  }

  const keysOf = (ns, pred = () => true) => Object.keys(map).filter((k) => nsOfEntry(k, map[k]) === ns && pred(map[k]));
  const commit = (ns, res, extra = {}) => {
    for (const [k, s] of res.placed) map[k] = { seat: s, seen: now, ...extra };
    for (const k of res.ghosts) ghosts.push({ key: k, ...describe(k, map[k], ns) });
  };

  // desks
  const deskRes = allocate(map, keysOf("desk"), byNs.desk.map((c) => c.key), now, grace, Infinity);
  commit("desk", deskRes);
  // rack
  const rackRes = allocate(map, keysOf("rack"), byNs.rack.map((c) => c.key), now, grace, rackMax);
  commit("rack", rackRes);
  more.rack = rackRes.overflow.length;
  // stools, per parent
  const parents = [];
  const subsOf = new Map();
  for (const c of byNs.sub) {
    const p = c.parent ?? null;
    if (!subsOf.has(p)) { subsOf.set(p, []); parents.push(p); }
    subsOf.get(p).push(c.key);
  }
  for (const k of keysOf("sub")) if (!subsOf.has(map[k].parent)) { subsOf.set(map[k].parent, []); parents.push(map[k].parent); }
  for (const p of parents) {
    const res = allocate(map, keysOf("sub", (e) => e.parent === p), subsOf.get(p), now, grace, subMax);
    commit("sub", res, { parent: p });
    if (res.overflow.length) more.sub.set(p, res.overflow.length);
  }

  // Seats of present characters (after every namespace is placed, so sub ids see their parent's desk).
  for (const c of chars) {
    const e = map[c.key];
    if (e && e.seen === now) seats.set(c.key, describe(c.key, e, nsOfEntry(c.key, e)));
  }
  // Ghost sub ids may need the parent's seat placed later in the pass.
  for (const g of ghosts) if (g.ns === "sub") Object.assign(g, describe(g.key, map[g.key], "sub"));

  // Prune records absent for 7 days.
  const present = new Set(chars.map((c) => c.key));
  for (const [k, e] of Object.entries(map)) if (!present.has(k) && now - e.seen > PRUNE_MS) delete map[k];

  return {
    store: outStore,
    changed: seatSig({ x: before }) !== seatSig({ x: map }),
    seats, ghosts, more, maxSeat: maxDeskSeat(map),
  };
}

/** Highest desk seat in a room map (ghosts and remembered included), -1 when none. Rows come from this + 1. */
export function maxDeskSeat(roomMap) {
  let m = -1;
  for (const [k, e] of Object.entries(roomMap ?? {})) if (nsOfEntry(k, e) === "desk" && Number.isInteger(e.seat)) m = Math.max(m, e.seat);
  return m;
}

/** Parses the stored seat map; anything unreadable is an empty store. */
export function loadSeats(text) {
  try {
    const v = JSON.parse(text ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out = {};
    for (const [r, m] of Object.entries(v)) {
      if (!m || typeof m !== "object") continue;
      out[r] = {};
      for (const [k, e] of Object.entries(m)) {
        if (e && Number.isInteger(e.seat) && e.seat >= 0 && Number.isFinite(e.seen)) {
          out[r][k] = e.parent != null ? { seat: e.seat, seen: e.seen, parent: String(e.parent) } : { seat: e.seat, seen: e.seen };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Drops whole rooms that are not shown now (`keep`: the current room keys) and whose newest record is older than
 * PRUNE_MS: a machine that was removed. A room that is shown keeps its records (assignSeats prunes inside it).
 * Returns the same store when nothing goes.
 */
export function pruneRooms(store, keep, now) {
  let out = store;
  for (const [r, m] of Object.entries(store ?? {})) {
    if (keep.has(r)) continue;
    const newest = Math.max(-Infinity, ...Object.values(m ?? {}).map((e) => e.seen ?? -Infinity));
    if (now - newest > PRUNE_MS) {
      if (out === store) out = { ...store };
      delete out[r];
    }
  }
  return out;
}
