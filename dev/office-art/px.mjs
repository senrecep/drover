// Minimal RGBA raster helpers for the office art bake. Pixels are decoded and encoded by ImageMagick
// (`magick`, run with an argument array, never through a shell). Source packs are untrusted data: they
// are always read with an explicit `png:` coder so magick never sniffs another format from the bytes.
import { execFileSync } from "node:child_process";

const MAX = 1 << 28;

/** Reads the first frame of a PNG as { w, h, d: Uint8Array RGBA }. */
export function load(path) {
  const src = `png:${path}[0]`;
  const [w, h] = execFileSync("magick", ["identify", "-format", "%w %h", src]).toString().trim().split(" ").map(Number);
  const d = execFileSync("magick", [src, "-depth", "8", "rgba:-"], { maxBuffer: MAX });
  if (d.length !== w * h * 4) throw new Error(`load ${path}: expected ${w * h * 4} bytes, got ${d.length}`);
  return { w, h, d: new Uint8Array(d) };
}

export function blank(w, h, rgba = [0, 0, 0, 0]) {
  const d = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set(rgba, i * 4);
  return { w, h, d };
}

export const clone = (img) => ({ w: img.w, h: img.h, d: new Uint8Array(img.d) });

/**
 * Writes `img` scaled by an integer `scale` with point filtering. `indexed` writes PNG8 (binary alpha,
 * palette); otherwise PNG32. Date/time chunks are left out so a re-bake of the same art is byte-identical.
 */
export function save(img, path, scale = 1, { indexed = true } = {}) {
  const args = ["-size", `${img.w}x${img.h}`, "-depth", "8", "rgba:-"];
  if (scale !== 1) args.push("-filter", "point", "-scale", `${scale * 100}%`);
  args.push("-strip", "-define", "png:exclude-chunks=date,time", "-define", "png:compression-level=9");
  args.push((indexed ? "PNG8:" : "PNG32:") + path);
  execFileSync("magick", args, { input: Buffer.from(img.d) });
}

export const get = (img, x, y) =>
  x < 0 || y < 0 || x >= img.w || y >= img.h ? [0, 0, 0, 0] : Array.from(img.d.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 4));

export function set(img, x, y, c) {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  img.d.set(c.length === 3 ? [...c, 255] : c, (y * img.w + x) * 4);
}

export const clear = (img, x, y) => set(img, x, y, [0, 0, 0, 0]);

export function crop(img, x, y, w, h) {
  const o = blank(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(o, i, j, get(img, x + i, y + j));
  return o;
}

/** Alpha-over blit. `flop` mirrors the source horizontally, `alpha` scales its opacity. */
export function blit(dst, src, x, y, { flop = false, alpha = 1 } = {}) {
  for (let j = 0; j < src.h; j++) for (let i = 0; i < src.w; i++) {
    const s = get(src, flop ? src.w - 1 - i : i, j);
    const a = (s[3] / 255) * alpha;
    if (!a) continue;
    const t = get(dst, x + i, y + j);
    set(dst, x + i, y + j, [0, 1, 2].map((k) => Math.round(s[k] * a + t[k] * (1 - a))).concat([Math.max(t[3], Math.round(255 * a))]));
  }
}

export function fill(img, x, y, w, h, c) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(img, x + i, y + j, c);
}

export const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 255];
export const toHex = (c) => "#" + c.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");

/** Grid art: rows of characters, `pal` maps a character to "#rrggbb"; any other character is transparent. */
export function grid(rows, pal) {
  const o = blank(Math.max(...rows.map((r) => r.length)), rows.length);
  rows.forEach((r, y) => [...r].forEach((ch, x) => { if (pal[ch]) set(o, x, y, hex(pal[ch])); }));
  return o;
}

/** Places images side by side (top-aligned) into one strip. */
export function hstrip(imgs, gap = 0) {
  const w = imgs.reduce((s, i) => s + i.w, 0) + gap * Math.max(0, imgs.length - 1);
  const o = blank(w, Math.max(...imgs.map((i) => i.h)));
  let x = 0;
  for (const i of imgs) { blit(o, i, x, 0); x += i.w + gap; }
  return o;
}

/** Distinct opaque colours as "#rrggbb" strings. */
export function colours(img) {
  const s = new Set();
  for (let i = 0; i < img.w * img.h; i++) if (img.d[i * 4 + 3]) s.add(toHex(Array.from(img.d.subarray(i * 4, i * 4 + 3))));
  return s;
}

export const same = (a, b) => a.w === b.w && a.h === b.h && Buffer.compare(Buffer.from(a.d), Buffer.from(b.d)) === 0;
