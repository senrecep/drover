# drover-office

A pixel-art office for herdr-app. Each machine is a room, and each agent sits at a desk in it. The
desks follow what the agents are doing: typing, waiting on you, done, on the couch, asleep. Background
work sits on a rack in the corner. It reads the same agent tree as the other drover panels and changes
nothing; clicks only focus or show.

## What it does

- **Rooms:** one per machine: this Mac, then every remote machine Herdr knows. A room that is offline
  or still connecting is drawn dark, with its last-known agents dim and asleep. Hover its header for
  "unreachable since HH:MM (why)" (from `hc machine ls --json`, polled every 60 s, only while a room is
  not online and the office is on screen).
- **Desks:** an agent keeps its seat while it lives. Sub-agents sit on stools beside their agent.
  Poses follow the agent state and how long it has been in it: typing or watching, "!" when it needs
  you, a check when it is done, coffee, the couch, then zzz.
- **Rack:**
  - Labelled cron terminals (`hc run --label …`) appear as robots.
  - Services from a snapshot of launchd agents (macOS) and systemd timers, user services and
    crontab lines (Linux).
  - The snapshot is one `sh` exec per machine (this one, and each remote whose layout is ready),
    every 30 s, 5 s timeout, only while the office is shown. A failed or slow sweep keeps the last
    snapshot.
- **Background work:** an agent whose turn ended while a shell, monitor, task or workflow it started
  is still running stays at its desk. The office reads `shared("agents.bg")` when a panel publishes
  it. Without it for 10 s, it probes the agent screens itself every 5 s, only while the office is
  shown and the window is active.

## Clicks

| Where | Left click | Right click |
|---|---|---|
| Agent or sub-agent | Focus it (un-zooms first). A mod card agent focuses its pane. The popup closes. | Sub-agent: give its terminal a pane (`terminal.keep`) |
| Live cron robot | Peek at its terminal (`terminal.peek`). The popup closes. | Give it a pane (`terminal.keep`) |
| Finished cron or a service | A small card: label, kind, pid and elapsed, or schedule and next run, last exit. No start or stop. | |
| Offline room header | Tooltip with since when and why | |
| Header gear | Settings menu | |
| Header ⤢ (panel and window only) | Open the big popup (`mod.open`) | |
| Header × (window only) | Close the window | |

Every control stops the press, so a click in the window does not drag it.

## Settings

The gear in the first room's header, or the palette. Stored in `localStorage` under
`drover-office.prefs` and shared by every open copy.

| Setting | Default | Palette command |
|---|---|---|
| Animations: the ticker (typing, hops, the blinking "!", robots) and walks | on | `drover-office.toggle-animations` |
| Compact: the one-row strip (auto, on, off) | auto | `drover-office.cycle-compact` |
| Services on the rack (off: the 30 s sweep never runs) | on | `drover-office.toggle-services` |
| Offline rooms (off: one line each under the rooms) | on | `drover-office.toggle-offline` |

Other palette commands:

- `drover-office.open-window` opens the office at panel width in a window of its own, and closes it
  again. A window closed by a layout switch is forgotten only on the next call, so that call may do
  nothing.
- `drover-office.demo` swaps live data for fixture rooms (no exec, no `hc`).

## Requirements

- herdr-app with this mod in `mods/drover-office`.
- The services snapshot uses `launchctl` on macOS and `systemctl --user` and `crontab -l` on Linux.
  Missing commands leave their part of the rack empty.

## Limits

- While anything moves, the window redraws 4 times a second, and that costs CPU: see CPU below.
- Herdr zoom other than 1 blurs the pixel art.
- The popup does not grow again when the window gets taller at the same width.

## CPU

How it stays cheap:

- **Nothing on screen moves, nothing redraws.** There is no `.frames` or `.loop` anywhere (a test
  checks this). The "connecting" plate is static text. The blinking "!" rides the ticker.
- **One 250 ms ticker**, only while the office is shown, animations are on, and something animates
  or walks.
- **Each animated sprite is its own child entity** (typist, stool typist, hop or cheer, robot, walker,
  "!"). On a tick, `lib/tick.js` `lookAt()` gives each sprite's look as a number. Only sprites whose
  look changes get `set_props`. The office itself is not rebuilt. A tick where no look changes draws
  nothing: blocked hops and the "!" blink move on 2 ticks of 4, all in step.

Measured on the Herdr process: cputime delta over 24 s, median of 3 to 5 runs, load under 8, overlay
open at both ends. "Before" is the build before this work, loaded as a temporary copy of the mod and
run interleaved with "after". The machine is shared with other agents, and the Herdr window behind the
overlay shows their busy terminals. A static open overlay already costs about 3%.

| Scenario | Before | After | Budget |
|---|---|---|---|
| Hidden (overlay closed) | 1.58% (one sample) | not re-measured | ≤ 3% |
| Live (3 rooms; running services animate as robots, so the ticker runs) | 7.96% | 8.29% | ≤ 4% as idle, ≤ 8% as ticker: missed either way, unchanged |
| Demo idle | 5.00% | **2.79%** | ≤ 4%: met |
| Demo typing | 10.58% | **7.62%** | ≤ 7%: missed by about 0.6 points |
| Demo busy (24 animated) | 10.42%\* | 8.33%\* | ≤ 8%: missed by about 0.3 points\* |
| Demo walk (3 walkers) | 22.54% | 22.62% | ≤ 25%: met |

\* Load was 7.5 to 30 during every busy sample, so all of them break the "load under 8" rule.
They are indicative only. The after typing samples were 7.42, 7.62 and 8.38. The 7.42 came minutes
before the screen locked, so treat it as suspect.

Where the rest goes. These are 16 s probe runs; compare them only within the same run, because the
price of one repaint depends on what the Herdr window shows behind the overlay:

- A 4 Hz repaint of an empty overlay, with no JS, costs 5 to 6 points over a static open overlay
  (8.94% against 3.06%, and 8.75% against 3.12%).
- Typing after costs about 3 points over that empty 4 Hz repaint (10.81% against 7.78%). Typing
  before cost about 5.8 points over it (13.56%).
- Of those 3 points, the room layer accounts for about 2.7 (19.56% without it, 22.32% with it).
  The number of sprites accounts for almost nothing: one sprite `set_props` per tick costs 11.50%,
  ten cost 11.75%. JS-driven and native repaints of an empty tree cost the same (17.25% against
  17.00%).

So what is left on the mod side is mostly painting the room layer (about 75 elements per room) on
every repaint. The next step is to trim it: bezel and screen as one element, and desk backs and
fronts per row instead of per desk.
