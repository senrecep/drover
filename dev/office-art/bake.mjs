#!/usr/bin/env node
// Bakes the drover-office art (spec office-design.md §1, §2, §4): cast sheets from MetroCity layers recoloured to
// the 2dPig Sweetie-16 palette, furniture cropped from the 2dPig Pixel Office atlas, own art from grids.mjs, each
// pre-scaled with nearest-neighbour for draw scales S1..S3 (device px = 2*S per art px), plus manifest.json.
//
//   node dev/office-art/bake.mjs [--src DIR] [--out DIR] [--contact FILE.png]
//
// --src  the unpacked CC0 packs (default ~/.cache/drover-office-src). They are read as PNG pixels only.
// --out  the mod's art folder (default ~/.config/herdr-app/mods/drover-office/art).
// --contact  also writes a review sheet: every cast sheet, every part and a composed room, scaled x3.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blank, blit, clone, colours, crop, fill, get, grid, hex, load, same, save, set, toHex } from "./px.mjs";
import { IN_PALETTE, SW, hsv, mix, recolourHair, recolourOutfit, recolourSkin, remap } from "./palette.mjs";
import * as G from "./grids.mjs";

function argv() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    if (!["--src", "--out", "--contact"].includes(k) || i + 1 >= a.length) throw new Error(`usage: bake.mjs [--src DIR] [--out DIR] [--contact FILE.png] (bad: ${k})`);
    o[k.slice(2)] = a[++i];
  }
  return o;
}
const ARGS = argv();
const SRC = ARGS.src ?? join(homedir(), ".cache", "drover-office-src");
const OUT = ARGS.out ?? join(homedir(), ".config", "herdr-app", "mods", "drover-office", "art");
const MC = join(SRC, "metrocity", "x", "MetroCity");
const MC2 = join(SRC, "metrocity2", "x", "MetroCity 2.0");
const PIG = join(SRC, "2dpig-pixel-office", "x", "PixelOfficeAssets.png");

const SCALES = [1, 2, 3];
const DEVICE = (S) => 2 * S; // device px per art px at draw scale S (the sets are for 2x displays)
const FRAME = 32;

/** Sheet layout: spec §4 frames 0-15, 512x32 (spec §6 crops with 512*S). walkB reuses the type frames. */
const FRAMES = Object.freeze({ type: [0, 1], stand: 2, handup: 3, cheer: 4, slump: 5, walkR: [6, 7, 8, 9],
  walkL: [10, 11, 12, 13], walkF: [14, 15], walkB: [0, 1] });
const SHEET_FRAMES = 16;
/** MetroCity source columns: 0-5 front, 6-11 facing right, 12-17 back, 18-23 facing left; col 0 of each is idle. */
const COL = { type: [13, 16], front: 0, back: 12, walkR: [6, 8, 9, 11], walkL: [18, 20, 21, 23], walkF: [1, 4] };

// ---- source layers
const cache = new Map();
const src = (file) => { if (!cache.has(file)) cache.set(file, load(file)); return cache.get(file); };
const row = (file, r) => crop(src(file), 0, r * FRAME, 24 * FRAME, FRAME);
const BODY = join(MC, "CharacterModel", "Character Model.png");
const OUTFIT = {
  tee: [join(MC, "Outfits", "Outfit1.png"), 0], hoodie: [join(MC, "Outfits", "Outfit2.png"), 0],
  jumper: [join(MC, "Outfits", "Outfit4.png"), 0], shirt: [join(MC, "Outfits", "Outfit5.png"), 0],
  jacket: [join(MC, "Outfits", "Outfit6.png"), 0], suit: [join(MC2, "Suit.png"), 2],
  office: [join(MC2, "Suit1.png"), 0], pink: [join(MC2, "Suit1.png"), 1], overalls: [join(MC2, "Suit1.png"), 2],
  teal: [join(MC2, "Suit1.png"), 3], magenta: [join(MC2, "Suit1.png"), 4],
};
const HAIR = (set, r) => (set === "a" ? [join(MC, "Hair", "Hairs.png"), r] : [join(MC2, "Hair.png"), r]);

/**
 * The fixed cast of 12 (lib/cast.js CAST_SIZE). skin: SKIN tone; outfit + groups: hue group -> RAMP name;
 * hair: [set a|b, row] + ramp. Varied so that no two read alike at 1x. Hairs a2, a5 and b2 are left out: their
 * strands are drawn in the outline colour and band into stripes once mapped to two palette shades.
 */
const CAST = [
  { skin: "light", outfit: "tee", groups: { n: "grey" }, hair: ["a", 0], ramp: "plum" },
  { skin: "tan", outfit: "hoodie", groups: { purple: "green" }, hair: ["b", 0], ramp: "blonde" },
  { skin: "light", outfit: "jumper", groups: { orange: "gold" }, hair: ["a", 6], ramp: "navy" },
  { skin: "deep", outfit: "shirt", groups: { n: "grey", blue: "denim", red: "wine" }, hair: ["a", 7], ramp: "ink" },
  { skin: "light", outfit: "jacket", groups: { red: "red", blue: "denim" }, hair: ["a", 3], ramp: "ginger" },
  { skin: "tan", outfit: "suit", groups: { blue: "denim" }, hair: ["b", 3], ramp: "blonde" },
  { skin: "light", outfit: "office", groups: {}, hair: ["a", 1], ramp: "silver" },
  { skin: "deep", outfit: "pink", groups: { purple: "red", blue: "denim" }, hair: ["b", 4], ramp: "navy" },
  { skin: "light", outfit: "overalls", groups: { blue: "sky" }, hair: ["a", 0], ramp: "gold" },
  { skin: "tan", outfit: "teal", groups: { cyan: "teal" }, hair: ["a", 4], ramp: "red" },
  { skin: "light", outfit: "magenta", groups: { purple: "wine", blue: "dark" }, hair: ["a", 7], ramp: "navy" },
  { skin: "deep", outfit: "tee", groups: { n: "sky" }, hair: ["b", 0], ramp: "ink" },
];

const frameOf = (strip, c) => crop(strip, c * FRAME, 0, FRAME, FRAME);
function stack(...layers) {
  const f = blank(FRAME, FRAME);
  for (const l of layers) blit(f, l, 0, 0);
  return f;
}

/** Closes the eyes of a raw (not yet recoloured) front body frame: eye pixels become skin, then a lid line. */
function closeEyes(raw) {
  const f = clone(raw);
  const counts = new Map();
  for (let y = 12; y <= 16; y++) for (let x = 10; x <= 21; x++) {
    const c = get(f, x, y);
    if (c[3] && hsv(c).s >= 0.08) counts.set(toHex(c), (counts.get(toHex(c)) ?? 0) + 1);
  }
  const skin = hex([...counts].sort((a, b) => b[1] - a[1])[0][0]);
  let outline = null;
  for (let y = 0; y < FRAME && !outline; y++) if (get(f, 16, y)[3]) outline = get(f, 16, y);
  for (let y = 14; y <= 16; y++) for (let x = 12; x <= 19; x++) {
    const c = get(f, x, y);
    if (c[3] && hsv(c).s < 0.08) set(f, x, y, skin);
  }
  for (const x of [13, 14, 17, 18]) set(f, x, 15, outline);
  return f;
}

/** Moves rows [y0, y1] of a frame by (dx, dy), drawing them over the rest. */
function shiftRows(f, y0, y1, dx, dy) {
  const part = crop(f, 0, y0, FRAME, y1 - y0 + 1);
  for (let y = y0; y <= y1; y++) for (let x = 0; x < FRAME; x++) set(f, x, y, [0, 0, 0, 0]);
  blit(f, part, dx, y0 + dy);
  return f;
}

function castSheet(spec) {
  const bodyRaw = row(BODY, 0);
  const body = recolourSkin(bodyRaw, spec.skin);
  const outfit = recolourOutfit(row(...OUTFIT[spec.outfit]), spec.groups).img;
  const hair = recolourHair(row(...HAIR(...spec.hair)), spec.ramp).img;
  const at = (c, b = frameOf(body.img, c)) => stack(b, frameOf(outfit, c), frameOf(hair, c));

  const stand = at(COL.front);
  const skinRamp = { ink: hex(SW.ink) };
  const tone = { light: [SW.red, SW.orange, SW.yellow], tan: [SW.plum, SW.red, SW.orange], deep: [SW.plum, SW.plum, SW.red] }[spec.skin];
  const skinSet = new Set(tone);
  const sleeveCount = new Map();
  for (let y = 18; y <= 23; y++) for (let x = 12; x <= 19; x++) {
    const c = get(stand, x, y), k = toHex(c);
    if (c[3] && k !== SW.ink && !skinSet.has(k)) sleeveCount.set(k, (sleeveCount.get(k) ?? 0) + 1);
  }
  const sleeve = [...sleeveCount].sort((a, b) => b[1] - a[1])[0]?.[0] ?? tone[2];
  const roles = { o: skinRamp.ink, s: hex(tone[2]), l: hex(tone[1]), h: hex(sleeve) };

  const frames = new Array(SHEET_FRAMES);
  frames[FRAMES.type[0]] = at(COL.type[0]);
  frames[FRAMES.type[1]] = shiftRows(at(COL.type[1]), 0, 14, 1, 0); // head tilt while typing
  frames[FRAMES.stand] = stand;
  frames[FRAMES.handup] = clone(stand); G.raiseArm(frames[FRAMES.handup], roles, 1);
  frames[FRAMES.cheer] = clone(stand); G.raiseArm(frames[FRAMES.cheer], roles, 1); G.raiseArm(frames[FRAMES.cheer], roles, -1);
  const slump = shiftRows(at(COL.back), 0, 31, 0, 2);
  frames[FRAMES.slump] = shiftRows(slump, 2, 18, 0, 1); // head drops one more px
  COL.walkR.forEach((c, i) => { frames[FRAMES.walkR[i]] = at(c); });
  COL.walkL.forEach((c, i) => { frames[FRAMES.walkL[i]] = at(c); });
  COL.walkF.forEach((c, i) => { frames[FRAMES.walkF[i]] = at(c); });
  const sleep = at(COL.front, remap(closeEyes(frameOf(bodyRaw, COL.front)), body.table));

  const sheet = blank(SHEET_FRAMES * FRAME, FRAME);
  frames.forEach((f, i) => blit(sheet, f, i * FRAME, 0));
  return { sheet, sleep };
}

// ---- 2dPig atlas crops (x, y, w, h on PixelOfficeAssets.png, 256x160)
const CROPS = {
  partitionL: [171, 44, 20, 17], partitionR: [230, 44, 20, 17], deskTop: [188, 63, 17, 19], pc: [233, 106, 15, 19],
  door: [98, 120, 16, 31], coffee: [159, 91, 7, 11], mug: [169, 95, 8, 7], tableL: [85, 47, 8, 16], tableR: [103, 47, 8, 16],
  cooler: [147, 140, 9, 17], couch: [120, 121, 33, 16], plant: [170, 65, 14, 19], clock: [159, 108, 19, 6],
};
const C = (k) => crop(src(PIG), ...CROPS[k]);

/** Mug colours of the 2dPig mug: body, shade, logo; tinted per program (lib/cast.js SHIRT_BY). */
const PROGRAM = { claude: "#d97757", codex: "#2f3640", pi: "#7a5cff", opencode: "#e0b000", other: "#7f8c8d" };
function mugTint(tint) {
  const m = C("mug");
  const map = new Map([[SW.white, tint], [SW.grey, mix(tint, SW.ink, 0.3)], [SW.green, SW.white]]);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const c = get(m, x, y);
    if (c[3] && map.has(toHex(c))) set(m, x, y, hex(map.get(toHex(c))));
  }
  return m;
}

/** Desk slot geometry (40x40, slot-local art px), measured from the composed desk-back. */
const DESK = Object.freeze({
  screen: { x: 18, y: 14, w: 5, h: 5 }, bezel: { x: 17, y: 14, w: 7, h: 6 },
  chair: { x: 13, y: 31, w: 14, h: 9 },
  sitFeet: { x: 20, y: 44 }, clipBottom: 40,
});
function deskBack() {
  const d = blank(40, 40);
  blit(d, C("partitionL"), 0, 2); blit(d, C("partitionR"), 20, 2);
  blit(d, C("deskTop"), 11, 14); blit(d, C("pc"), 12, 6);
  return d;
}
function deskFront() {
  const d = blank(40, 40);
  blit(d, G.chairBack(), DESK.chair.x, DESK.chair.y);
  return d;
}
function coffeeCounter() {
  const t = blank(16, 24);
  blit(t, C("tableL"), 0, 8); blit(t, C("tableR"), 8, 8); blit(t, C("coffee"), 4, 0);
  return t;
}
function couchFront() {
  const c = C("couch"), o = blank(c.w, c.h);
  blit(o, crop(c, 0, 10, c.w, 6), 0, 10);
  return o;
}
function shadow() {
  const s = src(join(MC, "CharacterModel", "Shadow.png")), o = blank(s.w, s.h), ink = hex(SW.ink);
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) { const a = get(s, x, y)[3]; if (a) set(o, x, y, [ink[0], ink[1], ink[2], a]); }
  return o;
}

const WALL_W = 336; // widest room: 2*8 + 8 cols*40 (lib/layout.js); a multiple of the 48 px floor period
const FLOOR_H = 288; // 7 desk rows + aisle, a multiple of the 16 px floor period

// ---- assemble everything at art scale
const outputs = []; // { name, img, indexed, exempt }
const add = (name, img, o = {}) => outputs.push({ name, img, indexed: o.indexed ?? true, exempt: !!o.exempt });

const baked = CAST.map(castSheet);
const sheets = baked.map((b) => b.sheet);
sheets.forEach((s, i) => add(`cast-${String(i).padStart(2, "0")}.png`, s));
/** Sleeping (eyes closed, front) frame of every cast member, one strip: frame i = cast i. */
const sleepStrip = blank(CAST.length * FRAME, FRAME);
baked.forEach((b, i) => blit(sleepStrip, b.sleep, i * FRAME, 0));
add("sleep.png", sleepStrip);

const lounge = {
  door: C("door"), coffee: coffeeCounter(), cooler: C("cooler"), "couch-back": C("couch"), "couch-front": couchFront(),
  plant: C("plant"), clock: C("clock"),
};
for (const [k, img] of Object.entries(lounge)) add(`${k}.png`, img);
/**
 * Where each lounge image goes inside its lib/layout.js LOUNGE cell (cell x, wall top = y 0), art px. Floor
 * props stand on y 34 (2 px into the floor); the couch sits 1 px lower; the clock hangs on the wall over the couch.
 */
const FEET_LINE = 34;
/** Mirror of lib/layout.js LOUNGE (cell widths, left to right from x = SIDE 8); used only by the contact room. */
const LOUNGE_CELLS = [["door", 16], ["coffee", 16], ["cooler", 16], ["couch", 32], ["plant", 16], ["rack", 16]];
const LOUNGE_AT = {
  door: { cell: "door" }, coffee: { cell: "coffee" }, cooler: { cell: "cooler" },
  "couch-back": { cell: "couch", drop: 1 }, "couch-front": { cell: "couch", drop: 1 },
  plant: { cell: "plant" }, clock: { cell: "couch", dx: 6, y: 8 },
};
for (const [k, a] of Object.entries(LOUNGE_AT)) {
  const cellW = LOUNGE_CELLS.find(([c]) => c === a.cell)[1];
  if (a.dx === undefined) a.dx = Math.max(0, Math.floor((cellW - lounge[k].w) / 2));
  if (a.y === undefined) a.y = FEET_LINE - lounge[k].h + (a.drop ?? 0);
}
add("desk-back.png", deskBack());
add("desk-front.png", deskFront());
add("rack.png", G.rack());
add("robot.png", G.robot());
add("bubble.png", G.bubble());
for (const k of G.BUBBLE_KINDS) add(`bubble-${k}.png`, G.bubble(k));
add("spark.png", G.spark());
add("wall.png", G.wall(WALL_W));
add("floor.png", G.floor(WALL_W, FLOOR_H));
for (const [p, tint] of Object.entries(PROGRAM)) add(`mug-${p}.png`, mugTint(tint), { exempt: true });
add("mug-plain.png", C("mug"));
add("shadow.png", shadow(), { indexed: false, exempt: true });

// ---- checks before writing
for (const o of outputs) {
  if (o.exempt) continue;
  const bad = [...colours(o.img)].filter((c) => !IN_PALETTE.has(c));
  if (bad.length) throw new Error(`${o.name}: colours outside Sweetie-16: ${bad.join(" ")}`);
}
for (const o of outputs) {
  if (!o.indexed) continue;
  for (let i = 3; i < o.img.d.length; i += 4) if (o.img.d[i] !== 0 && o.img.d[i] !== 255) throw new Error(`${o.name}: partial alpha in an indexed file`);
}
const stands = sheets.map((s) => crop(s, FRAMES.stand * FRAME, 0, FRAME, FRAME));
for (let i = 0; i < stands.length; i++) for (let j = i + 1; j < stands.length; j++)
  if (same(stands[i], stands[j])) throw new Error(`cast ${i} and ${j} look the same`);

// ---- write the scaled sets
const files = {};
const names = new Set(outputs.map((o) => o.name));
for (const S of SCALES) {
  const dir = join(OUT, `s${S}`);
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith(".png") && !names.has(f)) rmSync(join(dir, f));
  for (const o of outputs) {
    const p = join(dir, o.name);
    save(o.img, p, DEVICE(S), { indexed: o.indexed });
    const back = load(p);
    const k = DEVICE(S);
    if (back.w !== o.img.w * k || back.h !== o.img.h * k) throw new Error(`${p}: size ${back.w}x${back.h}`);
    for (let y = 0; y < o.img.h; y++) for (let x = 0; x < o.img.w; x++) {
      const a = get(o.img, x, y), b = get(back, x * k + k - 1, y * k + k - 1);
      if (a[3] !== b[3] || (a[3] && toHex(a) !== toHex(b))) throw new Error(`${p}: pixel ${x},${y} changed on write`);
    }
    if (!o.exempt) {
      const bad = [...colours(back)].filter((c) => !IN_PALETTE.has(c));
      if (bad.length) throw new Error(`${p}: written colours outside Sweetie-16: ${bad.join(" ")}`);
    }
    files[`s${S}/${o.name}`] = statSync(p).size;
  }
}
const hash = createHash("sha256");
for (const k of Object.keys(files).sort()) hash.update(k).update(readFileSync(join(OUT, k)));
const ART_VERSION = hash.digest("hex").slice(0, 12);
const totalBytes = Object.values(files).reduce((a, b) => a + b, 0);

const dims = (name) => { const o = outputs.find((x) => x.name === name).img; return { w: o.w, h: o.h }; };
const manifest = {
  ART_VERSION,
  generator: "dev/office-art/bake.mjs",
  scales: Object.fromEntries(SCALES.map((S) => [S, { dir: `s${S}`, devicePxPerArtPx: DEVICE(S) }])),
  units: "All coordinates and sizes below are art px at 1x; a file in sN is scaled by devicePxPerArtPx.",
  palette: Object.values(SW),
  frame: { w: FRAME, h: FRAME },
  sheet: { frames: SHEET_FRAMES, w: SHEET_FRAMES * FRAME, h: FRAME },
  frames: FRAMES,
  feet: { x: 16, y: 31, note: "feet stand on y 31, the bottom edge of the last drawn row (30)" },
  sleep: { file: "sleep.png", w: CAST.length * FRAME, h: FRAME, note: "front view, eyes closed; frame i belongs to cast i" },
  body: { x: 9, y: 3, w: 14, h: 28 },
  cast: CAST.map((c, i) => ({ file: `cast-${String(i).padStart(2, "0")}.png`, skin: c.skin, outfit: c.outfit, hair: c.ramp })),
  desk: { back: "desk-back.png", front: "desk-front.png", w: 40, h: 40, ...DESK,
    note: "sitter (from the mock spike): frame placed so its feet are at sitFeet (slot-local), clipped at clipBottom, desk-front drawn over it" },
  lounge: Object.fromEntries(Object.keys(lounge).map((k) => [k, { file: `${k}.png`, ...dims(`${k}.png`), cell: LOUNGE_AT[k].cell,
    x: LOUNGE_AT[k].dx, y: LOUNGE_AT[k].y }])),
  loungeNote: "x is from the left of the layout.js LOUNGE cell, y from the top of the wall band",
  rack: { file: "rack.png", w: 16, h: 32, leds: G.RACK_LEDS },
  robot: { file: "robot.png", frames: 2, w: 12, h: 16, feet: { x: 6, y: 16 } },
  bubble: { w: 14, h: 12, content: G.BUBBLE_CONTENT, tail: { x: 4, y: 12 },
    files: { blank: "bubble.png", ...Object.fromEntries(G.BUBBLE_KINDS.map((k) => [k, `bubble-${k}.png`])) } },
  spark: { file: "spark.png", w: 7, h: 7 },
  shadow: { file: "shadow.png", w: 32, h: 32, note: "PNG32, ink at partial alpha; same frame box as a cast frame" },
  mugs: { ...Object.fromEntries(Object.keys(PROGRAM).map((p) => [p, `mug-${p}.png`])), plain: "mug-plain.png", w: 8, h: 7 },
  wall: { file: "wall.png", w: WALL_W, h: 32, periodX: 1 },
  floor: { file: "floor.png", w: WALL_W, h: FLOOR_H, periodX: 48, periodY: 16 },
  files,
  totalBytes,
};
writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`ART_VERSION ${ART_VERSION}: ${outputs.length} images x ${SCALES.length} scales, ${totalBytes} bytes`);
for (const S of SCALES) {
  const n = Object.entries(files).filter(([k]) => k.startsWith(`s${S}/`)).reduce((a, [, v]) => a + v, 0);
  console.log(`  s${S}: ${n} bytes`);
}

// ---- optional review sheet
if (ARGS.contact) {
  const bg = hex("#808080");
  const parts = outputs.filter((o) => !o.name.startsWith("cast-") && !["wall.png", "floor.png"].includes(o.name));
  const room = mockRoom();
  const partsW = parts.reduce((a, o) => a + o.img.w + 4, 4);
  const W = Math.max(SHEET_FRAMES * FRAME + 8, partsW, room.w + 8);
  const H = 4 + sheets.length * (FRAME + 2) + 4 + Math.max(...parts.map((o) => o.img.h)) + 8 + room.h + 4;
  const sheet = blank(W, H, bg);
  let y = 4;
  for (const s of sheets) { blit(sheet, s, 4, y); y += FRAME + 2; }
  y += 4;
  let x = 4;
  for (const o of parts) { blit(sheet, o.img, x, y); x += o.img.w + 4; }
  y += Math.max(...parts.map((o) => o.img.h)) + 8;
  blit(sheet, room, 4, y);
  save(sheet, ARGS.contact, 3, { indexed: false });
  console.log(`contact sheet: ${ARGS.contact}`);
}

/** A 3x2-desk room composed the way the mod will draw it, to judge the recolour against the furniture. */
function mockRoom() {
  const Wd = 144, WALL = 32, WALK = 12, ROWS = 2, COLS = 3, AISLE = 8;
  const H = WALL + WALK + ROWS * 40 + AISLE, x0 = (Wd - COLS * 40) / 2, y0 = WALL + WALK;
  const img = blank(Wd, H, [0, 0, 0, 255]);
  blit(img, crop(outputs.find((o) => o.name === "wall.png").img, 0, 0, Wd, WALL), 0, 0);
  blit(img, crop(outputs.find((o) => o.name === "floor.png").img, 0, 0, Wd, H - WALL), 0, WALL);
  const base = FEET_LINE;
  const cellX = {};
  LOUNGE_CELLS.reduce((x, [c, w]) => { cellX[c] = x; return x + w; }, 8);
  const put = (k) => blit(img, lounge[k], cellX[LOUNGE_AT[k].cell] + LOUNGE_AT[k].dx, LOUNGE_AT[k].y);
  for (const k of ["door", "coffee", "cooler", "couch-back", "plant", "clock"]) put(k);
  const rx = cellX.rack;
  blit(img, G.rack(), rx, base - 32);
  for (const led of G.RACK_LEDS.slice(0, 3)) fill(img, rx + led.x, base - 32 + led.y, 2, 2, hex(SW.lime));
  blit(img, crop(G.robot(), 0, 0, 12, 16), rx + 18, base - 14);
  const fr = (cast, f) => crop(sheets[cast], f * FRAME, 0, FRAME, FRAME);
  const seat = [[0, 0], [1, 1], [3, 5], [4, 1], [6, 0], [8, -1]]; // [cast, frame]; -1 = empty desk
  seat.forEach(([cast, f], i) => {
    const r = Math.floor(i / COLS), c = i % COLS, x = x0 + c * 40, yy = y0 + r * 40;
    blit(img, deskBack(), x, yy);
    fill(img, x + DESK.screen.x, yy + DESK.screen.y, DESK.screen.w, DESK.screen.h, hex(["#3ec46d", "#3ec46d", "#e0b000", "#3ec46d", "#3b5dc9", "#3ec46d"][i]));
    if (f >= 0) {
      const fy = yy + DESK.sitFeet.y - 31, clipped = crop(fr(cast, f), 0, 0, FRAME, yy + DESK.clipBottom - fy);
      blit(img, clipped, x + DESK.sitFeet.x - 16, fy);
    }
    blit(img, deskFront(), x, yy);
  });
  // standing and walking characters on the floor: feet on y
  const stand = (cast, f, fx, fy) => { blit(img, shadow(), fx - 16, fy - 31, { alpha: 0.5 }); blit(img, fr(cast, f), fx - 16, fy - 31); };
  stand(2, FRAMES.handup, x0 + 40 + 20, y0 + 40 + 2);
  blit(img, G.bubble("bang"), x0 + 40 + 24, y0 + 40 - 34);
  stand(5, FRAMES.cheer, x0 + 80 + 20, y0 + 79);
  blit(img, G.spark(), x0 + 80 + 26, y0 + 50);
  stand(7, FRAMES.walkR[1], 70, WALL + 8);
  stand(9, FRAMES.walkF[0], 30, WALL + 10);
  stand(10, FRAMES.walkL[2], 120, H - 2);
  blit(img, crop(sleepStrip, 11 * FRAME, 0, FRAME, FRAME), cellX.couch + 5 - 16 + 6, base - 31 - 3);
  put("couch-front");
  blit(img, G.bubble("zzz"), cellX.couch + 14, base - 40);
  return img;
}
