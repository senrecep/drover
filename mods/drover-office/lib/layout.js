// Scene geometry (spec 3): one function, fit(), turns the view size and the rooms' seat counts into a draw scale,
// room rectangles and room-local anchors. Drawing and hit-testing both read this, so what you click is what was
// drawn. Positions inside a room are in art px; multiply by the scale with px(). Pure, imports nothing.

/** Room geometry in art px (spec 3). */
export const TILE = 16;
export const DESK = 40;          // one desk slot: cubicle, monitor, chair and its share of the aisle
export const HEADER = 12;        // name plate (theme text, not art)
export const WALL = 32;          // back wall with the lounge band
export const WALKWAY = 12;       // floor strip between the wall and desk row 0: door, coffee spot and walkers
export const AISLE = 8;          // bottom aisle
export const SIDE = 8;           // floor margin left and right of the desks
export const LOUNGE_MIN = 144;   // narrowest room: the lounge band must fit
export const COLS_MIN = 2;
export const COLS_MAX = 8;
/** Lounge band parts, left to right, widths in art px. The rack grows by one column per 4 slots. */
export const LOUNGE = Object.freeze([["door", 16], ["coffee", 16], ["cooler", 16], ["couch", 32], ["plant", 16], ["rack", 16]]);
export const COUCH_SEATS = 3;
export const RACK_PER_COL = 4;
export const RACK_MAX = 8;

/** View chrome in logical px: padding around the rooms and the gap between rooms. */
export const VIEW_PAD = 12;
export const ROOM_GAP = 12;
/** A side panel shorter than this draws compact strips (spec 3). */
export const COMPACT_MAX_H = 220;
/** Draw scales that have baked art. */
export const SCALES = Object.freeze([1, 2, 3]);
/** Popup rooms aim for at most this many desk rows before taking more columns. */
const POPUP_ROWS = 3;
const POPUP_COLS = 4;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Art px to logical px at scale S, always whole. */
export const px = (art, S) => Math.round(art * S);

/** Desk columns that fit a width (logical px) at scale S, clamped to 2..8. */
export const colsFor = (availW, S) => clamp(Math.floor((availW / S - 2 * SIDE) / DESK), COLS_MIN, COLS_MAX);

/** Rack columns for a number of rack slots (1 or 2). */
export const rackColsFor = (slots) => clamp(Math.ceil(Math.min(slots ?? 0, RACK_MAX) / RACK_PER_COL), 1, RACK_MAX / RACK_PER_COL);

/** Lounge band width in art px, margins included. */
export const loungeW = (rackCols = 1) => 2 * SIDE + LOUNGE.reduce((s, [, w]) => s + w, 0) + TILE * (rackCols - 1);

/** Room width and height in art px. */
export const roomWArt = (cols, rackCols = 1) => Math.max(LOUNGE_MIN, 2 * SIDE + cols * DESK, loungeW(rackCols));
export const roomHArt = (rows) => HEADER + WALL + WALKWAY + rows * DESK + AISLE;

/** Desk rows for a highest seat index (-1 or less: no seats yet, one empty row). Never from the character count. */
export const rowsFor = (maxSeat, cols) => Math.max(1, Math.ceil((Math.max(-1, maxSeat) + 1) / cols));

/** Row and column of a desk seat. The seat index is stable; only its (row, col) reflows with the width. */
export const seatRC = (seat, cols) => ({ row: Math.floor(seat / cols), col: seat % cols });

/** Top-left of a desk slot, room-local art px. */
export function deskXY(cols, seat) {
  const { row, col } = seatRC(seat, cols);
  return { x: SIDE + col * DESK, y: HEADER + WALL + WALKWAY + row * DESK };
}

/** Feet of a character sitting at a desk, typing with its back to the view. */
export function seatFeet(cols, seat) {
  const d = deskXY(cols, seat);
  return { x: d.x + 20, y: d.y + 30 };
}

/** Feet of a character standing at the desk front (blocked, celebrating). */
export function frontFeet(cols, seat) {
  const d = deskXY(cols, seat);
  return { x: d.x + 20, y: d.y + DESK - 1 };
}

/** Feet of sub-agent stool i (0 or 1) right of its parent's chair. */
export function stoolFeet(cols, seat, i) {
  const d = deskXY(cols, seat);
  return { x: d.x + 34, y: d.y + 26 + 8 * i };
}

/** Lounge parts with their room-local rectangles (art px), for the Room entity. */
export function loungeParts(rackCols = 1) {
  const parts = [];
  let x = SIDE;
  for (const [part, w0] of LOUNGE) {
    const w = part === "rack" ? w0 * rackCols : w0;
    parts.push({ part, x, y: HEADER, w, h: WALL });
    x += w;
  }
  return parts;
}

/**
 * Anchors (feet points, room-local art px): the door where arrivals start and leavers end, the coffee spot,
 * 3 couch seats, and per rack slot the LED on the rack face and the robot's feet in front of it.
 */
export function anchors(rackCols = 1) {
  const by = Object.fromEntries(loungeParts(rackCols).map((p) => [p.part, p]));
  const floorTop = HEADER + WALL;
  const rack = [];
  for (let n = 0; n < rackCols * RACK_PER_COL; n++) {
    const c = Math.floor(n / RACK_PER_COL), j = n % RACK_PER_COL;
    const x0 = by.rack.x + c * TILE;
    rack.push({ led: { x: x0 + 12, y: HEADER + 5 + j * 7 }, robot: { x: x0 + 8, y: HEADER + 16 + j * 5 } });
  }
  return {
    door: { x: by.door.x + 8, y: floorTop + 2 },
    coffee: { x: by.coffee.x + 8, y: floorTop + 4 },
    couch: [0, 1, 2].map((i) => ({ x: by.couch.x + 5 + 11 * i, y: floorTop - 2 })),
    rack,
    aisleY: floorTop + 4,
  };
}

/** Geometry of one room at a given cols/rows/scale; its x,y in the view are added by fit(). */
export function roomGeometry(key, cols, rows, S, rackCols = 1, capacity = cols * rows) {
  const wArt = roomWArt(cols, rackCols), hArt = roomHArt(rows);
  return {
    key, cols, rows, rackCols, capacity, S, wArt, hArt, w: px(wArt, S), h: px(hArt, S),
    anchors: anchors(rackCols),
    lounge: loungeParts(rackCols),
    deskXY: (seat) => deskXY(cols, seat),
    seatFeet: (seat) => seatFeet(cols, seat),
    frontFeet: (seat) => frontFeet(cols, seat),
    stoolFeet: (seat, i) => stoolFeet(cols, seat, i),
  };
}

/** True when the seat is drawn (compact strips show one row; the rest is the plate's "+N"). */
export const seatVisible = (geo, seat) => seat >= 0 && seat < geo.capacity;

/** Characters that don't fit a compact strip, for the "+N" on the plate. */
export const hiddenCount = (geo, seats) => seats.filter((s) => !seatVisible(geo, s)).length;

/** Whether compact strips are drawn: the setting, or auto with a short side panel. */
export function isCompact(mode, H, compact = "auto") {
  if (compact === "on" || compact === true) return true;
  if (compact === "off" || compact === false) return false;
  return mode === "panel" && H < COMPACT_MAX_H;
}

function pack(geos, availW) {
  // flex_wrap: rooms left to right, a new line when the next one would overflow.
  let used = 0, y = 0, lineH = 0, maxW = 0;
  for (const g of geos) {
    if (used > 0 && used + ROOM_GAP + g.w > availW) { y += lineH + ROOM_GAP; used = 0; lineH = 0; }
    const gx = used > 0 ? used + ROOM_GAP : 0;
    g.x = VIEW_PAD + gx;
    g.y = VIEW_PAD + y;
    used = gx + g.w;
    lineH = Math.max(lineH, g.h);
    maxW = Math.max(maxW, used);
  }
  return { contentW: maxW + 2 * VIEW_PAD, contentH: (geos.length ? y + lineH : 0) + 2 * VIEW_PAD };
}

function stack(geos) {
  let y = VIEW_PAD, maxW = 0;
  geos.forEach((g, i) => { g.x = VIEW_PAD; g.y = y; y += g.h + (i < geos.length - 1 ? ROOM_GAP : 0); maxW = Math.max(maxW, g.w); });
  return { contentW: maxW + 2 * VIEW_PAD, contentH: y + VIEW_PAD };
}

/**
 * Lays out every room for the view.
 * @param {number} W @param {number} H logical px of the view (already divided by Herdr's zoom)
 * @param {{ mode?: "panel"|"popup", compact?: "auto"|"on"|"off"|boolean,
 *           rooms?: { key: string, maxSeat?: number, racks?: number }[] }} opts
 *   maxSeat: highest desk seat index in the room (-1: none); racks: rack slots in use.
 * @returns {{ mode, compact: boolean, scale: number, cols: number, fits: boolean, contentW: number, contentH: number,
 *            rooms: object[], roomRects: {key,x,y,w,h}[] }}
 *   rooms[i] is roomGeometry() plus x, y in the view (logical px).
 */
export function fit(W, H, opts = {}) {
  const mode = opts.mode === "popup" ? "popup" : "panel";
  const list = opts.rooms ?? [];
  const availW = Math.max(0, W - 2 * VIEW_PAD), availH = Math.max(0, H - 2 * VIEW_PAD);
  const compact = isCompact(mode, H, opts.compact ?? "auto");
  const rk = (r) => rackColsFor(r.racks ?? 0);
  const seatsOf = (r) => Math.max(-1, r.maxSeat ?? -1) + 1;
  let S, cols, geos, box;

  if (compact) {
    S = 1;
    cols = colsFor(availW, S);
    geos = list.map((r) => roomGeometry(r.key, cols, 1, S, rk(r), cols));
    box = mode === "popup" ? pack(geos, availW) : stack(geos);
  } else if (mode === "panel") {
    S = 2;
    cols = colsFor(availW, S);
    geos = list.map((r) => roomGeometry(r.key, cols, rowsFor(seatsOf(r) - 1, cols), S, rk(r)));
    box = stack(geos);
  } else {
    // popup: S3 when every room fits at its columns, else S2 (which may scroll).
    for (const s of [3, 2]) {
      const maxCols = colsFor(availW, s);
      const g = list.map((r) => {
        const c = clamp(Math.min(maxCols, Math.max(POPUP_COLS, Math.ceil(seatsOf(r) / POPUP_ROWS))), COLS_MIN, COLS_MAX);
        return roomGeometry(r.key, c, rowsFor(seatsOf(r) - 1, c), s, rk(r));
      });
      const b = pack(g, availW);
      const ok = g.every((x) => x.w <= availW) && b.contentH - 2 * VIEW_PAD <= availH;
      S = s; geos = g; box = b;
      if (ok) break;
    }
    cols = geos.length ? Math.max(...geos.map((g) => g.cols)) : colsFor(availW, S);
  }

  const fits = geos.every((g) => g.w <= availW) && box.contentH - 2 * VIEW_PAD <= availH;
  return {
    mode, compact, scale: S, cols, fits,
    contentW: box.contentW, contentH: box.contentH,
    rooms: geos,
    roomRects: geos.map((g) => ({ key: g.key, x: g.x, y: g.y, w: g.w, h: g.h })),
  };
}

/** The room under a view point (logical px), or null. */
export function roomAt(layout, x, y) {
  return layout.rooms.find((g) => x >= g.x && x < g.x + g.w && y >= g.y && y < g.y + g.h) ?? null;
}

/** The desk seat under a room-local point (art px), or null: the slot grid, visible seats only. */
export function seatAt(geo, ax, ay) {
  const fx = ax - SIDE, fy = ay - HEADER - WALL - WALKWAY;
  if (fx < 0 || fy < 0) return null;
  const col = Math.floor(fx / DESK), row = Math.floor(fy / DESK);
  if (col >= geo.cols || row >= geo.rows) return null;
  const seat = row * geo.cols + col;
  return seatVisible(geo, seat) ? seat : null;
}

/** View size from on_size_change, in logical px at Herdr's zoom. */
export const logicalSize = (w, h, zoom = 1) => {
  const z = zoom > 0 ? zoom : 1;
  return { w: w / z, h: h / z };
};

/** A size change worth a re-layout: more than `tol` px on either axis. */
export const sizeChanged = (prev, next, tol = 2) =>
  !prev || Math.abs(prev.w - next.w) > tol || Math.abs(prev.h - next.h) > tol;
