// Pure rules for terminal links (link.js): which file a click means, and which open viewer can show it.
import { resolve } from "./lib/paths.js";
import { validSlot } from "./reload.js";
import { denyReason } from "./lib/guard.js";

export const LINK_PANES_KEY = "drover-viewer.link-panes"; // {tab: {slot, pane}}, the viewer each tab opened from a link

// Types another app shows better than this viewer. With a line number the click still means the source.
const ELSEWHERE = /\.(html?|pdf|docx?|xlsx?|pptx?|pages|numbers|key|zip|t?gz|bz2|xz|7z|rar|dmg|pkg|iso|app|exe|msi|deb|rpm|apk|ipa|aab|mp[34]|m4[av]|mov|mkv|webm|avi|wav|ogg|flac|ttf|otf|woff2?|wasm|so|dylib|dll|class|jar|pyc)$/i;

// The path without its ":line", ":line:col", ":5-12" or "#L5-L12" suffix.
const bare = (raw) => raw.replace(/#L\d+(C\d+)?(-L?\d+(C\d+)?)?$/, "").replace(/(:\d+(-\d+)?){1,2}:?$/, "");

// A file: link's path, or null when it doesn't decode.
function uriPath(raw) {
  const m = /^file:(?:\/\/[^/]*)?(\/.*)$/i.exec(raw);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch (e) { return null; }
}

// {path, on, line} for a click, or null when this viewer should leave it alone.
export function linkTarget(click) {
  const { link, source } = click ?? {};
  if (link?.kind !== "file") return null;
  const on = source?.machine || null;
  const line = Number.isInteger(link.line) && link.line >= 1 ? link.line : null;
  let path = link.path;
  if (!path && on) {
    // Herdr can't check a remote path, so it is worked out here from the terminal's folder.
    const raw = String(link.raw ?? "");
    path = /^file:/i.test(raw) ? uriPath(raw) : line ? bare(raw) : raw;
    if (path && !path.startsWith("/")) path = path.startsWith("~") || !source.cwd?.startsWith("/") ? null : `${source.cwd}/${path}`;
    if (path) path = resolve(path);
  }
  if (!path || path.includes("\0") || denyReason(path)) return null;
  if (!line && ELSEWHERE.test(path)) return null;
  return { path, on, line };
}

// The slot of the viewer this tab's links already opened, while it is still a free preview; else null.
export function reusable(links, slots, panes, tab) {
  const own = tab ? links?.[tab] : null;
  if (!own || !validSlot(own.slot)) return null;
  const pane = panes.find((p) => p.pane === own.pane);
  if (pane?.mod !== "drover-viewer" || pane.tab !== tab) return null;
  const e = slots?.[own.slot];
  return e?.preview === true && !e.dirty ? own : null;
}

// `links` with this tab's viewer set, without the tabs whose viewer is gone.
export function withLink(links, panes, tab, own) {
  const live = new Set(panes.map((p) => p.pane));
  return Object.fromEntries([...Object.entries(links ?? {}).filter(([, v]) => live.has(v?.pane)), [tab, own]]);
}
