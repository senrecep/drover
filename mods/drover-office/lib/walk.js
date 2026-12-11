// Walk planning for the office (spec 5 poses, 6 transitions): pure, imports nothing.
// Positions are art px (the layout's feet anchors). A walk is at most two straight legs along the aisles,
// one `.transition(left/top)` per leg (the caller fires leg 2 when leg 1's ms have passed, or with a
// TransitionPolicy delay if gate G4 shows it works). Rounding to device px is the layout's job.

/** Walking speed in art px per second: a 4 s leg is 160 art px, about one room width. */
export const WALK_SPEED = 32;
/** The shortest leg, so a step of a few px is still a visible move (ms). */
export const MIN_LEG_MS = 250;
/** Concurrent walking transitions (spec 7 budget). */
export const MAX_WALKERS = 3;

/** Frame indices in a cast sheet row (spec 4). */
export const FRAMES = { type: [0, 1], stand: 2, handup: 3, cheer: 4, slump: 5, walkR: [6, 7, 8, 9], walkL: [10, 11, 12, 13], walkF: [14, 15] };

/** Facing of a leg: "R" / "L" for horizontal, "F" (toward the viewer) for down, "B" (back) for up. */
export const dirOf = (dx, dy) => (dx !== 0 ? (dx > 0 ? "R" : "L") : dy < 0 ? "B" : "F");

/** Sheet frame while walking in `dir` at ticker count `tick`. Up uses the back-facing `type` frames. */
export function frameFor(dir, tick = 0) {
  const t = Math.abs(Math.trunc(tick));
  if (dir === "R") return FRAMES.walkR[t % 4];
  if (dir === "L") return FRAMES.walkL[t % 4];
  if (dir === "F") return FRAMES.walkF[t % 2];
  return FRAMES.type[t % 2];
}

const legMs = (dist, speed) => (dist <= 0 ? 0 : Math.max(MIN_LEG_MS, Math.round((dist / speed) * 1000)));

/**
 * Path from `from` to `to` (both `{x,y}` art px) as at most two axis-aligned legs.
 * opts.corner: "h" (default) walks along `from.y` first, then along `to.x`; "v" the other way round.
 * opts.speed: art px per second. opts.animations === false: a teleport (one leg, ms 0).
 * @returns {{ legs: {x:number,y:number,dx:number,dy:number,dist:number,ms:number,dir:string}[], ms:number, dist:number }}
 */
export function path(from, to, opts = {}) {
  const speed = opts.speed > 0 ? opts.speed : WALK_SPEED;
  const dx = to.x - from.x, dy = to.y - from.y;
  if (dx === 0 && dy === 0) return { legs: [], ms: 0, dist: 0 };
  if (opts.animations === false) {
    return { legs: [{ x: to.x, y: to.y, dx, dy, dist: Math.abs(dx) + Math.abs(dy), ms: 0, dir: dirOf(dx, dy) }], ms: 0, dist: Math.abs(dx) + Math.abs(dy) };
  }
  const corner = opts.corner === "v" ? { x: from.x, y: to.y } : { x: to.x, y: from.y };
  const legs = [];
  let at = from;
  for (const p of [corner, to]) {
    const ldx = p.x - at.x, ldy = p.y - at.y;
    const dist = Math.abs(ldx) + Math.abs(ldy);
    if (dist > 0) legs.push({ x: p.x, y: p.y, dx: ldx, dy: ldy, dist, ms: legMs(dist, speed), dir: dirOf(ldx, ldy) });
    at = p;
  }
  return { legs, ms: legs.reduce((n, l) => n + l.ms, 0), dist: legs.reduce((n, l) => n + l.dist, 0) };
}

/** Where a walker is `elapsed` ms after it started: `{ x, y, dir, leg, done }`. Linear inside a leg. */
export function posAt(from, p, elapsed) {
  let at = from, left = Math.max(0, elapsed);
  for (let i = 0; i < p.legs.length; i++) {
    const l = p.legs[i];
    if (left < l.ms) {
      const f = l.ms ? left / l.ms : 1;
      return { x: at.x + l.dx * f, y: at.y + l.dy * f, dir: l.dir, leg: i, done: false };
    }
    left -= l.ms;
    at = { x: l.x, y: l.y };
  }
  const last = p.legs[p.legs.length - 1];
  return { x: at.x, y: at.y, dir: last ? last.dir : "F", leg: Math.max(0, p.legs.length - 1), done: true };
}

/**
 * Admission under the concurrent-walker cap. `active` is the number of walks in flight; `wanted` the keys that
 * want to start, in priority order. Returns the keys to start now and those that teleport (they arrive
 * without a transition, so a burst never costs more than MAX_WALKERS moving elements).
 */
export function admit(active, wanted, max = MAX_WALKERS) {
  const room = Math.max(0, max - active);
  return { walk: wanted.slice(0, room), teleport: wanted.slice(room) };
}

/**
 * Drops element generations (one per arrival key) of characters that are neither drawn, walking nor leaving, so
 * keys that come and go over a long session (agents, sub-agents, cron runs) don't pile up. Each `live` argument is
 * anything with has(key) (a Map or Set). Returns how many went.
 */
export function pruneGens(gens, ...live) {
  let n = 0;
  for (const k of [...gens.keys()]) {
    if (live.some((m) => m?.has(k))) continue;
    gens.delete(k);
    n++;
  }
  return n;
}
