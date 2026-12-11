// The office palette and the MetroCity recolour. The 2dPig Pixel Office pack is drawn in the Sweetie-16
// palette, so every character layer is mapped onto it: outlines become #1a1c2c (the ink the 2dPig people use),
// skin and hair go through a chosen ramp by brightness, outfit colours go through a ramp per hue group when the
// cast table asks for one, otherwise to the nearest palette colour (OKLab distance).
import { get, set, hex, toHex, clone } from "./px.mjs";

export const SW = Object.freeze({
  ink: "#1a1c2c", plum: "#5d275d", red: "#b13e53", orange: "#ef7d57", yellow: "#ffcd75", lime: "#a7f070",
  green: "#38b764", teal: "#257179", dblue: "#29366f", blue: "#3b5dc9", sky: "#41a6f6", cyan: "#73eff7",
  white: "#f4f4f4", grey: "#94b0c2", slate: "#566c86", navy: "#333c57",
});
export const PALETTE = Object.freeze(Object.values(SW));
export const IN_PALETTE = new Set(PALETTE);

/** Ramps, dark to light. Skin tones are [deep, shade, base]. */
export const SKIN = Object.freeze({
  light: [SW.red, SW.orange, SW.yellow],
  tan: [SW.plum, SW.red, SW.orange],
  deep: [SW.plum, SW.plum, SW.red],
});
export const RAMP = Object.freeze({
  navy: [SW.navy, SW.slate],
  ink: [SW.ink, SW.navy],
  plum: [SW.plum, SW.red],
  ginger: [SW.red, SW.orange],
  blonde: [SW.orange, SW.yellow],
  grey: [SW.slate, SW.grey, SW.white],
  silver: [SW.grey, SW.white],
  steel: [SW.navy, SW.slate, SW.grey],
  blue: [SW.dblue, SW.blue, SW.sky],
  sky: [SW.blue, SW.sky, SW.cyan],
  teal: [SW.teal, SW.green, SW.lime],
  green: [SW.teal, SW.green],
  red: [SW.plum, SW.red, SW.orange],
  wine: [SW.plum, SW.red],
  gold: [SW.red, SW.orange, SW.yellow],
  denim: [SW.dblue, SW.blue],
  dark: [SW.ink, SW.navy, SW.slate],
});

const rgbOf = (c) => (typeof c === "string" ? hex(c) : c);
export const lum = (c) => { const [r, g, b] = rgbOf(c); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
export function hsv(c) {
  const [r, g, b] = rgbOf(c).map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: mx ? d / mx : 0, v: mx };
}

function oklab(c) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = rgbOf(c).slice(0, 3).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const LAB = new Map(PALETTE.map((p) => [p, oklab(p)]));

/** Nearest palette colour (OKLab), from `among` (default: the whole palette). */
export function nearest(c, among = PALETTE) {
  const q = oklab(c);
  let best = among[0], bd = Infinity;
  for (const p of among) {
    const [L, a, b] = LAB.get(p) ?? oklab(p);
    const d = (L - q[0]) ** 2 + (a - q[1]) ** 2 + (b - q[2]) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/** Mixes two "#rrggbb" colours, t = share of `b`. Used only for the program-tinted mugs. */
export function mix(a, b, t) {
  const A = hex(a), B = hex(b);
  return toHex([0, 1, 2].map((k) => Math.round(A[k] * (1 - t) + B[k] * t)));
}

/**
 * Per-colour statistics of a layer strip (frames of 32 px side by side): pixel count, the share of its pixels
 * that touch transparency or a frame edge, brightness, hue, saturation.
 */
export function analyse(img, frame = 32) {
  const stats = new Map();
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const c = get(img, x, y);
    if (!c[3]) continue;
    const k = toHex(c);
    let s = stats.get(k);
    if (!s) { s = { key: k, n: 0, e: 0, L: lum(c), ...hsv(c) }; stats.set(k, s); }
    s.n++;
    const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) =>
      !get(img, x + dx, y + dy)[3] || Math.floor((x + dx) / frame) !== Math.floor(x / frame) || Math.floor((y + dy) / frame) !== Math.floor(y / frame));
    if (edge) s.e++;
  }
  for (const s of stats.values()) s.edge = s.e / s.n;
  return stats;
}

/** A colour drawn mostly along the silhouette (and not light) is an outline. Near-black is always ink. */
export const isOutline = (s) => s.L < 0.1 || (s.edge >= 0.75 && s.L < 0.7) || (s.edge >= 0.55 && s.L < 0.45);

/** Index into a ramp of `n` entries for brightness `L` within [lo, hi]. */
function rampIndex(L, lo, hi, n) {
  if (n === 1) return 0;
  if (hi - lo < 1e-6) return Math.floor(n / 2);
  return Math.max(0, Math.min(n - 1, Math.floor(((L - lo) / (hi - lo)) * n)));
}

/** Maps every opaque pixel through `table` ("#rrggbb" -> "#rrggbb"); an unmapped colour is an error. */
export function remap(img, table) {
  const out = clone(img);
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const c = get(img, x, y);
    if (!c[3]) continue;
    const to = table.get(toHex(c));
    if (!to) throw new Error(`recolour: no mapping for ${toHex(c)}`);
    set(out, x, y, hex(to));
  }
  return out;
}

/**
 * Skin layer (MetroCity Character Model row): outlines and pupils to ink, near-greys (eye whites) to the nearest
 * neutral, skin-coloured pixels to the tone by brightness relative to the most common skin colour.
 */
export function recolourSkin(img, tone) {
  const [deep, shade, base] = SKIN[tone];
  const st = analyse(img);
  const neutrals = [SW.ink, SW.navy, SW.slate, SW.grey, SW.white];
  const neutral = (s) => s.s < 0.08;
  const main = [...st.values()].filter((s) => !isOutline(s) && !neutral(s)).sort((a, b) => b.n - a.n)[0];
  const table = new Map();
  for (const s of st.values()) {
    if (isOutline(s)) table.set(s.key, SW.ink);
    else if (neutral(s)) table.set(s.key, nearest(s.key, neutrals));
    else {
      const r = s.L / main.L;
      table.set(s.key, r >= 0.85 ? base : r >= 0.55 ? shade : deep);
    }
  }
  return { img: remap(img, table), table };
}

/** Hair layer: silhouette colours to ink, the rest onto `ramp` by brightness. */
export function recolourHair(img, ramp) {
  const r = RAMP[ramp];
  const st = [...analyse(img).values()];
  const out = (s) => s.edge >= 0.55 || (s.edge >= 0.4 && s.L <= Math.min(...st.map((t) => t.L)));
  const inner = st.filter((s) => !out(s));
  const lo = Math.min(...inner.map((s) => s.L)), hi = Math.max(...inner.map((s) => s.L));
  // Shade only the darkest strands: an even split bands the hair into stripes at 1x.
  const cut = r.length === 2 ? [0.15] : [0.15, 0.8];
  const pick = (L) => { const t = hi - lo < 1e-6 ? 0.5 : (L - lo) / (hi - lo); const i = cut.findIndex((c) => t < c); return r[i < 0 ? r.length - 1 : i]; };
  const table = new Map(st.map((s) => [s.key, out(s) ? SW.ink : pick(s.L)]));
  return { img: remap(img, table), table };
}

/** Hue group of an outfit colour: "n" for neutrals, else a named hue sector. */
export function hueGroup(s) {
  if (s.s < 0.15) return "n";
  const h = s.h;
  if (h < 15 || h >= 330) return "red";
  if (h < 45) return "orange";
  if (h < 70) return "yellow";
  if (h < 165) return "green";
  if (h < 200) return "cyan";
  if (h < 260) return "blue";
  return "purple";
}

/**
 * Outfit layer: outlines to ink; a hue group named in `groups` ({ n: "teal", blue: "denim", ... }) is spread
 * over that ramp by brightness; anything else goes to the nearest palette colour.
 */
export function recolourOutfit(img, groups = {}) {
  const st = [...analyse(img).values()];
  const table = new Map();
  const byGroup = new Map();
  for (const s of st) {
    if (isOutline(s)) { table.set(s.key, SW.ink); continue; }
    const g = hueGroup(s);
    if (!groups[g]) { table.set(s.key, nearest(s.key)); continue; }
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(s);
  }
  for (const [g, list] of byGroup) {
    const r = RAMP[groups[g]];
    if (!r) throw new Error(`recolourOutfit: unknown ramp ${groups[g]}`);
    const lo = Math.min(...list.map((s) => s.L)), hi = Math.max(...list.map((s) => s.L));
    for (const s of list) table.set(s.key, r[rampIndex(s.L, lo, hi, r.length)]);
  }
  return { img: remap(img, table), table };
}
