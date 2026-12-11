// What every copy of the office must agree on (settings, seats) lives in Herdr's shared state, which is global and
// persisted. localStorage is scoped per (mod, props): the popup, the panel window and each card get a store of their
// own, so a value kept there reaches only the copy that wrote it. Older builds kept both there; the first read takes
// the copy's own localStorage value once, when the shared one is still empty. Pure: the host calls are passed in.

import { normPrefs, prefsAfterCommand, applyPrefCommand } from "./live.js";
import { loadSeats, SEATS_KEY } from "./seats.js";

export const PREFS_KEY = "drover-office.prefs";
export { SEATS_KEY };
/** Seats are written when they change, and at least this often while the office is shown, so `seen` stays fresh. */
export const SEATS_REFRESH_MS = 3600e3;

/**
 * @typedef {{ shared: (k: string) => unknown, setShared: (k: string, v: unknown) => unknown,
 *             legacy?: (k: string) => string|null|undefined }} Host
 */

const parse = (text) => { try { return JSON.parse(text ?? "null"); } catch { return null; } };

/** The stored settings record (settings plus `last`, the command that made them), or null. */
export function readPrefsRecord(host) {
  const v = host.shared(PREFS_KEY);
  if (v && typeof v === "object") return v;
  const old = host.legacy ? parse(host.legacy(PREFS_KEY)) : null;
  return old && typeof old === "object" ? old : null;
}

/** The settings every copy shows now. */
export const readPrefs = (host) => normPrefs(readPrefsRecord(host));

/**
 * One settings command. From the palette every open copy gets it, so the shared record's `last` makes the second
 * copy take the stored settings instead of flipping them back. From the gear menu only this copy gets it.
 * Returns the settings to show, or null for a command that isn't a setting.
 */
export function commandPrefs(host, prefs, cmd, now, { palette = false, write = true } = {}) {
  let res;
  if (palette) res = prefsAfterCommand(readPrefsRecord(host), cmd, now);
  else {
    const next = applyPrefCommand(prefs, cmd);
    res = next && { prefs: next, record: { ...next, last: null } };
  }
  if (!res) return null;
  if (res.record && write) host.setShared(PREFS_KEY, res.record);
  return res.prefs;
}

/** The stored seat map (loadSeats shape). */
export function readSeats(host) {
  const v = host.shared(SEATS_KEY);
  if (v && typeof v === "object" && !Array.isArray(v)) return loadSeats(JSON.stringify(v));
  return loadSeats(host.legacy ? host.legacy(SEATS_KEY) ?? "{}" : "{}");
}

export function writeSeats(host, seats) {
  host.setShared(SEATS_KEY, seats);
}

/** Whether the seats are due for a write: they changed, or the last write is older than SEATS_REFRESH_MS. */
export const seatsDue = (changed, lastAt, now) => Boolean(changed) || lastAt == null || now - lastAt >= SEATS_REFRESH_MS;
