// Who each character looks like (spec 5, D5): a fixed cast of 12 MetroCity characters recoloured to the office
// palette, picked by a hash of the character's key. Within one room no two visible characters share a cast member:
// the hash is probed linearly over the members already used. The program shows as the monitor bezel and the mug,
// never as the character. Pure, imports nothing, so the engine and node:test load it the same way.

/** Cast members baked by dev/office-art/bake.mjs: cast-00.png .. cast-11.png per draw scale. */
export const CAST_SIZE = 12;

/** One sheet is a single row of 16 frames of 32x32 art px (spec 4). */
export const FRAME_SIZE = 32;
export const SHEET_FRAMES = 16;
/** Where the feet are inside a frame, and the visible body box (spec 3). */
export const FEET = Object.freeze({ x: 16, y: 31 });
export const BODY = Object.freeze({ x: 9, y: 3, w: 14, h: 28 });

/** Frame indices in a cast sheet (spec 4). Lists are animation cycles; numbers are still frames. */
export const FRAME = Object.freeze({
  type: Object.freeze([0, 1]),
  stand: 2,
  handup: 3,
  cheer: 4,
  slump: 5,
  walkR: Object.freeze([6, 7, 8, 9]),
  walkL: Object.freeze([10, 11, 12, 13]),
  walkF: Object.freeze([14, 15]),
});

/** FNV-1a over UTF-16 code units, as an unsigned 32-bit number. */
export function fnv1a(s) {
  let h = 0x811c9dc5;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Ticker phase of a character (0 or 1), so typists in a room don't type in step. */
export const phaseOf = (key) => fnv1a(key) % 2;

/**
 * The cast member for `key`: hash % 12, then the next free one when `used` (a Set of members) already holds it.
 * With all 12 taken the hash's own member is returned: a duplicate is then unavoidable.
 * @param {string} key @param {Set<number>} [used]
 */
export function castFor(key, used = new Set()) {
  const start = fnv1a(key) % CAST_SIZE;
  for (let i = 0; i < CAST_SIZE; i++) {
    const c = (start + i) % CAST_SIZE;
    if (!used.has(c)) return c;
  }
  return start;
}

/**
 * Cast members for one room's characters, probed in the order given. Pass seat order so a character keeps its
 * member while others come and go (a newcomer can only take a member nobody holds).
 * Sub-agents are left out by the caller: they wear their parent's member (subCast).
 * @param {string[]} keys @returns {Map<string, number>}
 */
export function castRoom(keys) {
  const used = new Set();
  const out = new Map();
  for (const k of keys) {
    if (out.has(k)) continue;
    const c = castFor(k, used);
    used.add(c);
    out.set(k, c);
  }
  return out;
}

/** A sub-agent wears its parent's member; without a known parent, its own hash. */
export const subCast = (castByKey, parentKey, ownKey) => castByKey.get(parentKey) ?? fnv1a(ownKey) % CAST_SIZE;

/** Sheet file of a cast member: "cast-07.png". */
export const sheetFor = (member) => `cast-${String(member).padStart(2, "0")}.png`;

/** Program identity colours: monitor bezel and mug tint (spec 5). */
export const SHIRT_BY = Object.freeze({
  claude: "#d97757",
  codex: "#2f3640",
  pi: "#7a5cff",
  opencode: "#e0b000",
  other: "#7f8c8d",
});

const PROGRAM_ALIAS = { "claude-code": "claude", claude: "claude", codex: "codex", pi: "pi", opencode: "opencode" };

/** Which program identity an agent shows: its reported app first (OSC 7501), else the program table's key. */
export const programOf = (app, programKey) => PROGRAM_ALIAS[app] ?? PROGRAM_ALIAS[programKey] ?? "other";

/** Bezel/mug colour for an agent. */
export const colorFor = (app, programKey) => SHIRT_BY[programOf(app, programKey)];

/** Mug sprite file for a program identity: "mug-claude.png". */
export const mugFor = (program) => `mug-${SHIRT_BY[program] ? program : "other"}.png`;

/**
 * Sheet frame for an animation at ticker step `fi` (0..3). `phase` offsets two-frame cycles per character.
 * anim: "type" | "cheer" | "robot" | "walkR" | "walkL" | "walkF" | a still frame name.
 * Robots have their own sheet (robot.png, 2 frames); this returns 0/1 for them.
 */
export function frameAt(anim, fi = 0, phase = 0) {
  const t = (fi + phase) >>> 0;
  if (anim === "type") return FRAME.type[t % 2];
  if (anim === "cheer") return t % 2 ? FRAME.stand : FRAME.cheer;
  if (anim === "robot") return t % 2;
  if (anim === "walkR" || anim === "walkL") return FRAME[anim][t % 4];
  if (anim === "walkF") return FRAME.walkF[t % 2];
  const still = FRAME[anim];
  if (typeof still === "number") return still;
  return FRAME.stand;
}
