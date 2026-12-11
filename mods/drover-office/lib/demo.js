// Fixture data for the palette command "Office: demo" (id drover-office.demo, also props().demo): three rooms
// (one online, one offline, one connecting) with agents in every pose, two sub-agents, labelled cron terminals
// and a services snapshot that overflows the rack. No exec, no hc: everything is built from `now`.
// Pure, imports nothing. `demoData(now)` returns the inputs of model.collect() in the shapes herdr.d.ts uses
// (machines(), spaces(), agents(), terminals()) plus the per-room extras the office keeps itself
// (seat store, remembered characters of rooms that are not online, rack inputs, walk hints).
// Every agent carries `expect`, the pose the spec's poseFor/status table gives it at `now`.

export const POSES = [
  "typing", "watching", "blocked", "blocked-long", "celebrate", "done-wait",
  "coffee", "couch", "zzz", "asleep", "walking",
];

const MIN = 60000;
const PROGRAMS = {
  claude: { key: "claude", name: "Claude Code", icon: null, tint: false, tile: null, color: "#d97757", shell: false, agent: true },
  codex: { key: "codex", name: "Codex", icon: null, tint: false, tile: null, color: "#2f3640", shell: false, agent: true },
  pi: { key: "pi", name: "pi", icon: null, tint: false, tile: null, color: "#7a5cff", shell: false, agent: true },
  opencode: { key: "opencode", name: "opencode", icon: null, tint: false, tile: null, color: "#e0b000", shell: false, agent: true },
  gemini: { key: "gemini", name: "Gemini", icon: null, tint: false, tile: null, color: "#7f8c8d", shell: false, agent: true },
  shell: { key: "shell", name: "zsh", icon: null, tint: false, tile: null, color: null, shell: true, agent: false },
};
const APP = { claude: "claude-code", codex: "codex", pi: "pi", opencode: "opencode", gemini: "gemini" };

// [id, program, status, age (ms since the last change), title, expect, extras]
const LOCAL_AGENTS = [
  ["a1", "claude", "working", 90000, "api: add pagination", "typing"],
  ["a2", "claude", "done", 1500, "web: fix hydration", "typing", { bg: "held" }],
  ["a3", "claude", "done", 4 * MIN, "infra: watch deploy", "watching", { bg: "bg" }],
  ["a4", "codex", "blocked", 20000, "db: migration needs approval", "blocked"],
  ["a5", "pi", "blocked", 95000, "docs: waiting for a choice", "blocked-long"],
  ["a6", "opencode", "done", 3000, "cli: release notes", "celebrate", { prev: "working" }],
  ["a7", "claude", "done", 70000, "mobile: lint pass", "done-wait"],
  ["a8", "codex", "idle", 3 * MIN, "lib: refactor parser", "coffee"],
  ["a9", "pi", "idle", 15 * MIN, "site: copy review", "couch"],
  ["a10", "claude", "idle", 50 * MIN, "tools: nothing to do", "zzz"],
  ["a11", "gemini", "idle", 5 * MIN, "notes: put away", "asleep", { settled: true }],
  ["a12", "claude", "working", 2000, "api: back from coffee", "walking", { walk: { from: "coffee", to: "desk" } }],
];
const LOCAL_SUBS = [
  ["a1s1", "a1", "claude", "working", 40000, "sub: run tests"],
  ["a1s2", "a1", "claude", "done", 120000, "sub: grep usages"],
];
const REMEMBERED = {
  "build-box": [
    ["build-box/b1", "claude", "working", "typing"],
    ["build-box/b2", "codex", "blocked", "blocked"],
    ["build-box/b3", "pi", "idle", "zzz"],
  ],
  "gpu-rig": [
    ["gpu-rig/g1", "opencode", "working", "typing"],
    ["gpu-rig/g2", "claude", "idle", "zzz"],
  ],
};

const svc = (kind, label, o = {}) => ({ id: `${kind}:${label}`, label, kind, running: false, ...o });

export function demoData(now = Date.now()) {
  const localName = "This Mac";
  const machineList = [
    { name: null, layout: "ready" },
    { name: "build-box", layout: "unavailable" },
    { name: "gpu-rig", layout: "loading" },
  ];
  const hcStates = new Map([
    ["build-box", { state: "unreachable", why: "connection timed out", since_ms: now - 35 * MIN }],
    ["gpu-rig", { state: "connecting", why: null, since_ms: now - 4000 }],
  ]);
  const rooms = [
    { key: "local", name: localName, machine: null, state: "online", why: null, since: null },
    { key: "build-box", name: "build-box", machine: "build-box", state: "offline", why: "connection timed out", since: now - 35 * MIN },
    { key: "gpu-rig", name: "gpu-rig", machine: "gpu-rig", state: "connecting", why: null, since: now - 4000 },
  ];

  const spaceList = [
    { id: "s1", index: 1, name: "demo-api", named: true, folder: "~/demo/api", machine: null, branch: "main", active: true, status: "working", tabs: [] },
    { id: "s2", index: 2, name: "demo-web", named: true, folder: "~/demo/web", machine: null, branch: "main", active: false, status: "idle", tabs: [] },
  ];

  const agentList = [];
  const all = [];
  const bg = new Map();
  const prev = new Map();
  const settled = new Set();
  const walks = [];
  const expect = new Map();
  const seats = { local: {}, "build-box": {}, "gpu-rig": {} };
  let seq = 100;

  LOCAL_AGENTS.forEach(([addr, prog, status, age, title, pose, x = {}], i) => {
    const since = now - age;
    agentList.push({
      address: addr, pane: `p${i + 1}`, space: i % 2 ? "s2" : "s1", space_name: i % 2 ? "demo-web" : "demo-api",
      tab: `t${i + 1}`, tab_index: 1, tab_name: "1", status, since, app: APP[prog], program: PROGRAMS[prog],
      title, pane_name: null, seq: seq--, pinned: false, focused: i === 0,
    });
    all.push({ address: addr, status, program: PROGRAMS[prog], cwd: "~/demo", labels: {}, parent: null });
    expect.set(addr, pose);
    if (x.bg) bg.set(addr, x.bg);
    if (x.prev) prev.set(addr, x.prev);
    if (x.settled) settled.add(addr);
    if (x.walk) walks.push({ address: addr, ...x.walk });
    seats.local[`ag:${addr}`] = { seat: i, seen: now };
  });
  for (const [addr, parent, prog, status, age, title] of LOCAL_SUBS) {
    all.push({ address: addr, status, program: PROGRAMS[prog], cwd: "~/demo", labels: {}, parent, title, since: now - age });
  }

  // Labelled `hc run --label office.kind=cron` terminals: one live, one finished ok, one failed (both kept 60 s).
  const cronTerm = (name, state, extra) => ({
    address: `c-${name}`, status: null, program: PROGRAMS.shell, cwd: "~/demo", parent: null,
    labels: { "office.kind": "cron", "office.name": name }, state, ...extra,
  });
  all.push(
    cronTerm("nightly-backup", "running"),
    cronTerm("db-vacuum", "exited", { exit_code: 0, finished_at: now - 20000 }),
    cronTerm("sync-photos", "exited", { exit_code: 2, finished_at: now - 30000, reason: "failed" }),
  );
  const cronTerms = {
    local: [
      { key: "local:nightly-backup", label: "nightly-backup", live: true, exit: null },
      { key: "local:db-vacuum", label: "db-vacuum", live: false, exit: 0 },
      { key: "local:sync-photos", label: "sync-photos", live: false, exit: 2 },
    ],
    "build-box": [],
    "gpu-rig": [],
  };

  // Services snapshots (parseSnapshot shape). Local: 2 running + 6 scheduled (one red) + 3 cron terminals = 11 slots,
  // so the rack shows 8 and a "+3" badge.
  const services = {
    local: {
      os: "Darwin", at: now,
      running: [
        svc("launchd", "local.sunshine", { running: true, pid: 803, sinceS: 3 * 86400 }),
        svc("cron", "report.sh", { id: "cron:demo-report", running: true, pid: 4412, sinceS: 95, schedule: "*/15 * * * *" }),
      ],
      scheduled: [
        svc("launchd", "com.github.facebook.watchman", { lastExit: 78 }),
        svc("launchd", "com.example.tidy", { lastExit: 0 }),
        svc("launchd", "com.example.cleanup", { lastExit: 0 }),
        svc("launchd", "com.example.gateway", { lastExit: 0 }),
        svc("cron", "rotate-logs", { id: "cron:demo-rotate", schedule: "@daily" }),
        svc("cron", "prune-cache", { id: "cron:demo-prune", schedule: "0 4 * * 0" }),
      ],
    },
    "build-box": {
      os: "Linux", at: now - 40 * MIN,
      running: [svc("systemd", "hc-serve-8f74f5a1", { id: "systemd:user:hc-serve-8f74f5a1.service", running: true })],
      scheduled: [svc("systemd", "logrotate", { id: "systemd:system:logrotate.timer", next: now + 3 * 3600000 })],
    },
    "gpu-rig": { os: "Linux", at: now - 10 * MIN, running: [], scheduled: [] },
  };

  const remembered = {};
  for (const [room, list] of Object.entries(REMEMBERED)) {
    remembered[room] = list.map(([addr, prog, status, pose], i) => {
      seats[room][`ag:${addr}`] = { seat: i, seen: now - 35 * MIN };
      return {
        key: `ag:${addr}`, kind: "agent", room, address: addr, pane: null, parent: null, app: APP[prog] ?? null,
        programKey: prog, name: PROGRAMS[prog].name, status, since: now - 40 * MIN, expect: pose,
      };
    });
  }

  return {
    now, localName, machineList, hcStates, rooms, spaceList, agentList, all, bg, prev, settled, walks, expect,
    seats, cronTerms, services, remembered,
    snap: { cron: new Map(), services: new Map(Object.entries(services)) },
  };
}
