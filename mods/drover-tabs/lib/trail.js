// The tabs the person was on, across spaces, for Back and Forward. Pure.
export const TRAIL_MAX = 50;
// How long a Back or Forward may take to land; what shows on the way isn't a visit.
const LANDING = 1000;

export const emptyTrail = () => ({ list: [], at: -1, going: null });

/** The trail after `place` ({space, tab}) came on screen: a new place drops what was ahead. */
export function visit(trail, place, now) {
  if (!place?.tab) return trail;
  const { list, at, going } = trail;
  if (list[at]?.tab === place.tab) return going ? { list, at, going: null } : trail;
  if (going && now - going < LANDING) return trail;
  const next = [...list.slice(0, at + 1), place].slice(-TRAIL_MAX);
  return { list: next, at: next.length - 1, going: null };
}

/** One step back (by -1) or forward (by 1), past closed tabs: `{trail, place}`, or null at the end. */
export function step(trail, by, spaces, now) {
  const spaceOf = (tab) => spaces.find((s) => s.tabs.some((t) => t.id === tab))?.id;
  const here = trail.list[trail.at]?.tab;
  for (let i = trail.at + by; i >= 0 && i < trail.list.length; i += by) {
    const { tab } = trail.list[i], space = spaceOf(tab);
    if (space && tab !== here) return { trail: { list: trail.list, at: i, going: now }, place: { space, tab } };
  }
  return null;
}
