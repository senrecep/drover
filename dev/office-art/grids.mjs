// Own pixel art for the office, drawn as palette-letter grids (dedicated CC0 with the rest of the own art).
// Every letter maps to a Sweetie-16 colour; "." is transparent.
import { grid, blank, blit, set, hex } from "./px.mjs";
import { SW } from "./palette.mjs";

const K = { k: SW.ink, n: SW.navy, s: SW.slate, g: SW.grey, w: SW.white, d: SW.dblue, b: SW.blue, l: SW.sky,
  c: SW.cyan, y: SW.yellow, r: SW.red, o: SW.orange, e: SW.green, p: SW.plum, t: SW.teal };

const check = (name, rows, w, h) => {
  if (rows.length !== h || rows.some((r) => r.length !== w)) throw new Error(`grid ${name}: expected ${w}x${h}`);
  return rows;
};

/**
 * Server rack, 16x32. Four units at a 7-row pitch; each unit has a dark 2x2 LED slot at x 11..12,
 * y 4+7j..5+7j. The LED colour is a div drawn by the mod, so the slot stays unlit here.
 */
export const RACK_LEDS = [0, 1, 2, 3].map((j) => ({ x: 11, y: 4 + 7 * j, w: 2, h: 2 }));
export function rack() {
  const unit = ["knkkkkkkkkkkkknk", "knkssssssskssknk", "knkgsgsgsgkddknk", "knkssssssskddknk", "knkssssssskssknk",
    "knkkkkkkkkkkkknk", "knnnnnnnnnnnnnnk"];
  const rows = [".kkkkkkkkkkkkkk.", "knnnnnnnnnnnnnnk"];
  for (let j = 0; j < 4; j++) rows.push(...unit);
  rows.push("kkkkkkkkkkkkkkkk", ".kk..........kk.");
  return grid(check("rack", rows, 16, 32), K);
}

/** Cron robot, 12x16 per frame, 2 frames side by side (24x16): antenna blink, eyes glance, arms swing. */
export function robot() {
  const f0 = [".....kk.....", ".....ry.....", "..kkkkkkkk..", ".kggggggggk.", ".kgkcgkcggk.", ".kgkcgkcggk.",
    ".kggggggggk.", "..kkkkkkkk..", "...kssssk...", ".kkssyyssk..", "kgksssssskgk", "k.kssgssskk.",
    "..kssssssk..", "...kkkkkk...", "...kk..kk...", "..kkk..kkk.."];
  const f1 = [".....kk.....", ".....yr.....", "..kkkkkkkk..", ".kggggggggk.", ".kggkcgkcgk.", ".kggkcgkcgk.",
    ".kggggggggk.", "..kkkkkkkk..", "...kssssk...", "..kssggssk..", ".kksssssskk.", "kgkssgssskgk",
    "k.kssssssk.k", "...kkkkkk...", "...kk..kk...", "..kkk..kkk.."];
  const o = blank(24, 16);
  blit(o, grid(check("robot0", f0, 12, 16), K), 0, 0);
  blit(o, grid(check("robot1", f1, 12, 16), K), 12, 0);
  return o;
}

/** Speech bubble, 14x12: white body with an ink outline, a notch at the bottom left and a tail. */
const BUBBLE_ROWS = [".kkkkkkkkkkkk.", ...Array(8).fill("kwwwwwwwwwwwwk"), ".kkkwwkkkkkkk.", "...kwk........", "...kk........."];
/** Inside of the bubble where a glyph may go. */
export const BUBBLE_CONTENT = Object.freeze({ x: 2, y: 2, w: 10, h: 6 });
const GLYPH = {
  bang: { pal: { r: SW.red }, rows: ["....rr....", "....rr....", "....rr....", "....rr....", "..........", "....rr...."] },
  check: { pal: { e: SW.green }, rows: ["........ee", ".......ee.", "e.....ee..", "ee...ee...", ".ee.ee....", "..eee....."] },
  zzz: { pal: { n: SW.navy }, rows: ["......nnnn", "........n.", ".......n..", "nnn...nnnn", "..n.......", "nnn......."] },
};
export function bubble(kind) {
  const b = grid(check("bubble", BUBBLE_ROWS, 14, 12), K);
  if (kind) {
    const g = GLYPH[kind];
    blit(b, grid(check(`glyph ${kind}`, g.rows, BUBBLE_CONTENT.w, BUBBLE_CONTENT.h), g.pal), BUBBLE_CONTENT.x, BUBBLE_CONTENT.y);
  }
  return b;
}
export const BUBBLE_KINDS = Object.freeze(Object.keys(GLYPH));

/** Celebration sparkle, 7x7, drawn around a cheering character. */
export const spark = () => grid(check("spark", ["...y...", "...o...", "y.....y", ".o...o.", "y.....y", "...o...", "...y..."], 7, 7), K);

/** Office chair seen from behind, 14x9 (2dPig has no back-facing chair). */
export const chairBack = () => grid(check("chair", ["..kkkkkkkkkk..", ".kbbbbbbbbbbk.", ".kbllllllllbk.", ".kbbbbbbbbbbk.",
  ".kbbbbbbbbbbk.", ".kdbbbbbbbbdk.", "..kkkkkkkkkk..", "......ks......", "....kkkkkk....",], 14, 9), K);

/**
 * Raised forearm for a front-facing MetroCity frame, as a 4x11 patch placed at (22, 9) for the viewer's right
 * arm (mirrored for the left). Letters are colour roles of the character: o outline, s skin, l skin shade,
 * h sleeve.
 */
export const ARM_UP = Object.freeze([".oo.", "osso", "osso", "osso", "oslo", "ohlo", "ohlo", "ohho", "ohh.", "hho.", "oo.."]);

/** Draws the raised arm. `roles` maps o/s/l/h to [r,g,b,a]; side +1 is the viewer's right, -1 the left. */
export function raiseArm(f, roles, side) {
  const X = (x) => (side > 0 ? x : 31 - x);
  for (let y = 18; y <= 24; y++) for (let x = 21; x <= 23; x++) set(f, X(x), y, [0, 0, 0, 0]);
  for (let y = 18; y <= 23; y++) set(f, X(20), y, roles.o);
  ARM_UP.forEach((row, j) => [...row].forEach((ch, i) => { if (roles[ch]) set(f, X(22 + i), 9 + j, roles[ch]); }));
}

/** Wall strip: the 2dPig-style back wall, drawn here so it can be any width (period 1 px horizontally). */
export function wall(w, h = 32) {
  const o = blank(w, h);
  for (let y = 0; y < h; y++) {
    const c = y < 3 ? SW.navy : y === 3 || y >= h - 2 ? SW.slate : (y - 7) % 6 === 0 && y >= 7 ? SW.grey : SW.white;
    for (let x = 0; x < w; x++) set(o, x, y, hex(c));
  }
  return o;
}

/** Wooden-blue floor planks: 8-row planks, seams every 48 px, staggered by 24 per plank. Period 48x16. */
export function floor(w, h) {
  const o = blank(w, h);
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / 8), ly = y % 8;
    for (let x = 0; x < w; x++) {
      const seam = (x + (row % 2) * 24) % 48 === 0;
      set(o, x, y, hex(ly === 7 || seam ? SW.dblue : ly === 0 ? SW.cyan : SW.sky));
    }
  }
  return o;
}
