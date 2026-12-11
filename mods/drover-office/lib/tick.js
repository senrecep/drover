// What the 4 fps ticker changes (spec 6, 7). Every animated sprite is a small spec; lookAt() turns a spec and a
// tick into a number that changes exactly when the sprite is drawn differently, so the ticker repaints only the
// sprites whose look changed, and nothing at all on a tick where no look changes. Pure: imports only pure libs.

import { frameAt } from "./cast.js";
import { frameFor } from "./walk.js";

/** Ticks per cycle: the ticker counts 0..3. */
export const TICKS = 4;

/** Blocked characters hop up 1 art px on one tick in four, all in step, so a room of them repaints twice a cycle. */
export const hopDy = (fi) => ((fi & 3) === 0 ? -1 : 0);

/** The "!" bubble blinks off on the hop tick, so blinking adds no tick of its own. */
export const bangText = (fi) => ((fi & 3) === 0 ? " " : "!");

/**
 * The look of sprite spec `p` at tick `fi` (0..3), as a number.
 * Kinds: "sit" and "stool" (typing frames), "stand" (a hop or a cheer, with an optional spark), "robot",
 * "walk" (by leg direction) and "bang" (the "!" text). `p.phase` (0 or 1) offsets typists and walkers.
 */
export function lookAt(p, fi) {
  const t = fi + (p.phase ?? 0);
  switch (p.kind) {
    case "sit":
    case "stool":
      return frameAt(p.anim, t, 0);
    case "stand":
      if (p.anim === "hop") return hopDy(fi) ? 1 : 0;
      return frameAt(p.anim, t, 0) * 2 + (p.spark && (t & 1) === 0 ? 1 : 0);
    case "robot":
      return t & 1;
    case "walk":
      return frameFor(p.dir, t);
    case "bang":
      return hopDy(fi) ? 0 : 1;
    default:
      return 0;
  }
}

/** The specs whose look differs between tick `from` and tick `to`. */
export function changed(specs, from, to) {
  const out = [];
  for (const p of specs) if (lookAt(p, from) !== lookAt(p, to)) out.push(p);
  return out;
}
