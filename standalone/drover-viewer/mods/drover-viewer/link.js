// Cmd-click on a path in a terminal: opens it in a viewer beside that terminal, at its line.
import { exec, panes, run, shared, setShared, window } from "herdr";
import { LINK_PANES_KEY, linkTarget, reusable, withLink } from "./link-target.js";
import { OPEN_KEY, SLOTS_KEY } from "./reload.js";

// A link handler has no timer, and there is no `sleep` program on Windows.
const pause = () => exec("sleep", ["0.1"]);

async function until(tries, find) {
  for (let i = 0; i < tries; i++) {
    await pause();
    const found = find();
    if (found) return found;
  }
  return null;
}

export async function handleLink(click) {
  const t = linkTarget(click);
  if (!t) return "pass";
  const windows = window()?.platform === "windows";
  // A folder or a missing file is left to the next handler. Local Windows has no `test`; Herdr checked the path there.
  if (t.on || !windows) {
    const r = await exec("test", ["-f", t.path], { on: t.on, timeout: 10000 }).catch(() => null);
    if (r?.code !== 0) return "pass";
  }
  const { pane, tab } = click.source;

  const own = windows ? null : reusable(shared(LINK_PANES_KEY), shared(SLOTS_KEY), panes(), tab);
  if (own) {
    const now = Date.now(), seq = Math.max(now, (Number(shared(OPEN_KEY)?.seq) || 0) + 1);
    setShared(OPEN_KEY, { slot: own.slot, path: t.path, on: t.on, line: t.line, seq, at: now, pin: false });
    const answer = await until(12, () => {
      const e = shared(SLOTS_KEY)?.[own.slot];
      return e?.seq >= seq ? e.result ?? "refused" : null;
    });
    if (answer === "ok") return "handled";
  }

  const slot = "link" + Date.now().toString(36);
  const before = new Set(panes().map((p) => p.pane));
  const props = { path: t.path, line: t.line, on: t.on, slot, preview: true };
  run("pane.split", { direction: "right", mod: "drover-viewer", props, ...(pane ? { pane } : {}) });
  // shortcut: on Windows every link opens a viewer of its own, until handlers get a timer.
  if (windows || !tab) return "handled";
  const made = await until(10, () => panes().find((p) => !before.has(p.pane) && p.mod === "drover-viewer" && p.tab === tab));
  if (made) setShared(LINK_PANES_KEY, withLink(shared(LINK_PANES_KEY), panes(), tab, { slot, pane: made.pane }));
  return "handled";
}
