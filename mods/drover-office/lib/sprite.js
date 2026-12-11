// Sprite elements for the office (spec 6): sheet crops, art images and fills, all from the baked sets in art/sN.
// Every position here is logical px; callers convert room-local art px with px(art, S).
// A file in art/sN holds 2·N device px per art px and is drawn at N logical px per art px, so it stays crisp.

import { div, image } from "gpui-kit";

export const ART_DIR = "mods/drover-office/art";
/** Frame box of a cast sheet, sleep strip and shadow (art px). */
export const FRAME_PX = 32;
/** Frames per cast sheet; sleep.png has one per cast member. */
export const SHEET_FRAMES = 16;
export const SLEEP_FRAMES = 12;

/** Path of a baked file at draw scale S (1..3). */
export const artPath = (S, file) => `${ART_DIR}/s${S}/${file}`;

/** An art image at its natural size for scale S, placed at logical (x, y). */
export function artImage(S, file, x, y, w, h) {
  return image(artPath(S, file)).absolute().left(x).top(y).w(w * S).h(h * S);
}

/** A flat colour rectangle (logical px). */
export function fill(x, y, w, h, color) {
  return div().absolute().left(x).top(y).w(w).h(h).bg(color);
}

/**
 * The frame strip image inside a crop box: frame `frame` of a strip with `frames` frames of fw × fh art px.
 * The image is absolute inside its box; the box clips it.
 */
export function strip(S, file, fw, fh, frames, frame) {
  return image(artPath(S, file)).absolute().top(0).left(-fw * S * frame).w(fw * frames * S).h(fh * S);
}

/**
 * A positioned crop box (one sprite). `w`/`h` are logical px; `h` may be shorter than the frame to clip it
 * (a sitter is cut at the desk's chair line). `dur` is the left/top transition in ms; pass it only for walkers,
 * whose target moves: the transition is then declared on every render (spec 6).
 */
export function box({ id, x, y, w, h, dur = null, opacity = null, fade = null }) {
  let el = div().id(id).absolute().left(x).top(y).w(w).h(h).overflow_hidden();
  if (dur != null) el = el.transition("left", { duration: dur, easing: "linear" }).transition("top", { duration: dur, easing: "linear" });
  if (fade != null) el = el.transition("opacity", { duration: fade, easing: "ease-out" });
  if (opacity != null && opacity !== 1) el = el.opacity(opacity);
  return el;
}

/** A cast frame (32 × 32 art px) with its floor shadow, for standing and walking characters. */
export function castFrame(S, sheet, frame, { shadow = true } = {}) {
  const out = [];
  if (shadow) out.push(image(artPath(S, "shadow.png")).absolute().left(0).top(0).w(FRAME_PX * S).h(FRAME_PX * S).opacity(0.5));
  out.push(strip(S, sheet, FRAME_PX, FRAME_PX, SHEET_FRAMES, frame));
  return out;
}
