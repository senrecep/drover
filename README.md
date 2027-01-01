# drover

**Run several coding agents in [Herdr](https://herdr.dev) and see which one needs you.**

drover is a layout for Herdr, the terminal app built for running coding agents. It puts your spaces and agents in a sidebar, a run button in the tab bar, a header on every pane, and files, review, git, ports and pull requests in one side panel.

[Install](#install) · [What you get](#what-you-get) · [Single mods](#take-only-the-parts-you-want) · [Keys](#keys) · [Requirements](#requirements)

![drover with the spaces sidebar on the left, a terminal in the middle and the Git panel on the right](dev/docs-src/preview.png)

## Install

Paste this line into an agent running inside Herdr:

<pre><!-- install -->
Read ~/.config/herdr-app/AGENTS.md, then add this layout: herdr.dev/layouts/senrecep/drover
<!-- /install --></pre>

The agent reads Herdr's own instructions and copies the files into `~/.config/herdr-app`, merging any keys. Your current layout stays as it was.

Happy with your own layout? Add the Git dialog or the port list to it and leave the rest. [Every mod below](#take-only-the-parts-you-want) has its own install line.

## What you get

- **Answer agents from one place.** When an agent stops to ask something, its Inbox card shows the question, with buttons for the simple answers. Inbox sits in the sidebar next to Spaces and Agents, and in the side panel. The Dock icon counts the agents that wait for you.
- **See what is still running.** An agent that finished its turn but still has background work running shows under Background in the sidebar.
- **Review like a pull request.** Click a line of the diff in Review to leave a comment, then send all your comments to the agent together.
- **Jump from output to code.** Cmd-click a path in a terminal and the file opens beside it, at its line.
- **Keep your tools in one window.** Switch the side panel between files, review, git, ports, pull requests and a few more panels, and pin the ones you use to the tab bar.

<table>
<tr>
<td width="50%" valign="top"><img src="dev/docs-src/shots/sidebar.png" alt="Spaces sidebar"><br>The spaces sidebar</td>
<td width="50%" valign="top"><img src="dev/docs-src/shots/files.png" alt="Files panel"><br>Files, with a filter box and git marks next to each file<br><br><img src="dev/docs-src/shots/sidebar-rail.png" alt="Folded sidebar rail"><br>The same sidebar folded down to a rail of icons</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="dev/docs-src/shots/panels.png" alt="Panels list"><br>The Panels list behind the buttons at the right of the tab bar, where you pick and pin side panels</td>
<td width="50%" valign="top"><img src="dev/docs-src/shots/terminal-menu.png" alt="Terminal menu"><br>The terminal menu, with new space, keybinds and the themes</td>
</tr>
</table>

## You stay in control

The mods run on your machine, and on the machines you connected to Herdr. They call programs you already have, such as git, gh, lsof and sqlite3, and pass their arguments as lists. A shell only runs a fixed script or a command you saved yourself.

Anything that deletes, merges, pushes, stops a process or sends one message to several agents waits for a second click. The exception is an agent's own permission prompt: one click on Yes in Inbox allows the command shown on the card, once.

## Take only the parts you want

The mods behind drover also install one at a time. Open a row for its install line and the tools it calls on macOS and Linux.

### Code and git

<details>
<summary><b>drover-git</b>: a Git dialog for branches, merges, pushes and pull requests</summary>

Brings drover-viewer, drover-open and drover-files along. Calls git, and gh or glab to list pull requests; without them a button opens the forge page. [What it does and runs](standalone/drover-git/RECIPE.md)

<pre><!-- install:standalone/drover-git -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-git
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-review</b>: a narrow panel of changed files with viewed marks and the files your agent touched</summary>

Calls git, python3 and stat. The turns section reads Claude Code transcripts. [What it does and runs](standalone/drover-review/RECIPE.md)

<pre><!-- install:standalone/drover-review -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-review
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-pulls</b>: the open pull requests of your open spaces, with CI and review state</summary>

Calls git and gh, logged in. [What it does and runs](standalone/drover-pulls/RECIPE.md)

<pre><!-- install:standalone/drover-pulls -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-pulls
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-worktrees</b>: the git worktrees behind your spaces, with New, Remove and saved run commands</summary>

Calls git. gh adds pull request tags. [What it does and runs](standalone/drover-worktrees/RECIPE.md)

<pre><!-- install:standalone/drover-worktrees -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-worktrees
<!-- /install --></pre>

</details>

### Agents

<details>
<summary><b>drover-overview</b>: every agent on every machine by state, plus CPU, memory, GPU and ports per machine</summary>

Calls sysctl, vm_stat, ps and lsof on macOS; /proc and ss (or lsof) on Linux, and nvidia-smi for a GPU. [What it does and runs](standalone/drover-overview/RECIPE.md)

<pre><!-- install:standalone/drover-overview -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-overview
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-composer</b>: one message sent to a terminal or to several agents at once</summary>

Calls nothing beyond Herdr. [What it does and runs](standalone/drover-composer/RECIPE.md)

<pre><!-- install:standalone/drover-composer -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-composer
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-dispatch</b>: pick a GitHub issue and get a worktree, a space and two panes for it</summary>

Calls git and gh, logged in. [What it does and runs](standalone/drover-dispatch/RECIPE.md)

<pre><!-- install:standalone/drover-dispatch -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-dispatch
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-agents</b>: the setup and token usage of the coding-agent CLIs on this computer</summary>

Calls python3 and git. [What it does and runs](standalone/drover-agents/RECIPE.md)

<pre><!-- install:standalone/drover-agents -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-agents
<!-- /install --></pre>

</details>

### Files, data and devices

<details>
<summary><b>drover-viewer</b>: a file viewer and editor pane with an "Open with" chooser and a file tree</summary>

The open file reloads when it changes on disk, and a single click in the tree reuses one preview pane. Calls nothing beyond Herdr on macOS. `file` and ripgrep are used when present. [What it does and runs](standalone/drover-viewer/RECIPE.md)

<pre><!-- install:standalone/drover-viewer -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-viewer
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-data</b>: a SQLite browser and a TODO.md board for the focused folder</summary>

Calls git, sqlite3, find and realpath. [What it does and runs](standalone/drover-data/RECIPE.md)

<pre><!-- install:standalone/drover-data -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-data
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-ports</b>: every listening TCP port with its process, its Herdr space, and Open and Stop buttons</summary>

Calls lsof and ps. [What it does and runs](standalone/drover-ports/RECIPE.md)

<pre><!-- install:standalone/drover-ports -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-ports
<!-- /install --></pre>

</details>

<details>
<summary><b>drover-sim</b>: a Simulator panel that shows an iOS Simulator or an Android emulator and passes your taps and typing through to it</summary>

Brings drover-sim-screen along. Calls `xcrun simctl` for iOS, which needs macOS with Xcode, and `xcrun swiftc` to build the live view helper on first use. For Android it calls `adb`. [What it does and runs](standalone/drover-sim/RECIPE.md)

<pre><!-- install:standalone/drover-sim -->
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/senrecep/drover--standalone--drover-sim
<!-- /install --></pre>

</details>

## Keys

Most drover shortcuts are `cmd` chords on macOS. Linux and Windows get a Ctrl chord next to each of those, because Herdr reads `cmd` as the Super or Windows key there.

| macOS | Linux and Windows | Example there |
|---|---|---|
| `cmd-X` | `ctrl-shift-X` | Go to is `ctrl-shift-k` |
| `cmd-shift-X` | `ctrl-alt-shift-X` | Git is `ctrl-alt-shift-g` |
| `cmd-alt-X` | `ctrl-alt-shift` and a letter | Open with `ctrl-alt-shift-w`, Open in `ctrl-alt-shift-i`, History `ctrl-alt-shift-y`, Simulator `ctrl-alt-shift-s` |
| `cmd-w` | `ctrl-shift-w` | Close tab, which asks twice when an agent in the tab is busy |

If a chord clashes with something you use, change it in `keys.json`.

<details>
<summary>How the extra chords work</summary>

`cmd-alt-X` moves to a `ctrl-alt-shift` chord because on Windows Ctrl+Alt is AltGr and types characters on many keyboard layouts.

In `keys.json` the extra chords are written with `secondary`, for example `secondary-alt-shift-v`, and `secondary` is Cmd on macOS. So macOS gets them too: Cmd+Alt+Shift chords that do the same as the Cmd ones, and `ctrl-shift-k`, which opens Go to instead of reaching the terminal.

Keys inside a single panel, such as save in the viewer, also use `secondary`. The panel keys that were `cmd-alt` stay so on macOS and are `ctrl-alt-shift` elsewhere.

</details>

## Requirements

You need Herdr. On macOS and Linux the whole layout calls git, python3, lsof and ps, plus gh for pull requests and Dispatch, sqlite3 for the Data panel, and xcrun or adb for the Simulator panel. zoxide and ripgrep are used when present.

| System | State |
|---|---|
| macOS | drover is built and used here |
| Linux, Windows | Tests cover the code paths with stand-in tools, but nobody has run them on those systems yet, and they have the limits listed below |

Inbox, the Dock count and the status dots need agents that tell Herdr their status. Claude Code does this on its own, unless `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` is set to `1` in its settings or your shell. That setting turns the status off together with the terminal title. Remove it and start the agent again.

On macOS the tab row leaves room for the window buttons. On Linux and Windows it draws its own minimize, maximize and close buttons.

<details>
<summary><b>Linux</b>: extra tools and limits</summary>

- Opening files and links needs `xdg-open` from xdg-utils.
- Move to Trash uses `gio trash` or `trash-put` from trash-cli, and with neither the menu item says what to install.
- drover-ports falls back to ss and ps when lsof is missing.
- iOS simulators need macOS, so the Simulator panel shows Android only, at about one frame a second.

</details>

<details>
<summary><b>Windows</b>: setup and what does not work yet</summary>

On Windows, install Git for Windows and put its `usr\bin` folder on PATH next to git, gh and Herdr's `hc`. Many mods use the `sh`, `env`, `stat`, `find`, `wc`, `tail`, `sed` and `cp` from there.

Files and links open with `explorer.exe`. A path with a comma is not opened or shown in Explorer, because Explorer reads the comma as a separator, and a file that Windows would run as a program, such as a script or installer, is not opened; you can copy the path instead.

Move to Trash sends the item to the Recycle Bin through PowerShell. Windows would delete an item for good when it can't keep it, so the menu says it can't move the item to the Recycle Bin and leaves it alone in those cases:

- on a network share or a removable drive
- when that drive's Recycle Bin is set to delete files at once
- when the item is at least as big as the Recycle Bin
- when the Recycle Bin settings can't be read

Where a tool is missing, the panel says what it needs.

Some parts do not work on Windows yet, and the panel says so:

- drover-viewer: opens no file without the Git for Windows tools above. Trailing dots and spaces in a name are dropped before the credential check, as Windows does. A path with a file stream (`name:stream`) or a short 8.3 name (`PROGRA~1`) is not opened. There is no realpath, so before each open PowerShell checks every folder on the path, and a path that goes through a symbolic link or junction, or one the check couldn't finish on, is not opened. Only a full drive path such as `C:\work\notes.txt` opens.
- drover-git: fetch, pull and push run git through `env`.
- drover-files: the quick filter needs `sh` and `find`. Network folders (`\\server\share`) are not shown. Opening a file runs the same name and link checks as drover-viewer.
- drover-open: no editor rows. Paths on this computer are drive paths such as `C:\work\a.txt`, and a relative path needs a pane folder that is a drive path. Network and device paths are not read.
- drover-projects: folders on this computer are not listed. Other machines are.
- drover-arrange: reading the split layout needs `sh` and `hc`.
- drover-data: the SQLite and TODO views need find and realpath.
- drover-dispatch: setting up a worktree is refused.
- drover-worktrees: creating and removing a worktree on this computer is refused. Spaces on another machine work.
- drover-history: the "This space" filter. All spaces works. The indexer runs with `py -3` or `python`.
- drover-ports and drover-overview: listening ports come from netstat and tasklist, with no folder, CPU or memory. Stop asks the process to close and does not force it, so many console programs stay running.
- drover-agents and drover-review: both read transcripts with Python. drover-agents tries `py -3` and then `python3`. Files whose type Windows would run as a program, network paths and paths with a comma are not opened from it, and neither is a path that goes through a symbolic link or junction; it offers Copy path instead.
- drover-sim: Android only, as on Linux.
- The sidebar shows project icons as a plain folder and favicons as letters.

</details>

## License

MIT, see [LICENSE](LICENSE). A few mods started as copies of mods that ship with Herdr, which is Apache-2.0. Those folders keep the Apache text in LICENSE-APACHE and say in NOTICE which parts came from where. The icon sets keep their own LICENSE and NOTICE files.

## How this repo is built

The folders here are generated. The mods live in a Herdr config folder, and `node dev/scripts/export.mjs` copies them out:

```sh
node dev/scripts/export.mjs                # reads ~/.config/herdr-app
node dev/scripts/export.mjs --src <dir>    # reads another config folder
```

The script never writes to the config folder. It writes the layout (`layouts/drover.json`, `keys.json`, `mods/`, `themes/`) and one folder per single item under `standalone/`, and leaves out local mods that are not part of drover. It copies the text in `dev/docs-src/` into place, where `README.src.md` becomes `README.md` and `RECIPE.src.md` becomes `RECIPE.md`, and fills in the install lines. Last, it removes files it no longer writes and runs `dev/scripts/leak-gate.mjs`, which fails the export when a private name or path slipped in.

So don't edit a generated folder by hand. Change the mod in Herdr, try it there, and export again. The two themes in `themes/` are not copied by the installer; put one in your own themes folder if you want it.
