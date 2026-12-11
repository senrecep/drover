// Live-data helpers for main.js (spec 5.x, 8, 9): settings, `hc machine ls` states, the Background phase of fallback A,
// the service snapshot's signature and the text of tooltips and cards. Pure: no Herdr, no clock of its own, so
// node --test covers it. main.js owns the timers, the execs and storage.

import { eligible, childKinds, BG_HOLD, BG_PROBE_WAIT, BG_MAX } from "./background.js";
import { ownStatus, treeStatus, subAgents } from "./tree.js";

/** The services snapshot's interval (ms), while the view is shown. */
export const SERVICES_MS = 30000;
/** The `hc machine ls --json` interval (ms), while a room isn't online and the view is shown. */
export const HC_POLL_MS = 60000;
/** How long the shared Background key may be missing before fallback A runs (ms). */
export const BG_SHARED_GRACE = 10000;
/** drover-agent-tree's Background phases, when it publishes them (after MVP). */
export const BG_SHARED_KEY = "agents.bg";

// ---------------------------------------------------------------- settings

export const PREF_DEFAULTS = Object.freeze({ animations: true, compact: "auto", services: true, showOffline: true });
const COMPACT = ["auto", "on", "off"];

/** Stored settings with every field present and valid. @param {unknown} raw */
export function normPrefs(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    animations: r.animations !== false,
    compact: COMPACT.includes(r.compact) ? r.compact : "auto",
    services: r.services !== false,
    showOffline: r.showOffline !== false,
  };
}

/** Palette commands (`drover-office.<name>`) and the gear menu's rows. */
export const PREF_COMMANDS = Object.freeze(["toggle-animations", "cycle-compact", "toggle-services", "toggle-offline"]);

/** The settings after one command, or null for a command that isn't a setting. */
export function applyPrefCommand(prefs, cmd) {
  const p = normPrefs(prefs);
  if (cmd === "toggle-animations") return { ...p, animations: !p.animations };
  if (cmd === "cycle-compact") return { ...p, compact: COMPACT[(COMPACT.indexOf(p.compact) + 1) % COMPACT.length] };
  if (cmd === "toggle-services") return { ...p, services: !p.services };
  if (cmd === "toggle-offline") return { ...p, showOffline: !p.showOffline };
  return null;
}

/** The gear menu: one row per setting, with its command. */
export function prefRows(prefs) {
  const p = normPrefs(prefs);
  return [
    { cmd: "toggle-animations", label: "Animations", value: p.animations ? "on" : "off" },
    { cmd: "cycle-compact", label: "Compact", value: p.compact },
    { cmd: "toggle-services", label: "Services", value: p.services ? "on" : "off" },
    { cmd: "toggle-offline", label: "Offline rooms", value: p.showOffline ? "shown" : "one line" },
  ];
}

/**
 * The stored record a command leaves: the settings plus which command made them and when. A second copy of the
 * office (panel and popup both open) that gets the same command a moment later takes the stored settings instead
 * of flipping them back.
 */
export const DUP_MS = 1500;
export function prefsAfterCommand(stored, cmd, now) {
  const s = stored && typeof stored === "object" ? stored : {};
  if (s.last?.cmd === cmd && typeof s.last.at === "number" && now - s.last.at >= 0 && now - s.last.at < DUP_MS) {
    return { prefs: normPrefs(s), record: null };
  }
  const next = applyPrefCommand(s, cmd);
  if (!next) return null;
  return { prefs: next, record: { ...next, last: { cmd, at: now } } };
}

// ---------------------------------------------------------------- machines

const WHY = { unreachable: "unreachable", disconnected: "disconnected", connecting: "connecting", error: "error", stopped: "stopped" };

/** A short reason for a machine that isn't connected: its error text if it has one, else its state as words. */
export function whyOf(m) {
  const err = [m?.error, m?.last_error, m?.reason].find((x) => typeof x === "string" && x.trim());
  if (err) return oneLine(err, 60);
  const s = typeof m?.state === "string" ? m.state : "";
  return WHY[s] ?? (s ? s.replace(/[_-]+/g, " ") : null);
}

const oneLine = (s, max) => {
  const t = String(s).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * `hc machine ls --json` to name → { state, why, since_ms }. `since_ms` is when this view first saw the machine not
 * connected (hc doesn't say), kept from `prev` while it stays so. null for output that isn't the list.
 * @param {string} stdout @param {Map<string,any>|null} prev @param {number} now
 */
export function hcStatesFrom(stdout, prev, now) {
  let doc;
  try { doc = JSON.parse(stdout); } catch { return null; }
  const list = Array.isArray(doc) ? doc : Array.isArray(doc?.machines) ? doc.machines : null;
  if (!list) return null;
  const out = new Map();
  for (const m of list) {
    if (!m || typeof m.name !== "string") continue;
    const state = typeof m.state === "string" ? m.state : "unknown";
    if (state === "connected") { out.set(m.name, { state, why: null, since_ms: null }); continue; }
    const was = prev?.get?.(m.name);
    const since = was && was.state !== "connected" && was.since_ms != null ? was.since_ms : now;
    out.set(m.name, { state, why: whyOf(m), since_ms: since });
  }
  return out;
}

/** Stable text of the states, for the scene signature. */
export const hcSig = (states) => (states ? JSON.stringify([...states].map(([k, v]) => [k, v.state, v.why, v.since_ms])) : "");

const hhmm = (ms) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** The offline plate's tooltip: "unreachable since HH:MM (why)". */
export function unreachableText(room) {
  const since = room?.since != null ? ` since ${hhmm(room.since)}` : "";
  const why = room?.why ? ` (${room.why})` : "";
  return room?.state === "connecting" ? `connecting${since}${why}` : `unreachable${since}${why}`;
}

// ---------------------------------------------------------------- services

/** Stable fields of every room's snapshot (not the elapsed seconds), for the scene signature. */
export function svcSig(services) {
  if (!services) return "";
  const rooms = Object.keys(services).sort();
  return JSON.stringify(rooms.map((k) => {
    const s = services[k];
    return [k, ...[...(s?.running ?? []), ...(s?.scheduled ?? [])].map((v) => [v.id, v.running, v.pid ?? null, v.lastExit ?? null, v.next ?? null])];
  }));
}

const dur = (s) => {
  if (s == null || !Number.isFinite(s)) return null;
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
};

/**
 * What the small card of a finished cron terminal or a service says (spec 9): label, kind, pid and elapsed or
 * schedule and next run, last exit. Plain data, passed to the card overlay as props.
 */
export function cardFor(d, now) {
  const lines = [];
  if (d.kind === "service" && d.svc) {
    const s = d.svc;
    lines.push(["kind", s.kind]);
    if (s.running) {
      lines.push(["state", "running"]);
      if (s.pid != null) lines.push(["pid", String(s.pid)]);
      const up = dur(s.sinceS);
      if (up) lines.push(["elapsed", up]);
    } else {
      lines.push(["state", "scheduled"]);
      if (s.schedule) lines.push(["schedule", s.schedule]);
      if (s.next != null) lines.push(["next", `${hhmm(s.next)}${s.next > now ? ` (in ${dur(Math.round((s.next - now) / 1000))})` : ""}`]);
    }
    if (s.lastExit != null) lines.push(["last exit", String(s.lastExit)]);
  } else {
    lines.push(["kind", "hc run"]);
    lines.push(["state", d.live ? "running" : "finished"]);
    if (d.exit != null) lines.push(["last exit", String(d.exit)]);
  }
  return { title: String(d.name ?? d.label ?? "?"), room: d.room ?? null, lines };
}

// ---------------------------------------------------------------- Background (fallback A)

/** When each agent's turn last ended (working → idle/done), as drover-agent-tree tracks it. Returns a new map. */
export function trackEnded(memo, list, now) {
  const out = new Map(memo ?? []);
  for (const a of list ?? []) {
    const s = a.status === "done" ? "idle" : a.status;
    const was = out.get(a.address);
    if (was?.s === s) continue;
    out.set(a.address, { s, endedAt: was?.s === "working" && s === "idle" ? now : null });
  }
  const listed = new Set((list ?? []).map((a) => a.address));
  for (const k of [...out.keys()]) if (!listed.has(k)) out.delete(k);
  return out;
}

/**
 * Background phases (address → "held" | "bg") the way drover-agent-tree decides them: a newly finished Claude Code
 * turn is held on Working for BG_HOLD, then until its read answers (up to BG_PROBE_WAIT); still running something,
 * it's Background (idle for as long as that, done up to BG_MAX).
 * @param {{ list:any[], all:any[], ended:Map<string,{endedAt:number|null}>, probe:any, now:number, isAgent:Function }} p
 * @returns {{ phases: Map<string,string>, rows: any[], ask: any[], next: number|null }}
 */
export function bgPhases({ list, all, ended, probe, now, isAgent }) {
  const phases = new Map(), rows = [], ask = [];
  let next = null;
  const bound = (t) => { if (t > now && (next == null || t < next)) next = t; };
  const under = subAgents(list ?? [], all ?? []);
  const term = new Map((all ?? []).map((k) => [k.address, k]));
  for (const a of list ?? []) {
    const o = ownStatus(a.status, a.address, all ?? []);
    const tree = treeStatus(o, under(a.address));
    if (o === "working" || o === "blocked") probe?.forget?.(a.address);
    if (!eligible(a, o, tree)) continue;
    const r = { a, own: o, tree, key: String(term.get(a.address)?.turn ?? 0) };
    const yes = childKinds(all, a.address, isAgent).terminal || Boolean(probe?.shown?.(a.address, r.key));
    const pending = !yes && !probe?.answered?.(a.address, r.key) && !probe?.off?.();
    const e = ended?.get?.(a.address)?.endedAt;
    const age = e != null ? now - e : Infinity;
    if (age < BG_HOLD) { phases.set(a.address, "held"); bound(e + BG_HOLD); continue; }
    rows.push(r);
    if (pending && age < BG_HOLD + BG_PROBE_WAIT) {
      phases.set(a.address, "held");
      bound(e + BG_HOLD + BG_PROBE_WAIT);
      ask.push(r);
    } else if (yes && (o === "idle" || age < BG_MAX)) {
      phases.set(a.address, "bg");
      if (o !== "idle") bound(e + BG_MAX);
    }
  }
  return { phases, rows, ask, next };
}

/**
 * The shared key's phases, when drover-agent-tree publishes them: `{ address: "held"|"bg" }` or
 * `{ phases: {…} }`. null when absent or not that shape.
 */
export function sharedBg(value) {
  const obj = value && typeof value === "object" ? (value.phases && typeof value.phases === "object" ? value.phases : value) : null;
  if (!obj || Array.isArray(obj)) return null;
  const out = new Map();
  for (const [k, v] of Object.entries(obj)) if (v === "held" || v === "bg") out.set(k, v);
  return out;
}

export const bgSig = (phases) => (phases ? JSON.stringify([...phases].sort()) : "");
