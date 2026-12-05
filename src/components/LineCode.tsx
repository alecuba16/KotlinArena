// Tap-to-fill code editor for touch screens. The learner's code is diffed against the
// reference solution on every render: tokens that differ become tappable slots, lines
// whose shape changed become whole-line slots, and added or removed lines become chips.
// Picking an option replaces the text. The learner never opens the keyboard.
import { useEffect, useMemo, useRef, useState } from "react";
import { highlight } from "./highlight";
import { lineTokens, slotOptions, lineOptions } from "./tokens";
import { useT } from "../i18n";

type Props = {
  seed: string;
  solution: string;
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  lineKey: string;
  /** Called when the learner asks for the classic keyboard editor instead. */
  onTypeMode?: () => void;
};

type LineToken = ReturnType<typeof lineTokens>[number];

/** Token slot: a token index on a paired line whose current and solution texts differ. */
type TokSlot = { kind: "tok"; line: number; index: number; solText: string };
/** Line slot: a paired line whose token counts differ, so the whole line is one slot. */
type LineSlot = { kind: "line"; line: number; solLine: string };
/** Insert: a solution line with no partner in the learner's code. */
type InsSlot = { kind: "ins"; solLine: string; anchor: number };
/** Remove: a learner line with no partner in the solution. */
type RemSlot = { kind: "rem"; line: number };
type Slot = TokSlot | LineSlot | InsSlot | RemSlot;

/**
 * Longest-common-subsequence pairing of the learner's lines against the solution's, by
 * exact line text. Only unchanged lines pair; everything between pairs is a change hunk
 * that `hunkSlots` turns into slots. Pairing by equality (not similarity) keeps the
 * anchors stable: a solved slot never re-pairs elsewhere and jumps the UI around.
 */
function pairLines(a: string[], b: string[]): { ai: number; bi: number }[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const pairs: { ai: number; bi: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push({ ai: i, bi: j });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/**
 * The slot map for the current code. Unchanged lines (exact LCS pairs) render static.
 * Each change hunk between pairs aligns its learner lines and solution lines by
 * position: paired-by-position lines with the same token count yield token slots, ones
 * with different counts become whole-line slots, and any excess becomes insert or remove
 * chips. Solving a slot can shift the pairing, so the map is derived live from `value`.
 */
function slotMap(value: string, solution: string, key: string): { cur: string[]; slots: Slot[] } {
  const cur = value.split("\n");
  const sol = solution.split("\n");
  const pairs = pairLines(cur, sol);
  const slots: Slot[] = [];
  const tokOf = (l: string) => lineTokens(l, key);
  // Walk pairs; each gap between consecutive pairs (and before/after the ends) is a hunk.
  let prevA = -1;
  let prevB = -1;
  const hunk = (a0: number, a1: number, b0: number, b1: number) => {
    const aLines = [];
    for (let i = a0; i < a1; i++) aLines.push({ line: i, toks: tokOf(cur[i]) });
    const bLines = [];
    for (let j = b0; j < b1; j++) bLines.push({ line: j, toks: tokOf(sol[j]) });
    const overlap = Math.min(aLines.length, bLines.length);
    for (let k = 0; k < overlap; k++) {
      const a = aLines[k];
      const b = bLines[k];
      if (a.toks.length === b.toks.length) {
        for (let ti = 0; ti < a.toks.length; ti++) {
          if (a.toks[ti].text !== b.toks[ti].text) {
            slots.push({ kind: "tok", line: a.line, index: ti, solText: b.toks[ti].text });
          }
        }
      } else {
        slots.push({ kind: "line", line: a.line, solLine: sol[b.line] });
      }
    }
    for (let k = overlap; k < bLines.length; k++) {
      // Anchor inserts after the last learner line the hunk covers, or the pair before it.
      slots.push({ kind: "ins", solLine: sol[bLines[k].line], anchor: a1 - 1 > prevA ? a1 - 1 : Math.max(prevA, 0) });
    }
    for (let k = overlap; k < aLines.length; k++) {
      slots.push({ kind: "rem", line: aLines[k].line });
    }
  };
  for (const { ai, bi } of pairs) {
    hunk(prevA + 1, ai, prevB + 1, bi);
    prevA = ai;
    prevB = bi;
  }
  hunk(prevA + 1, cur.length, prevB + 1, sol.length);
  return { cur, slots };
}

/** Join a line back with token `index` replaced by `text`, preserving all whitespace. */
function joinAt(toks: LineToken[], index: number, text: string): string {
  return toks.map((t, i) => (i === index ? t.ws + text : t.ws + t.text)).join("");
}

export default function LineCode({ seed, solution, value, onChange, disabled = false, lineKey, onTypeMode }: Props) {
  const T = useT();
  const { cur, slots } = useMemo(() => slotMap(value, solution, lineKey), [value, solution, lineKey]);
  const seedLines = useMemo(() => seed.split("\n"), [seed]);
  const tokOf = useMemo(() => cur.map((l) => lineTokens(l, lineKey)), [cur, lineKey]);

  const [open, setOpen] = useState<number | null>(null); // index into `slots`
  const [announce, setAnnounce] = useState("");
  const slotRefs = useRef(new Map<string, HTMLButtonElement>());

  const total = slots.length;
  const solved = slots.filter((s) => {
    if (s.kind === "tok") return tokOf[s.line][s.index]?.text === s.solText;
    if (s.kind === "line") return cur[s.line] === s.solLine;
    return true; // ins/rem chips are actions, not states to reach
  }).length;

  // Live progress for screen readers, but only after a real pick: announcing the
  // starting count on mount would read as an action the learner never took.
  const prevSolved = useRef<number | null>(null);
  useEffect(() => {
    if (prevSolved.current !== null && prevSolved.current !== solved) {
      setAnnounce(solved === total ? T("lc_all_slots") : T("lc_filled", { n: solved, m: total }));
    }
    prevSolved.current = solved;
  }, [solved, total, T]);

  // A pick can shrink or reorder the slot list; drop the open row if its slot is gone
  // or solved, and keep focus on the chip the open slot still points at.
  useEffect(() => {
    if (open === null) return;
    const slot = slots[open];
    if (!slot || (slot.kind === "tok" && tokOf[slot.line][slot.index]?.text === slot.solText)) {
      setOpen(null);
      return;
    }
    if (slot.kind === "tok" || slot.kind === "line") slotRefs.current.get(`${slot.line}`)?.focus();
  }, [open, slots, tokOf]);

  const setLines = (next: string[]) => onChange(next.join("\n"));
  const setLine = (li: number, text: string) => setLines(cur.map((l, i) => (i === li ? text : l)));

  const pick = (i: number, text: string) => {
    const slot = slots[i];
    if (!slot) return;
    if (slot.kind === "tok") setLine(slot.line, joinAt(tokOf[slot.line], slot.index, text));
    else if (slot.kind === "line") setLine(slot.line, text);
    setOpen(null);
  };

  const insertLine = (s: InsSlot) => {
    setLines([...cur.slice(0, s.anchor + 1), s.solLine, ...cur.slice(s.anchor + 1)]);
    setOpen(null);
  };

  const removeLine = (li: number) => {
    setLines(cur.filter((_, i) => i !== li));
    setOpen(null);
  };

  const undoLine = (li: number) => {
    const seedLine = seedLines[li];
    if (seedLine === undefined) return;
    setLine(li, seedLine);
    setOpen(null);
  };

  // Escape closes the open option row.
  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open === null]);

  const openSlot = open !== null ? slots[open] : undefined;

  return (
    <div className="linecode">
      {cur.map((line, li) => {
        const toks = tokOf[li];
        const tokSlots = slots.filter((s): s is TokSlot => s.kind === "tok" && s.line === li);
        const lineSlot = slots.find((s): s is LineSlot => s.kind === "line" && s.line === li);
        const isRem = slots.some((s) => s.kind === "rem" && s.line === li);
        const insHere = slots.filter((s): s is InsSlot => s.kind === "ins" && s.anchor === li);
        const lineOpen =
          openSlot !== undefined && (openSlot.kind === "tok" || openSlot.kind === "line") && openSlot.line === li;
        const optionsOpen = lineOpen;
        return (
          <div key={li} className="lc-line">
            {lineSlot && !isRem ? (
              <button
                ref={(el) => {
                  if (el) slotRefs.current.set(`${li}`, el);
                  else slotRefs.current.delete(`${li}`);
                }}
                className={"lc-slot lc-slot-line" + (lineOpen ? " lc-slot-open" : "")}
                aria-pressed={lineOpen}
                aria-expanded={lineOpen}
                aria-label={T("lc_line_differs")}
                disabled={disabled}
                onClick={() => setOpen(lineOpen ? null : slots.indexOf(lineSlot))}
              >
                {line}
              </button>
            ) : (
              toks?.map((t, ti) => {
                const slot = tokSlots.find((s) => s.index === ti);
                if (!slot || disabled) {
                  return (
                    <span key={ti} className="lc-static">
                      {t.ws}
                      {highlight(t.text, `l${li}t${ti}`)}
                    </span>
                  );
                }
                const isOpen = openSlot === slot;
                const filled = t.text === slot.solText;
                return (
                  <button
                    key={ti}
                    ref={(el) => {
                      if (el) slotRefs.current.set(`${li}`, el);
                      else slotRefs.current.delete(`${li}`);
                    }}
                    className={"lc-slot" + (filled ? " lc-slot-filled" : "")}
                    data-tok={t.text}
                    aria-pressed={isOpen}
                    aria-expanded={isOpen}
                    aria-label={T("lc_slot_aria", { state: filled ? T("lc_slot_filled") : T("lc_slot_pick") })}
                    disabled={disabled}
                    onClick={() => setOpen(isOpen ? null : slots.indexOf(slot))}
                  >
                    {t.text}
                  </button>
                );
              })
            )}
            {isRem && !disabled && (
              <button className="lc-slot lc-slot-rem" aria-label={T("lc_remove_line_aria")} disabled={disabled} onClick={() => removeLine(li)}>
                {T("lc_remove_line")}
              </button>
            )}
            {insHere.map((s, k) => (
              <button key={`ins${k}`} className="lc-slot lc-slot-ins" aria-label={T("lc_add_line_aria", { code: s.solLine.trim() })} disabled={disabled} onClick={() => insertLine(s)}>
                <span className="lc-ins-plus" aria-hidden="true">+ </span>
                {s.solLine.trim()}
              </button>
            ))}
            {line !== seedLines[li] && !disabled && seedLines[li] !== undefined && (
              <button className="lc-undo" onClick={() => undoLine(li)} disabled={disabled}>
                {T("lc_undo")}
              </button>
            )}
            {optionsOpen && open !== null && (
              <div className="lc-options" role="group" aria-label={T("lc_token_options")}>
                {openSlot.kind === "tok"
                  ? slotOptions(tokOf[openSlot.line][openSlot.index].text, cur[openSlot.line], `${lineKey}:${openSlot.line}:${openSlot.index}`, openSlot.solText)
                      .filter((opt) => lineTokens(opt, lineKey).length === 1)
                      .map((opt, oi) => (
                        <button key={oi} className="lc-opt" role="option" aria-selected={opt === openSlot.solText} disabled={disabled} onClick={() => pick(open, opt)}>
                          {opt}
                        </button>
                      ))
                  : lineOptions(cur[openSlot.line], openSlot.solLine, `${lineKey}:L${openSlot.line}`).map((opt, oi) => (
                      <button key={oi} className="lc-opt lc-opt-line" role="option" aria-selected={opt === openSlot.solLine} disabled={disabled} onClick={() => pick(open, opt)}>
                        {opt}
                      </button>
                    ))}
              </div>
            )}
          </div>
        );
      })}
      {onTypeMode && (
        <button type="button" className="lc-typemode" onClick={onTypeMode}>
          {T("fill_type_instead")}
        </button>
      )}
      <p className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}