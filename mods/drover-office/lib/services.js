// Services snapshot for the rack (spec 5.x): one fixed sh script per machine, parsed here into the jobs that run
// outside Herdr (launchd agents, systemd timers and user services, crontab lines). Pure: it imports nothing, so
// the engine and node:test load it the same way. main.js runs `exec("sh", ["-c", SCRIPT], { on, timeout: 5000 })`
// and hands stdout to parseSnapshot. SCRIPT is a constant: nothing from the user or a machine is ever put in it.

export const SNAPSHOT_TIMEOUT = 5000;
/** The most rack slots one room draws; the rest become a "+N" badge. */
export const RACK_MAX = 8;

export const SCRIPT = `echo '@@os'; uname -s
if [ "$(uname -s)" = Darwin ]; then
  echo '@@launchctl'; launchctl list 2>/dev/null
  echo '@@agents';    ls "$HOME/Library/LaunchAgents" 2>/dev/null
else
  echo '@@timers-user';   systemctl --user list-timers --all -o json 2>/dev/null
  echo '@@timers-system'; systemctl list-timers --all -o json 2>/dev/null
  echo '@@units-user';    systemctl --user list-units --type=service --state=running -o json 2>/dev/null
fi
echo '@@crontab'; crontab -l 2>&1
echo '@@ps'; ps -eo pid,etime,args 2>/dev/null
echo '@@end'
`;

const SECTIONS = ["os", "launchctl", "agents", "timers-user", "timers-system", "units-user", "crontab", "ps"];

/** Splits stdout at the marker lines. Returns null when `@@end` is missing (truncated output). */
export function splitSections(stdout) {
  const out = {};
  let cur = null;
  let ended = false;
  for (const raw of String(stdout ?? "").split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line === "@@end") { ended = true; break; }
    if (line.startsWith("@@") && SECTIONS.includes(line.slice(2))) { cur = line.slice(2); out[cur] = []; continue; }
    if (cur) out[cur].push(line);
  }
  if (!ended) return null;
  for (const k of Object.keys(out)) out[k] = out[k].join("\n");
  return out;
}

/** `ps` etime `[[dd-]hh:]mm:ss` to seconds, or null. */
export function parseEtime(s) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(String(s ?? "").trim());
  if (!m) return null;
  return (Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

const base = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() || "";

/** `ps -eo pid,etime,args` rows: [{ pid, sinceS, argv }]. The header and unparsable rows are dropped. */
export function parsePs(text) {
  const rows = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.*\S)\s*$/.exec(line);
    if (!m) continue;
    const sinceS = parseEtime(m[2]);
    if (sinceS == null) continue;
    rows.push({ pid: Number(m[1]), sinceS, argv: m[3].split(/\s+/) });
  }
  return rows;
}

/** launchd: `launchctl list` rows kept only when a plist of the same name sits in ~/Library/LaunchAgents. */
export function parseLaunchd(launchctl, agents, ps) {
  const plists = new Set(
    String(agents ?? "").split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".plist")).map((l) => l.slice(0, -6)),
  );
  const etimeByPid = new Map(ps.map((r) => [r.pid, r.sinceS]));
  const out = [];
  for (const line of String(launchctl ?? "").split("\n")) {
    const m = /^(\S+)\s+(\S+)\s+(\S+)\s*$/.exec(line);
    if (!m) continue;
    const [, pidCol, statusCol, label] = m;
    if (pidCol === "PID" || label.startsWith("com.apple.") || !plists.has(label)) continue;
    const svc = { id: `launchd:${label}`, label, kind: "launchd", running: false };
    if (/^\d+$/.test(pidCol)) {
      svc.running = true;
      svc.pid = Number(pidCol);
      const s = etimeByPid.get(svc.pid);
      if (s != null) svc.sinceS = s;
    } else {
      const n = Number(statusCol);
      if (Number.isInteger(n)) svc.lastExit = n;
    }
    out.push(svc);
  }
  return out;
}

const DENY = [/^dbus/, /^pipewire/, /^wireplumber$/, /^xdg-/, /^gvfs/, /^at-spi/, /^gnome-/, /^kde/, /^plasma/, /^systemd-/];
/** True for desktop-plumbing user units that are never worth a robot. Name without `.service`. */
export const isDenied = (name) => DENY.some((re) => re.test(name));

const jsonList = (text) => {
  try {
    const v = JSON.parse(String(text ?? "").trim());
    return Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  } catch {
    return [];
  }
};
const noService = (u) => String(u ?? "").replace(/\.service$/, "");
const toMs = (us) => {
  const n = typeof us === "string" ? Number(us) : us;
  return Number.isFinite(n) && n > 0 ? Math.floor(n / 1000) : null;
};

/**
 * systemd: timers (user and system) with a next run are scheduled; running user units are kept when a timer
 * activates them or they are not on the deny-list. A unit that is running and has a timer is one entry, running,
 * and keeps the timer's id so its rack slot does not move when it starts.
 */
export function parseSystemd(timersUser, timersSystem, unitsUser) {
  const out = [];
  const timers = [];
  for (const [scope, text] of [["user", timersUser], ["system", timersSystem]]) {
    for (const t of jsonList(text)) {
      const unit = String(t.unit ?? "");
      if (!unit) continue;
      const activates = String(t.activates ?? "") || unit.replace(/\.timer$/, ".service");
      timers.push({ scope, unit, activates, next: toMs(t.next) });
    }
  }
  const activatedUser = new Map(timers.filter((t) => t.scope === "user").map((t) => [t.activates, t]));
  const running = new Set();
  for (const u of jsonList(unitsUser)) {
    const unit = String(u.unit ?? "");
    if (!unit.endsWith(".service") || u.active !== "active") continue;
    const timer = activatedUser.get(unit);
    if (!timer && isDenied(noService(unit))) continue;
    running.add(unit);
    out.push({
      id: `systemd:user:${timer ? timer.unit : unit}`,
      label: noService(unit),
      kind: "systemd",
      running: true,
      ...(timer && timer.next ? { next: timer.next } : {}),
    });
  }
  for (const t of timers) {
    if (!t.next) continue;
    if (t.scope === "user" && running.has(t.activates)) continue;
    out.push({ id: `systemd:${t.scope}:${t.unit}`, label: noService(t.activates), kind: "systemd", running: false, next: t.next });
  }
  return out;
}

// 53-bit string hash (cyrb53) as 14 hex chars; engines have no node:crypto.
function hash53(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

const MACRO = /^@(reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)$/;
const FIELD = /^[0-9A-Za-z*][0-9A-Za-z*,/\-]*$/;
const ENV = /^[A-Za-z_][A-Za-z0-9_]*=/;
const INTERPRETERS = /^(sh|bash|zsh|dash|ksh|fish|node|ruby|perl|php|python[0-9.]*)$/;

/** Label of a cron command: basename of its first real token (after env assignments and an interpreter). */
export function cronLabel(command) {
  const toks = String(command).trim().split(/\s+/).map((t) => t.replace(/^['"]|['"]$/g, ""));
  let i = 0;
  while (i < toks.length && ENV.test(toks[i])) i++;
  let label = base(toks[i]);
  if (INTERPRETERS.test(label)) {
    let j = i + 1;
    while (j < toks.length && toks[j].startsWith("-")) j++;
    if (toks[j]) label = base(toks[j]);
  }
  return label;
}

const SHELLS = /^(sh|bash|zsh|dash|ksh|fish)$/;
const SHELL_OP = /^(?:\||\|\||&&?|;|[0-9]*[<>].*)$/;
const CRON_ARGV_MAX = 4;

/**
 * The argv a cron command starts, as far as it can be matched against `ps`: past env assignments, quotes
 * stripped, up to the first redirection or shell operator, at most CRON_ARGV_MAX words.
 */
export function cronArgv(command) {
  const toks = String(command).trim().split(/\s+/).map((t) => t.replace(/^['"]|['"]$/g, ""));
  let i = 0;
  while (i < toks.length && ENV.test(toks[i])) i++;
  const out = [];
  for (; i < toks.length && out.length < CRON_ARGV_MAX; i++) {
    if (!toks[i] || SHELL_OP.test(toks[i])) break;
    out.push(toks[i]);
  }
  return out;
}

/**
 * Whether a `ps` argv is that cron command running: its words in order, either as the process's own argv, after
 * the `sh -c` cron runs it through, or after the interpreter a script's shebang put in front. A word without a
 * slash (found on PATH, or relative) matches by basename; a path must match whole. A bare basename shared with an
 * unrelated process is not enough.
 */
export function cronRuns(want, argv) {
  if (!want.length || !argv?.length) return false;
  const eq = (c, r) => r != null && (c === r || (!c.includes("/") && base(r) === c));
  const from = (o) => want.every((c, j) => eq(c, argv[o + j]));
  if (from(0)) return true;
  if (SHELLS.test(base(argv[0])) && argv[1] === "-c" && from(2)) return true;
  if (INTERPRETERS.test(base(argv[0])) && !INTERPRETERS.test(base(want[0]))) {
    let o = 1;
    while (o < argv.length && argv[o].startsWith("-")) o++;
    if (from(o)) return true;
  }
  return false;
}

/**
 * crontab lines. Anything that is not a schedule plus a command (`no crontab for x`, `crontab: not found`,
 * comments, `NAME=value`, blanks) is dropped, so a machine without crontab gives an empty list.
 */
export function parseCrontab(text, ps) {
  const out = [];
  const seen = new Map();
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || ENV.test(line)) continue;
    const parts = line.split(/\s+/);
    let schedule, command;
    if (parts[0].startsWith("@")) {
      if (!MACRO.test(parts[0]) || parts.length < 2) continue;
      schedule = parts[0];
      command = parts.slice(1).join(" ");
    } else {
      if (parts.length < 6 || !/^[0-9*]/.test(parts[0]) || !parts.slice(0, 5).every((f) => FIELD.test(f))) continue;
      schedule = parts.slice(0, 5).join(" ");
      command = parts.slice(5).join(" ");
    }
    const label = cronLabel(command);
    if (!label) continue;
    const h = hash53(line);
    const n = (seen.get(h) ?? 0) + 1;
    seen.set(h, n);
    const svc = { id: `cron:${h}${n > 1 ? `#${n}` : ""}`, label, kind: "cron", running: false, schedule };
    const want = cronArgv(command);
    const hit = ps.find((r) => cronRuns(want, r.argv));
    if (hit) {
      svc.running = true;
      svc.pid = hit.pid;
      svc.sinceS = hit.sinceS;
    }
    out.push(svc);
  }
  return out;
}

/**
 * stdout of SCRIPT to `{ os, at, running: Svc[], scheduled: Svc[] }`, or null for a truncated sweep (no `@@end`).
 * Svc = { id, label, kind: "launchd"|"systemd"|"cron", running, pid?, sinceS?, next?, lastExit?, schedule? }.
 * Each group is sorted by label. Never throws on odd input.
 */
export function parseSnapshot(stdout, now = Date.now()) {
  const sec = splitSections(stdout);
  if (!sec) return null;
  const os = (sec.os ?? "").trim().split("\n")[0] || "";
  const ps = parsePs(sec.ps);
  const all = [
    ...(os === "Darwin" ? parseLaunchd(sec.launchctl, sec.agents, ps) : []),
    ...(os === "Darwin" ? [] : parseSystemd(sec["timers-user"], sec["timers-system"], sec["units-user"])),
    ...parseCrontab(sec.crontab, ps),
  ];
  const byLabel = (a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return {
    os,
    at: now,
    running: all.filter((s) => s.running).sort(byLabel),
    scheduled: all.filter((s) => !s.running).sort(byLabel),
  };
}

/** LED colour of a service: running green, a scheduled one whose last exit failed red, else off. */
export const ledFor = (svc) => (svc.running ? "green" : svc.lastExit != null && svc.lastExit !== 0 ? "red" : "off");

/**
 * Rack slots of one room. cronTerms: labelled `office.kind=cron` terminals as
 * `{ key, label, live: bool, exit?: number|null }` (the caller already dropped finished ones older than 60 s).
 * Order: live cron terminals, finished cron terminals, running services, scheduled services (red LED first);
 * by label inside a group. At most RACK_MAX slots, the rest counted in `more`.
 * Slot = { key: "rack:...", label, source: "cron-term"|"service", running, led, term?, svc? }.
 */
export function rackSlots(cronTerms, snap) {
  const byLabel = (a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const termSlot = (t) => {
    const label = String(t.label ?? "");
    const led = t.live ? "green" : t.exit != null && t.exit !== 0 ? "red" : "green";
    return { key: `rack:term:${t.key}`, label, source: "cron-term", running: Boolean(t.live), led, term: t };
  };
  const svcSlot = (s) => ({ key: `rack:${s.id}`, label: s.label, source: "service", running: s.running, led: ledFor(s), svc: s });
  const terms = (cronTerms ?? []).map(termSlot);
  const running = (snap?.running ?? []).map(svcSlot).sort(byLabel);
  const scheduled = (snap?.scheduled ?? []).map(svcSlot).sort((a, b) => (a.led === "red") !== (b.led === "red") ? (a.led === "red" ? -1 : 1) : byLabel(a, b));
  const all = [
    ...terms.filter((s) => s.running).sort(byLabel),
    ...terms.filter((s) => !s.running).sort(byLabel),
    ...running,
    ...scheduled,
  ];
  return { slots: all.slice(0, RACK_MAX), more: Math.max(0, all.length - RACK_MAX) };
}
