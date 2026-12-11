// node --test dev/scripts/leak-gate.test.mjs
// The art branch of the leak gate: baked PNGs skip the text scan, so they may hold image chunks only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gate, pngProblem } from "./leak-gate.mjs";
import { artPaths } from "./export.mjs";

const MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function chunk(type, data = Buffer.alloc(0)) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
}
const IHDR = chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 3, 0, 0, 0]));
const png = (...mid) => Buffer.concat([MAGIC, IHDR, chunk("PLTE", Buffer.alloc(3)), ...mid, chunk("IDAT", Buffer.alloc(10)), chunk("IEND")]);

// A text the RULES catch, put together so this file does not trip the gate itself.
const PRIVATE = ["/Us", "ers/", "some", "one/secret"].join("");

function repoWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leak-gate-"));
  for (const [rel, buf] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), buf);
  }
  return dir;
}
const run = (files, art = artPaths()) => {
  const dir = repoWith(files);
  try { return gate(dir, [], {}, [], art); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const A = "mods/drover-office/art/s1/";

test("pngProblem: image chunks only, IHDR first, nothing after IEND", () => {
  assert.equal(pngProblem(png()), null);
  assert.equal(pngProblem(png(chunk("tRNS", Buffer.alloc(1)))), null);
  assert.match(pngProblem(Buffer.from("not a png at all")), /not a PNG/);
  assert.match(pngProblem(png(chunk("tEXt", Buffer.from(`Comment\0${PRIVATE}`)))), /"tEXt" is not allowed/);
  assert.match(pngProblem(png(chunk("zTXt", Buffer.alloc(4)))), /"zTXt"/);
  assert.match(pngProblem(png(chunk("iTXt", Buffer.alloc(4)))), /"iTXt"/);
  assert.match(pngProblem(png(chunk("eXIf", Buffer.alloc(4)))), /"eXIf"/);
  assert.match(pngProblem(Buffer.concat([png(), Buffer.from(PRIVATE)])), /after IEND/);
  assert.match(pngProblem(Buffer.concat([MAGIC, chunk("IDAT"), IHDR, chunk("IEND")])), /start with IHDR/);
  assert.match(pngProblem(Buffer.concat([MAGIC, IHDR])), /no IEND/);
  const cut = png();
  assert.match(pngProblem(cut.subarray(0, cut.length - 6)), /runs past the end|no IEND/);
});

test("gate: clean art passes and counts as binary", () => {
  const r = run({ [`${A}a.png`]: png(), "README.md": "hello\n" });
  assert.deepEqual(r.hits, []);
  assert.equal(r.binary, 1);
});

test("gate: a non-PNG under art/ is a hit", () => {
  const r = run({ [`${A}a.png`]: Buffer.from(`${PRIVATE}\n`) });
  assert.equal(r.hits.length, 1);
  assert.match(r.hits[0], /art path is not a PNG file/);
});

test("gate: a PNG with a tEXt chunk, or bytes after IEND, is a hit", () => {
  const r = run({
    [`${A}t.png`]: png(chunk("tEXt", Buffer.from(`Author\0${PRIVATE}`))),
    [`${A}e.png`]: Buffer.concat([png(), Buffer.from(PRIVATE)]),
  });
  assert.equal(r.hits.length, 2, r.hits.join("\n"));
  assert.ok(r.hits.some((h) => h.includes("t.png") && h.includes("tEXt")));
  assert.ok(r.hits.some((h) => h.includes("e.png") && h.includes("after IEND")));
});

test("gate: art over the size cap is a hit", () => {
  const r = run({ [`${A}a.png`]: png(), [`${A}b.png`]: png() }, { ...artPaths(), cap: png().length + 1 });
  assert.equal(r.hits.length, 1);
  assert.match(r.hits[0], /over the .* byte cap/);
});

test("gate: the art allow-list covers the scale folders only", () => {
  const { match } = artPaths();
  for (const ok of ["s1/a.png", "s2/desk-front.png", "s3/cast-11.png"]) assert.ok(match.test(`mods/drover-office/art/${ok}`), ok);
  for (const no of ["a.png", "s4/a.png", "s1/x/a.png", "s1/a.png.txt", "../s1/a.png"]) assert.ok(!match.test(`mods/drover-office/art/${no}`), no);
  // A binary outside the list is the plain binary rule's hit.
  const r = run({ "mods/drover-office/art/extra/a.png": png() });
  assert.equal(r.hits.length, 1);
  assert.match(r.hits[0], /binary file outside the preview paths/);
});
