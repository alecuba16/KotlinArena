import { useEffect, useMemo, useRef, useState } from "react";
import { outputBankTokens } from "./tokens";
import { useT } from "../i18n";

type Props = {
  /** A predict-the-output answer, tokenized into tappable pieces. */
  output: string;
  /** Stable per-exercise key so the token order doesn't jump between renders. */
  bankKey: string;
  /** Where a tap goes: append the token to the answer. */
  onToken: (token: string) => void;
  /** Remove the last thing added. */
  onUndo: () => void;
  disabled?: boolean;
  /** Label shown above the buttons. */
  label?: string;
};

/**
 * Tappable pieces of a predict-the-output answer (plus same-shaped distractors, shuffled).
 * Taps build the answer without a keyboard; used by predict reps.
 */
export default function WordBank({ output, bankKey, onToken, onUndo, disabled, label }: Props) {
  const T = useT();
  const tokens = useMemo(() => outputBankTokens(output, bankKey), [output, bankKey]);
  const last = useRef<HTMLButtonElement | null>(null);
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  const tap = (token: string) => {
    if (disabled) return;
    onToken(token);
    // A quick pulse so the learner sees the tap landed even while the phone keyboard is closed.
    setFlash(true);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(false), 180);
  };

  return (
    <div className={"wordbank" + (flash ? " wordbank-flash" : "")} role="group" aria-label={label ?? T("wb_answer_tokens")}>
      {label != null && <span className="wordbank-label">{label}</span>}
      {tokens.map((t) => (
        <button key={t} type="button" className="wordtoken" disabled={disabled} aria-label={T("wb_use", { t: t === "\n" ? T("wb_a_line_break") : t })} onClick={() => tap(t)}>
          {t === "\n" ? "⏎ line" : t}
        </button>
      ))}
      <button
        type="button"
        className="wordtoken wordtoken-undo"
        disabled={disabled}
        aria-label={T("wb_undo_aria")}
        ref={last}
        onClick={() => {
          if (!disabled) onUndo();
        }}
      >
        ⌫ {T("wb_undo")}
      </button>
    </div>
  );
}