// One office room's static layer (spec 6): floor, wall, name plate, desks with their monitors, the lounge and the
// server rack. Everything that does not move. Characters, bubbles and the offline veil are drawn over it by main.js.
// The layer is a child entity so a status change that only recolours a monitor rebuilds this room and nothing else;
// main.js passes new props only when their JSON changes. roomLayer() is the same tree, for the first render before
// the entity exists (entities can only be created outside render).

import { View, div } from "gpui-kit";
import { artImage, fill } from "./sprite.js";
import { HEADER, WALL, TILE, deskXY } from "./layout.js";

/** Lounge props: file, size and offset inside their lounge cell (art px; manifest "lounge"). */
const PROPS = [
  { file: "door.png", w: 16, h: 31, cell: "door", x: 0, y: 3 },
  { file: "clock.png", w: 19, h: 6, cell: "couch", x: 6, y: 8 },
  { file: "coffee.png", w: 16, h: 24, cell: "coffee", x: 0, y: 10 },
  { file: "cooler.png", w: 9, h: 17, cell: "cooler", x: 3, y: 17 },
  { file: "plant.png", w: 14, h: 19, cell: "plant", x: 1, y: 15 },
  { file: "couch-back.png", w: 33, h: 16, cell: "couch", x: 0, y: 19 },
  { file: "couch-front.png", w: 33, h: 16, cell: "couch", x: 0, y: 19 },
];
export const COUCH_FRONT = PROPS[PROPS.length - 1];
const FLOOR = { w: 336, h: 288 };
const WALL_W = 336;
const DESK = 40;
const SCREEN = { x: 18, y: 14, w: 5, h: 5 };
const BEZEL = { x: 17, y: 14, w: 7, h: 6 };
const RACK = { w: 16, h: 32, y: 2 };
const PLATE = { bg: "#1a1c2c", fg: "#f4f4f4", dim: "#94b0c2", line: "#333c57" };
const STATE_DOT = { online: "#38b764", connecting: "#ffcd75", offline: "#566c86" };
/** The connecting plate is static: a `.frames` here would repaint the whole window twice a second (spec 7). */
export const CONNECTING_TEXT = "connecting…";

/** Header text size (logical px) for a draw scale: 12 art px of plate. */
export const plateText = (S) => Math.max(9, Math.min(14, 4 * S + 2));

/** The desk slot of a seat in a room (art px), matching layout.js deskXY. */
const deskAt = (p, seat) => deskXY(p.cols, seat);

function nameplate(p) {
  const S = p.S;
  const size = plateText(S);
  const h = HEADER * S;
  const label = div().flex_none().text_size(size).line_height(`${h}px`).text_color(PLATE.fg).whitespace_nowrap()
    .child(String(p.name ?? ""));
  let state = null;
  if (p.state === "connecting") state = div().id(`plate-conn-${p.key}`).flex_none().text_size(size - 1).line_height(`${h}px`).text_color(STATE_DOT.connecting).child(CONNECTING_TEXT);
  else if (p.state === "offline") state = div().flex_none().text_size(size - 1).line_height(`${h}px`).text_color(PLATE.dim).whitespace_nowrap().child(p.why ? `offline · ${p.why}` : "offline");
  const more = [];
  if (p.deskMore > 0) more.push(`+${p.deskMore}`);
  if (p.rackMore > 0) more.push(`rack +${p.rackMore}`);
  return div().absolute().left(0).top(0).w(p.wArt * S).h(h).bg(PLATE.bg).border_b_1().border_color(PLATE.line)
    .flex().flex_row().items_center().gap(Math.max(4, 2 * S)).px(3 * S).overflow_hidden()
    .child(div().flex_none().w(2 * S).h(2 * S).rounded_full().bg(STATE_DOT[p.state] ?? STATE_DOT.offline))
    .child(label)
    .when(state != null, (el) => el.child(state))
    .when(more.length > 0, (el) => el.child(div().flex_none().text_size(size - 1).line_height(`${h}px`).text_color(PLATE.dim).child(more.join(" · "))));
}

/** The static tree of one room (logical px, relative to the room's top-left). */
export function roomLayer(p) {
  const S = p.S;
  const W = p.wArt * S, H = p.hArt * S;
  const kids = [];
  // Floor (tiled if the room is larger than one floor image), then the wall strip.
  const floorTop = HEADER + WALL;
  const floor = [];
  for (let y = 0; y < p.hArt - floorTop; y += FLOOR.h)
    for (let x = 0; x < p.wArt; x += FLOOR.w) floor.push(artImage(S, "floor.png", x * S, y * S, FLOOR.w, FLOOR.h));
  kids.push(div().absolute().left(0).top(floorTop * S).w(W).h((p.hArt - floorTop) * S).overflow_hidden().children(floor));
  const wall = [];
  for (let x = 0; x < p.wArt; x += WALL_W) wall.push(artImage(S, "wall.png", x * S, 0, WALL_W, WALL));
  kids.push(div().absolute().left(0).top(HEADER * S).w(W).h(WALL * S).overflow_hidden().children(wall));
  // Lounge along the wall.
  const cells = new Map((p.lounge ?? []).map((c) => [c.part, c]));
  for (const q of PROPS) {
    const c = cells.get(q.cell);
    if (c) kids.push(artImage(S, q.file, (c.x + q.x) * S, (HEADER + q.y) * S, q.w, q.h));
  }
  const rack = cells.get("rack");
  if (rack) {
    for (let col = 0; col < Math.max(1, p.rackCols ?? 1); col++)
      kids.push(artImage(S, "rack.png", (rack.x + col * TILE) * S, (HEADER + RACK.y) * S, RACK.w, RACK.h));
    for (const l of p.leds ?? []) kids.push(fill(l.x * S, l.y * S, 2 * S, 2 * S, l.color));
  }
  // Desks: back, monitor bezel and screen, chair. The chair is drawn again over whoever sits there.
  const screens = new Map((p.screens ?? []).map((s) => [s.seat, s]));
  for (let seat = 0; seat < p.capacity; seat++) {
    const d = deskAt(p, seat);
    kids.push(artImage(S, "desk-back.png", d.x * S, d.y * S, DESK, DESK));
    const s = screens.get(seat);
    if (s) {
      kids.push(fill((d.x + BEZEL.x) * S, (d.y + BEZEL.y) * S, BEZEL.w * S, BEZEL.h * S, s.bezel));
      kids.push(fill((d.x + SCREEN.x) * S, (d.y + SCREEN.y) * S, SCREEN.w * S, SCREEN.h * S, s.screen ?? "#1a1c2c"));
    }
    kids.push(artImage(S, "desk-front.png", d.x * S, d.y * S, DESK, DESK));
  }
  kids.push(nameplate(p));
  return div().absolute().left(0).top(0).w(W).h(H).overflow_hidden().bg("#333c57").children(kids);
}

/** The room layer as a child entity: rebuilt only when main.js hands it new props. */
export class Room extends View {
  init(p) { this.p = p; }
  update(p) { this.p = p; }
  render() { return roomLayer(this.p); }
}
