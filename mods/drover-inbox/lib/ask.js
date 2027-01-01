// The question an agent is stopped on, read from its terminal's screen, and the keys that answer it. Pure.
// Reads the numbered menus Claude Code and Codex draw. Anything it can't read whole is shown without answers.
const RULE = /^\s*[─━╌╍┄┅=]{10,}\s*$/;
// The dialog's own top border starts at column 0; what the agent wrote inside the dialog is indented.
const TOP = /^[─━]{10,}$/;
const OPTION = /^(\s*)([❯›>]\s*)?(\d)\.\s+(\S.*)$/;
const FOOTER = /\b(esc|enter|return)\b.{0,12}\bto\b/i;
// Checkboxes need several presses, and a preview beside the options mixes into their text.
const NOT_PLAIN = /^(\[.?\]|[☐☑☒✔✓◯◉○●])|[│┌└┐┘]/;
// Options that wait for typing next: answered in the terminal.
const TYPED = /^(type (something|your|here)|chat about|other\b|no, and tell|tell (claude|codex))/i;
// Choices that outlive this one question ("always allow", "don't ask again", a mode switch): given in the terminal,
// where the person reads the whole prompt. One click answers this question and nothing more.
const LASTING = /^yes,? (and|allow)\b|always allow|don['’]t ask|allow all|auto[- ]?(mode|accept)|bypass|\b(this|the) session\b|\btrust\b|all future|from now on|permanently|remember/i;
// An agent's own question always offers typing an answer. Any other menu asks for a permission, and there only these
// known one-time answers get a button: a label nobody has seen yet may grant more than it says.
const QUESTION = /^type (something|your|here)/i;
const ONCE = /^(yes|yes, proceed|no)(\s*\((y|n|p|esc|enter)\))?$/i;
// Characters that draw nothing or reorder the line, so the card could read differently from what the agent sent.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;
// An emoji followed by its "draw in color" mark is not hiding anything.
const EMOJI = /\p{Extended_Pictographic}\ufe0f/gu;
export const CONTEXT_MAX = 10, LINE_MAX = 400;

// {context, options: [{label, detail, typed, lasting}], at, plain, whole} or null when no menu is open at the end of the screen.
export function parseAsk(text) {
  const raw = String(text ?? "").replace(/\u00a0/g, " ").split("\n").map((l) => l.replace(/\r$/, ""));
  const lines = raw.map((l) => l.trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  let cursor = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (OPTION.exec(lines[i])?.[2]) { cursor = i; break; }
  if (cursor < 0) return null;
  let first = cursor;
  while (first >= 0 && OPTION.exec(lines[first])?.[3] !== "1") {
    if (RULE.test(lines[first])) return null;
    first--;
  }
  if (first < 0) return null;

  const options = [];
  let at = -1, footer = -1;
  for (let i = first; i < lines.length; i++) {
    const line = lines[i], m = OPTION.exec(line);
    if (m && Number(m[3]) === options.length + 1) {
      if (m[2]) { if (at >= 0) return null; at = options.length; }
      options.push({ label: m[4].trim(), detail: "", typed: TYPED.test(m[4]), lasting: false });
    } else if (FOOTER.test(line)) { footer = i; break; }
    else if (line && !RULE.test(line)) {
      if (!/^\s{3,}/.test(line)) return null;
      const o = options.at(-1);
      o.detail = `${o.detail} ${line.trim()}`.trim();
    }
  }
  const question = options.some((o) => QUESTION.test(o.label));
  for (const o of options) o.lasting = LASTING.test(`${o.label} ${o.detail}`) || (!question && (!ONCE.test(o.label) || Boolean(o.detail)));
  // The menu must be what the screen ends with: an old one scrolled up has the agent's prompt under it.
  if (options.length < 2 || at < 0 || footer < 0 || lines.slice(footer + 1).filter(Boolean).length > 1) return null;

  // What is asked: everything from the dialog's top rule down.
  let top = first - 1;
  while (top >= 0 && !TOP.test(lines[top])) top--;
  const body = lines.slice(top + 1, first).filter((l) => l.trim());
  const context = body.filter((l) => !RULE.test(l)).map((l) => l.trim());
  // "Do you trust this folder?" answered with a plain Yes lasts too. A command that only mentions such a word loses its Yes.
  if (!question && LASTING.test(context.join(" "))) for (const o of options) if (!/^no\b/i.test(o.label)) o.lasting = true;
  return {
    context, options, at,
    plain: !options.some((o) => NOT_PLAIN.test(o.label) || NOT_PLAIN.test(o.detail)) && !context.some((l) => /[│┌└┐┘]/.test(l))
      && !HIDDEN.test(raw.slice(top + 1, footer + 1).join("").replace(EMOJI, "")),
    // An answer is only offered for a question the card shows in full. A drawn line inside it may be part of a command,
    // put there to pass for the dialog's edge.
    whole: top >= 0 && !body.some((l) => /^\s*[─━=]{10,}$/.test(l)) && context.length > 0 && context.length <= CONTEXT_MAX && context.every((l) => l.length <= LINE_MAX),
  };
}

// The same question, whatever option its cursor is on.
export const askKey = (ask) => (ask ? JSON.stringify([ask.context, ask.options.map((o) => [o.label, o.detail])]) : null);

export const answerable = (ask) => Boolean(ask?.plain && ask.whole);

// Whether one click may choose this option.
export const clickable = (o) => Boolean(o && !o.typed && !o.lasting);

// The arrow presses from the cursor to option `to`.
export const movesTo = (ask, to) => Array(Math.abs(to - ask.at)).fill(to > ask.at ? "down" : "up");

// Answers `ask` with option `to`, only while that question is still on screen: read, move, read again, press Enter.
// Returns null when it was answered, else why not. read() gives the screen; keys(list) presses; pause() waits for a redraw.
export async function answerAsk(ask, to, { read, keys, pause }) {
  const want = askKey(ask), option = ask.options[to];
  if (!answerable(ask) || !clickable(option)) return "Answer this one in the terminal";
  let now = parseAsk(await read());
  if (askKey(now) !== want) return "The question changed";
  const moves = movesTo(now, to);
  if (moves.length) await keys(moves);
  for (let i = 0; i < 8; i++) {
    if (moves.length) await pause();
    now = parseAsk(await read());
    if (askKey(now) !== want) return "The question changed";
    if (now.at === to) { await keys(["enter"]); return null; }
    if (!moves.length) break;
  }
  return "The choice didn't move. Answer in the terminal";
}
