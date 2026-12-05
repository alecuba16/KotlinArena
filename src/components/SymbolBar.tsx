import { useEffect, useRef, type RefObject } from "react";
import { tt } from "../i18n.ts";
import { EditorView } from "@codemirror/view";

// Keys that are slow to reach on a phone keyboard. `caret` is where the cursor ends up inside the
// inserted text (for pairs, between the two characters); `move` moves the cursor instead.
type Key = { label: string; text: string; name: string; caret?: number; move?: number };
const KEYS: Key[] = [
  { label: "println", text: "println()", name: "sym_println", caret: 8 },
  { label: "Tab", text: "    ", name: "sym_tab" },
  { label: "{ }", text: "{}", name: "sym_braces", caret: 1 },
  { label: "( )", text: "()", name: "sym_parens", caret: 1 },
  { label: '" "', text: '""', name: "sym_dquotes", caret: 1 },
  { label: ";", text: ";", name: "sym_semicolon" },
  { label: ".", text: ".", name: "sym_dot" },
  { label: "+", text: "+", name: "sym_plus" },
  { label: "=", text: "=", name: "sym_equals" },
  { label: "[ ]", text: "[]", name: "sym_square", caret: 1 },
  { label: "' '", text: "''", name: "sym_squotes", caret: 1 },
  { label: "<", text: "<", name: "sym_less" },
  { label: ">", text: ">", name: "sym_greater" },
  { label: "!", text: "!", name: "sym_excl" },
  { label: "&&", text: "&&", name: "sym_and" },
  { label: "||", text: "||", name: "sym_or" },
  { label: "%", text: "%", name: "sym_percent" },
  { label: "/", text: "/", name: "sym_slash" },
  { label: "*", text: "*", name: "sym_star" },
  { label: "->", text: "->", name: "sym_arrow" },
  { label: "::", text: "::", name: "sym_dcolon" },
  { label: "@", text: "@", name: "sym_at" },
  { label: "_", text: "_", name: "sym_underscore" },
  { label: "\\n", text: "\\n", name: "sym_newline" },
  { label: "←", text: "", name: "sym_left", move: -1 },
  { label: "→", text: "", name: "sym_right", move: 1 },
];

type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

function insert(target: Editable, key: Key) {
  const caret = key.caret ?? key.text.length;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    if (key.move) {
      const p = Math.max(0, Math.min(target.value.length, start + key.move));
      target.setSelectionRange(p, p);
    } else {
      // Set the value through the native setter so React sees the change.
      const value = target.value.slice(0, start) + key.text + target.value.slice(end);
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value")?.set;
      setter?.call(target, value);
      target.dispatchEvent(new Event("input", { bubbles: true }));
      target.setSelectionRange(start + caret, start + caret);
    }
    target.focus();
    return;
  }
  const view = EditorView.findFromDOM(target);
  if (!view) return;
  const { from, to } = view.state.selection.main;
  if (key.move) {
    const p = Math.max(0, Math.min(view.state.doc.length, from + key.move));
    view.dispatch({ selection: { anchor: p } });
  } else {
    view.dispatch({ changes: { from, to, insert: key.text }, selection: { anchor: from + caret }, scrollIntoView: true });
  }
  view.focus();
}

/**
 * A row of tap-to-insert symbols for touch screens. It types into whichever code editor or answer
 * box inside `container` was focused last.
 */
export default function SymbolBar({ container }: { container: RefObject<HTMLElement> }) {
  const last = useRef<Editable | null>(null);
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement && t.classList.contains("blank")) last.current = t;
      else if (t instanceof HTMLTextAreaElement) last.current = t;
      else if (t.closest?.(".cm-content")) last.current = t.closest(".cm-content") as HTMLElement;
    };
    el.addEventListener("focusin", onFocus);
    return () => el.removeEventListener("focusin", onFocus);
  }, [container]);

  const target = (): Editable | null => {
    if (last.current?.isConnected) return last.current;
    return (container.current?.querySelector(".cm-content, input.blank") as Editable | null) ?? null;
  };

  return (
    <div className="symbar" role="toolbar" aria-label={tt("sym_toolbar")}>
      {KEYS.map((k) => (
        <button
          key={k.name}
          type="button"
          className="symkey"
          aria-label={tt(k.name)}
          // Keep focus (and the phone keyboard) in the editor.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            const t = target();
            if (t) insert(t, k);
          }}
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}
