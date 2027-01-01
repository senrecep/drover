// The Inbox in the folded sidebar: one icon cell per card, its status as a corner dot, the rest in the tooltip.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { namer } from "./name.js";
import { programIcon } from "./program.js";
import { sidebarParts } from "./sidebar.js";

const RAIL_BELOW = 160, CELL = 32;
const WORD = { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" };

// Only the copy in the sidebar folds with it.
export const narrow = (props, root) => Boolean(props?.tabbed) && (sidebarParts(root).rail?.size?.px ?? Infinity) < RAIL_BELOW;

export function inboxRail(view, t, { pinned, out, work, state, viewing }, go) {
  const label = namer();
  // `work` whole: nothing here can unfold the Working shelf.
  const cells = [...new Set([...pinned, ...out, ...work])].map((a) => {
    const st = state(a);
    const says = [label(a) || a.program?.name || a.address, WORD[st] ?? "Unknown", a.space_name].filter(Boolean).join(" · ");
    return h_flex().w_full().flex_none().justify_center().child(h_flex().id(`inbox-cell-${a.address}`).relative().w(CELL).h(26).flex_none()
      .items_center().justify_center().rounded(6).cursor_pointer().role("button").tooltip(says).accessibility_label(says)
      .when(viewing(a), (el) => el.bg(t.selected)).when(!viewing(a), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => go(a))
      .child(programIcon(a.program, 16, t.foreground) ?? svg("mods/workspace-chrome/terminal.svg").size(16).flex_none().text_color(t.muted))
      .when(st in WORD && st !== "idle", (el) => el.child(div().absolute().right(3).bottom(2).size(7).rounded_full()
        .border_1().border_color(t.chrome).bg(t[st] ?? t.dim))));
  });
  // What was just settled or snoozed, for the 5s it can be undone.
  const n = view.notice, undo = n && `Undo: ${n.action} ${n.count} agent${n.count === 1 ? "" : "s"}`;
  if (n?.live) cells.unshift(h_flex().w_full().flex_none().justify_center().child(h_flex().id("inbox-rail-undo").w(CELL).h(26).flex_none()
    .items_center().justify_center().rounded(6).cursor_pointer().role("button").tooltip(undo).accessibility_label(undo)
    .hover((s) => s.bg(t.hover)).on_click((_e, cx) => view.undo(cx))
    .child(svg("mods/drover-inbox/icons/undo.svg").size(14).flex_none().text_color(t.foreground))));
  return v_flex().id("drover-inbox-root").size_full().min_h(0).pt(4).pb(8).gap(1).bg(t.chrome).overflow_y_scroll().children(cells);
}
