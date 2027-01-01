// What a blocked agent asks, on its card, with a button per option. Only a click here answers: nothing is chosen for the person.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { hc, exec, notify } from "herdr";
import { stop } from "./focus.js";
import { parseAsk, askKey, answerable, clickable, answerAsk } from "./lib/ask.js";
import { TYPE, mono, metaColor } from "./lib/panel-ui.js";

// A click this soon (ms) after a question came or changed was aimed at what was there before.
const SETTLE = 600;

async function screen(addr) {
  const r = await hc(["read", "--json", "--lines", "60", addr]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Couldn't read the terminal");
  return JSON.parse(r.stdout).text;
}

// The agent's own question: not one under it, whose screen is another terminal's.
export const asks = (a) => !a.mod && a.status === "blocked";

// Reads the question of every address in `addrs`, side by side, and forgets the rest. Each is drawn as it arrives, so a slow
// machine doesn't leave another card showing an old question.
export async function readAsks(view, addrs, cx) {
  for (const addr of [...view.asks.keys()]) if (!addrs.includes(addr) && !view.asks.get(addr).sending) { view.asks.delete(addr); cx.notify(); }
  await Promise.all(addrs.map(async (addr) => {
    const had = view.asks.get(addr);
    if (had?.sending) return;
    const ask = await screen(addr).then(parseAsk, () => null), key = askKey(ask);
    if (key === (had?.key ?? null) || view.asks.get(addr)?.sending) return;
    if (ask) view.asks.set(addr, { ask, key, sending: false }); else view.asks.delete(addr);
    view.asksAt = Date.now();
    cx.notify();
  }));
}

// `entry` is the question the clicked button was drawn for: a newer one isn't answered by that click.
async function send(view, a, entry, to, cx) {
  if (view.asks.get(a.address) !== entry || entry.sending || Date.now() - view.asksAt < SETTLE) return;
  entry.sending = true;
  cx.notify();
  const failed = await answerAsk(entry.ask, to, {
    read: () => screen(a.address),
    keys: async (list) => { const r = await hc(["keys", a.address, ...list]); if (r.code !== 0) throw new Error(r.stderr.trim()); },
    pause: () => exec("sleep", ["0.1"]),
  }).catch((e) => String(e?.message ?? e));
  // Answered or not, what's drawn is old: the next read says what's there now.
  view.asks.delete(a.address);
  view.asksAt = Date.now();
  if (failed) notify({ title: "Not answered", body: failed, level: "error" });
  cx.notify();
}

export function askBlock(view, t, a) {
  const entry = asks(a) && view.asks.get(a.address);
  if (!entry) return null;
  const { ask, sending } = entry, can = answerable(ask);
  const dim = metaColor(t, t.chrome);
  const option = (o, i) => {
    const id = `answer-${a.address}-${i}`;
    return stop(view, t, id, v_flex().id(id).w_full().px(8).py(4).rounded(6).border_1().border_color(t.border)
      .role("button").accessibility_label(`Answer: ${o.label}`).when(sending, (el) => el.disabled(true).opacity(0.6))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(!sending, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { cx.stop_propagation(); cx.spawn((cx) => send(view, a, entry, i, cx)); })
      .child(div().w_full().text_size(TYPE.sm).text_color(t.foreground).child(o.label))
      .when(Boolean(o.detail), (el) => el.child(div().w_full().text_size(TYPE.xs).text_color(dim).child(o.detail))));
  };
  const more = ask.options.some((o) => !clickable(o));
  return v_flex().id(`ask-${a.address}`).w_full().mt(6).gap(4)
    .child(mono(v_flex().w_full().gap(2).text_size(TYPE.xs).text_color(t.foreground)
      .children(ask.context.slice(0, can ? undefined : 4).map((l) => div().w_full().child(l)))))
    .when(can, (el) => el.children(ask.options.map((o, i) => (clickable(o) ? option(o, i) : null)).filter(Boolean)))
    .when(!can || more, (el) => el.child(h_flex().text_size(TYPE.xs).text_color(dim)
      .child(can ? "Open it for the other choices" : "Open it to answer")));
}
