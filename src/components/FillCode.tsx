import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { parseTemplate } from "../grader/assemble.js";
import { useT } from "../i18n";
import { codePieces, type CodePiece } from "./code-lines";
import { codeLines, highlight } from "./highlight";
import { blankOptions } from "./tokens";

type Props = {
  template: string;
  values: string[];
  onChange: (values: string[]) => void;
  onSubmit?: () => void;
  wrong?: boolean[];
  autoFocus?: boolean;
  /** Drills: long lines wrap on a phone (see CodeView), and a blank is never wider than the code box. */
  wrap?: boolean;
  disabled?: boolean;
  /** Open text (desktop) or tappable fields (touch); flips mid-session with the pointer. */
  fields?: boolean;
  /** Stable key for the per-field option order, e.g. the exercise id. */
  fieldKey?: string;
  /** Touch only: shown when `fields` is on, switches the fields to plain text boxes. */
  onTypeMode?: () => void;
};

/**
 * Where each blank sits in the template: which line it's on and whether the blank is
 * that line's whole content. A blank is a "line" when nothing but whitespace surrounds
 * it on its line, otherwise a "field" inside a line of code.
 */
function blankLayout(template: string) {
  const { parts, blanks } = parseTemplate(template);
  let line = 1;
  return blanks.map((b, i) => {
    const before = parts[i];
    const after = parts[i + 1] ?? "";
    const lineNo = line + before.split("\n").length - 1;
    const blankLines = b.answer.split("\n").length - 1;
    const afterOnLine = after.slice(0, after.indexOf("\n") === -1 ? after.length : after.indexOf("\n"));
    const wholeLine =
      !/\S/.test(before.slice(before.lastIndexOf("\n") + 1)) &&
      !/\S/.test(afterOnLine);
    line += before.split("\n").length - 1 + blankLines;
    return { blank: b, line: lineNo, wholeLine };
  });
}

/** Read-only highlighted code with inline text boxes for each [[blank]] (desktop), or
 * tappable field/line placeholders with a per-field option row (touch). */
export default function FillCode({ template, values, onChange, onSubmit, wrong = [], autoFocus, wrap = false, disabled, fields = false, fieldKey, onTypeMode }: Props) {
  const T = useT();
  const { parts, blanks } = parseTemplate(template) as { parts: string[]; blanks: { answer: string }[] };
  const layout = useMemo(() => blankLayout(template), [template]);
  const fieldNo = useMemo(() => {
    // field1, field2... in code order; whole-line blanks keep their own line1, line2... count
    let f = 0;
    let l = 0;
    return layout.map((x) => (x.wholeLine ? `line${++l}` : `field${++f}`));
  }, [layout]);
  const [active, setActive] = useState<number | null>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const firstEl = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    // On a phone the keyboard covers the exercise; the fields make typing optional, so only desktop autofocuses.
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    if (autoFocus && !fields && !coarse) firstEl.current?.focus({ preventScroll: true });
  }, [template, autoFocus, fields]);

  // Keep the active blank within range when the template changes.
  useEffect(() => {
    if (active != null && active > blanks.length - 1) setActive(blanks.length ? 0 : null);
  }, [blanks.length, active]);

  // Deterministic per field, so a plain call (no memo) keeps the order stable.
  const options = (i: number) => blankOptions(blanks[i], (fieldKey ?? template.slice(0, 64)) + "#" + i);

  const pick = (i: number, token: string) => {
    const next = [...values];
    while (next.length < blanks.length) next.push("");
    next[i] = token;
    onChange(next);
    setActive(null);
  };

  const unpick = (i: number) => {
    const next = [...values];
    next[i] = "";
    onChange(next);
  };

  const textBlank = (i: number) => (
    <input
      ref={(el) => {
        inputs.current[i] = el;
        if (i === 0) firstEl.current = el;
      }}
      className={"blank" + (wrong[i] ? " blank-wrong" : "")}
      aria-label={T("fill_blank_aria", { n: i + 1, m: blanks.length })}
      aria-invalid={wrong[i] ? true : undefined}
      spellCheck={false}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      disabled={disabled}
      value={values[i] ?? ""}
      style={{ width: `${Math.max(3, (values[i] ?? "").length, blanks[i].answer.length) + 1.5}ch` }}
      onChange={(e) => {
        const next = [...values];
        while (next.length < blanks.length) next.push("");
        next[i] = e.target.value;
        onChange(next);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (e.ctrlKey || e.metaKey || i === blanks.length - 1) onSubmit?.();
        else (e.currentTarget.closest(".fillcode")?.querySelectorAll("input.blank")[i + 1] as HTMLInputElement | undefined)?.focus();
      }}
    />
  );

  const fieldBlank = (i: number) => (
    <button
      type="button"
      className={
        "fc-field" +
        (layout[i].wholeLine ? " fc-line" : "") +
        (wrong[i] ? " fc-field-wrong" : "") +
        (active === i ? " fc-field-open" : "")
      }
      aria-label={`${fieldNo[i]}: ${values[i] ? T("fill_field_change") : T("fill_field_pick")}`}
      aria-expanded={active === i}
      aria-invalid={wrong[i] ? true : undefined}
      disabled={disabled}
      onClick={() => setActive(active === i ? null : i)}
    >
      {values[i] || <span className="fc-label">{fieldNo[i]}</span>}
    </button>
  );

  const blankAt = (i: number) => (fields ? fieldBlank(i) : textBlank(i));

  const optionsRow =
    fields && active != null && !disabled ? (
      <div className="fc-options" role="group" aria-label={T("fill_options_for", { x: fieldNo[active] })}>
        {options(active).map((t) => (
          <button
            key={t}
            type="button"
            className={"fc-opt" + (t === values[active] ? " fc-opt-cur" : "")}
            onClick={() => pick(active, t)}
          >
            {t}
          </button>
        ))}
        {values[active] && (
          <button type="button" className="fc-opt fc-opt-undo" onClick={() => unpick(active)}>
            {T("fill_clear")}
          </button>
        )}
      </div>
    ) : null;

  if (wrap) {
    const pieces: CodePiece[] = parts.flatMap((p, i) => [...codePieces(p), ...(i < blanks.length ? [{ node: blankAt(i) }] : [])]);
    return (
      <div className="fillcode-box">
        <pre className="codeview fillcode wraps">{codeLines(pieces)}</pre>
        {optionsRow}
        {fields && onTypeMode && !disabled && (
          <button type="button" className="fc-typemode" onClick={onTypeMode}>
            {T("fill_type_instead")}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="fillcode-box">
      <pre className="codeview fillcode">
        {parts.map((p, i) => (
          <Fragment key={i}>
            {highlight(p, `p${i}-`)}
            {i < blanks.length && blankAt(i)}
          </Fragment>
        ))}
      </pre>
      {optionsRow}
      {fields && onTypeMode && !disabled && (
        <button type="button" className="fc-typemode" onClick={onTypeMode}>
          {T("fill_type_instead")}
        </button>
      )}
    </div>
  );
}