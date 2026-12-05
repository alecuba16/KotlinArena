// One Deathmatch rep per drill type, and the review card after a miss. Instant types are checked in
// the page; a boss rep is a real coding challenge, compiled and run by the Java engine.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Skull } from "lucide-react";
import type { Drill } from "../content/types";
import { getState, useStore } from "../state/store";
import { checkAnswer, topicTitle } from "./engine";
import { CodeView, lineNodes } from "../components/highlight";
import { codePieces, deepestIndent, indentOf } from "../components/code-lines";
import FillCode from "../components/FillCode";
import WordBank from "../components/WordBank";
import FilesEditor from "../components/FilesEditor";
import InputText from "../components/InputText";
import Results from "../components/Results";
import Markdown, { InlineMd } from "../components/Markdown";
import SymbolBar from "../components/SymbolBar";
import ReportLink from "../components/ReportLink";
import { DownloadCard, EngineErrorCard, UnsupportedCard, useEngineAutoload, useEngineStatus } from "../components/Engine";
import { engineSupported, setEngineModule } from "../engine/client";
import { grade, type GradeResult } from "../grader/grade";
import { fillTemplate } from "../grader/assemble.js";
import { usesJavaFX } from "../grader/javafx.js";
import { useT, tt } from "../i18n";

type Answer = (given: string, ok: boolean) => void;

/** Single-key shortcuts, unless turned off or the learner is typing. */
function useKeys(handler: (key: string) => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!getState().settings.keys || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.closest("input, textarea, select"))) return;
      handler(e.key);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });
}

function InputBlock({ stdin }: { stdin?: string }) {
  if (!stdin) return null;
  return (
    <div className="rep-io">
      <span className="lbl">input</span>
      <pre tabIndex={0} className="console tiny">
        <InputText text={stdin} />
      </pre>
    </div>
  );
}

export function Rep({ drill, onAnswer }: { drill: Drill; onAnswer: Answer }) {
  const box = useRef<HTMLDivElement>(null);
  const typed = drill.type === "predict" || drill.type === "boss";
  return (
    <div className={"rep rep-" + drill.type} data-drill={drill.id} ref={box}>
      <div className="rep-head">
        <span className={"rep-type type-" + drill.type}>{tt("rep_type_" + drill.type)}</span>
        <span className="rep-topic">{topicTitle(drill.topic)}</span>
      </div>
      {drill.type !== "boss" && (
        <h2 className="rep-prompt" tabIndex={-1} id="rep-prompt">
          <InlineMd text={drill.prompt} />
        </h2>
      )}
      {drill.type === "predict" && <PredictRep drill={drill} onAnswer={onAnswer} />}
      {drill.type === "fill" && <FillRep drill={drill} onAnswer={onAnswer} />}
      {drill.type === "bug" && <BugRep drill={drill} onAnswer={onAnswer} />}
      {drill.type === "compiles" && <CompilesRep drill={drill} onAnswer={onAnswer} />}
      {drill.type === "choice" && <ChoiceRep drill={drill} onAnswer={onAnswer} />}
      {drill.type === "boss" && <BossRep drill={drill} onAnswer={onAnswer} />}
      {typed && <SymbolBar container={box} />}
    </div>
  );
}

function PredictRep({ drill, onAnswer }: { drill: Drill; onAnswer: Answer }) {
  const T = useT();
  const [v, setV] = useState("");
  const lines = drill.answer.split("\n").length;
  const submit = () => v.trim() && onAnswer(v, checkAnswer(drill, v));
  // On a phone the keyboard covers the rep; only desktop gets the input focused up front.
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  return (
    <>
      <CodeView wrap code={drill.display} label={T("rep_the_code")} />
      <WordBank
        output={drill.answer}
        bankKey={drill.id}
        label={T("rep_tap_pieces")}
        onToken={(t: string) => setV((prev) => prev + t)}
        onUndo={() => setV((prev) => prev.replace(/(\n|\s)?[^\n]*$/, ""))}
      />
      <InputBlock stdin={drill.stdin} />
      <form
        className="rep-answer"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="visually-hidden" htmlFor="rep-input">
          {T("rep_what_it_prints")}{lines > 1 ? T("rep_lines_hint", { n: lines }) : ""}
        </label>
        <input id="rep-input" className="answer-input" autoFocus={!coarse} placeholder={lines > 1 ? T("rep_lines_ph", { n: lines }) : T("rep_what_it_prints")} value={v} onChange={(e) => setV(e.target.value)} spellCheck={false} autoCapitalize="off" autoComplete="off" autoCorrect="off" enterKeyHint="send" />
        <button type="submit" className="btn btn-primary">
          {T("rep_fire")} <kbd aria-hidden="true">↵</kbd>
        </button>
      </form>
      <p className="muted small">{T("rep_spaces_note")}</p>
    </>
  );
}

function FillRep({ drill, onAnswer }: { drill: Drill; onAnswer: Answer }) {
  const T = useT();
  const [v, setV] = useState<string[]>([""]);
  const submit = () => v[0].trim() && onAnswer(v[0], checkAnswer(drill, v[0]));
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  // On a phone the tappable fields are the default, but typing stays one tap away (per rep,
  // not saved: the next rep starts tappable again).
  const [typing, setTyping] = useState(false);
  return (
    <>
      <FillCode wrap template={drill.display} values={v} onChange={setV} onSubmit={submit} fields={coarse && !typing} onTypeMode={() => setTyping(true)} fieldKey={drill.id} autoFocus />
      {coarse && typing && (
        <button type="button" className="fc-typemode" onClick={() => setTyping(false)}>
          {T("rep_tap_fill")}
        </button>
      )}
      <InputBlock stdin={drill.stdin} />
      {drill.output && (
        <div className="rep-io">
          <span className="lbl">{T("rep_it_should_print")}</span>
          <pre tabIndex={0} className="console tiny">
            {drill.output}
          </pre>
        </div>
      )}
      <div className="rep-answer">
        <button type="button" className="btn btn-primary" onClick={submit}>
          {T("rep_fire")} <kbd aria-hidden="true">↵</kbd>
        </button>
      </div>
    </>
  );
}

function ChoiceRep({ drill, onAnswer }: { drill: Drill; onAnswer: Answer }) {
  const T = useT();
  const choices = drill.choices ?? [];
  // A new order for every showing, so the right answer isn't always in the same place.
  const order = useMemo(() => {
    const o = choices.map((_, i) => i);
    for (let i = o.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [o[i], o[j]] = [o[j], o[i]];
    }
    return o;
  }, [drill.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Answers are saved by the choice's own number, not its place on screen.
  const pick = (k: number) => onAnswer(String(order[k] + 1), checkAnswer(drill, String(order[k] + 1)));
  const keys = useStore((s) => s.settings.keys);
  useKeys((key) => {
    const n = "abcd".indexOf(key.toLowerCase());
    const k = n >= 0 ? n : parseInt(key, 10) - 1;
    if (k >= 0 && k < choices.length) pick(k);
  });
  return (
    <>
      {drill.display && <CodeView wrap code={drill.display} label="The code" />}
      <div className="choices" role="group" aria-label={T("rep_answers")}>
        {order.map((ci, k) => (
          <button type="button" key={ci} className="choice" data-choice={ci + 1} onClick={() => pick(k)}>
            <span className="choice-key" aria-hidden="true">
              {"ABCD"[k]}
            </span>
            <span>
              <InlineMd text={choices[ci]} />
            </span>
          </button>
        ))}
      </div>
      <p className="muted small">{keys ? T("rep_tap_or_press", { k: "ABCD"[choices.length - 1] }) : T("rep_tap_answer")}</p>
    </>
  );
}

/** A line of a bug drill: on a phone a long one wraps under its own start, as drill code does (see .bugline in styles.css). */
const BugCode = ({ line, deep }: { line: string; deep: number }) => <code style={{ "--indent": indentOf(line), "--deep": deep } as CSSProperties}>{lineNodes(codePieces(line))}</code>;

const pickableLine = (l: string) => l.trim() !== "" && !/^\/\/ inside (main|start):$/.test(l.trim()) && !/^[{}]\s*;?$/.test(l.trim());

function BugRep({ drill, onAnswer }: { drill: Drill; onAnswer: Answer }) {
  const T = useT();
  const lines = drill.display.split("\n");
  const pickable = lines.map(pickableLine);
  const deep = deepestIndent(lines);
  const pick = (n: number) => onAnswer(String(n), checkAnswer(drill, String(n)));
  const keys = useStore((s) => s.settings.keys);
  // Line numbers are typed: with 10 lines or more, "1" waits a moment for a second digit.
  const typedNo = useRef("");
  const wait = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(wait.current), []);
  useKeys((key) => {
    if (!/^[0-9]$/.test(key)) return;
    clearTimeout(wait.current);
    const n = parseInt(typedNo.current + key, 10);
    const go = () => {
      typedNo.current = "";
      if (n >= 1 && n <= lines.length && pickable[n - 1]) pick(n);
    };
    if (n * 10 <= lines.length) {
      typedNo.current += key;
      wait.current = setTimeout(go, 800);
    } else go();
  });
  return (
    <>
      {drill.output && (
        <div className="rep-io">
          <span className="lbl">{T("rep_it_should_print")}</span>
          <pre tabIndex={0} className="console tiny">
            {drill.output}
          </pre>
        </div>
      )}
      <InputBlock stdin={drill.stdin} />
      <div className="buglines" role="group" aria-label={T("rep_lines_of_code")}>
        {lines.map((l, i) =>
          pickable[i] ? (
            <button type="button" key={i} className="bugline" aria-label={T("rep_line_aria", { n: i + 1, line: l.trim() })} onClick={() => pick(i + 1)}>
              <span className="ln">{i + 1}</span>
              <BugCode line={l} deep={deep} />
            </button>
          ) : (
            <div key={i} className="bugline bugline-off">
              <span className="ln">{i + 1}</span>
              <BugCode line={l} deep={deep} />
            </div>
          ),
        )}
      </div>
      <p className="muted small">{keys ? T("rep_tap_or_number") : T("rep_tap_line")}</p>
    </>
  );
}

function CompilesRep({ drill, onAnswer }: { drill: Drill; onAnswer: Answer }) {
  const T = useT();
  const say = (a: "yes" | "no") => onAnswer(a, checkAnswer(drill, a));
  const keys = useStore((s) => s.settings.keys);
  useKeys((key) => {
    if (key === "y" || key === "Y") say("yes");
    if (key === "n" || key === "N") say("no");
  });
  return (
    <>
      <CodeView wrap code={drill.display} label={T("rep_the_code")} />
      <div className="yn">
        <button type="button" className="btn btn-yes" onClick={() => say("yes")}>
          {T("rep_compiles")} {keys && <kbd aria-hidden="true">Y</kbd>}
        </button>
        <button type="button" className="btn btn-no" onClick={() => say("no")}>
          {T("rep_compile_error")} {keys && <kbd aria-hidden="true">N</kbd>}
        </button>
      </div>
      <p className="muted small">{T("rep_statements_1")}{usesJavaFX([{ text: drill.display }]) ? T("rep_statements_fx") : T("rep_statements_main")}{T("rep_statements_2")}</p>
    </>
  );
}

function BossRep({ drill, onAnswer }: { drill: Drill; onAnswer: Answer }) {
  const T = useT();
  const ex = drill.exercise!;
  // A boss rep's engine follows its topic module's routing (minikotlin when its module is flipped).
  useEffect(() => setEngineModule(drill.topic || null), [drill.topic]);
  const [code, setCode] = useState(ex.seed);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GradeResult | null>(null);
  const [shots, setShots] = useState(3);
  const busyRef = useRef(false);
  // A check still running when the rep ends (after Give up, or leaving) must not answer for it.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const engine = useEngineStatus();
  const askFirst = useEngineAutoload();
  const unsupported = !engineSupported();
  const fire = async () => {
    if (busyRef.current || unsupported) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await grade(ex, code);
      if (!live.current) return;
      setResult(r);
      if (r.status === "pass") onAnswer("pass", true);
      else if (r.status !== "internal-error") {
        const left = shots - 1;
        setShots(left);
        if (left <= 0) onAnswer(code, false);
      }
    } finally {
      busyRef.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <>
      <h2 className="boss-banner" id="rep-prompt" tabIndex={-1}>
        <Skull className="icon" aria-hidden="true" /> {T("rep_boss_banner", { n: shots, shot_shots: T(shots === 1 ? "rep_shot" : "rep_shots") })}
      </h2>
      <Markdown text={drill.prompt} className="rep-task" wrapCode />
      {unsupported ? <UnsupportedCard /> : askFirst && <DownloadCard what={T("rep_dc_what")} now={T("rep_dc_now")} button={T("rep_fire")} />}
      {engine.state === "error" && !unsupported && <EngineErrorCard message={engine.message} />}
      <FilesEditor value={code} onChange={setCode} onRun={fire} diagnostics={result?.status === "compile-error" ? result.diagnostics : undefined} minHeight="12rem" label={T("rep_code_editor")} />
      <div className="actions">
        <button type="button" id="check" className="btn btn-primary" onClick={fire} disabled={unsupported} aria-busy={busy || undefined}>
          {busy ? (engine.state === "ready" ? T("rep_checking") : T("rep_starting_java")) : <>{T("rep_fire")} <kbd aria-hidden="true">Ctrl ↵</kbd></>}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => onAnswer("(gave up)", false)}>
          {T("rep_give_up")}
        </button>
      </div>
      {result && result.status !== "pass" && <Results result={result} />}
    </>
  );
}

// ---------------------------------------------------------------- review after a miss (or a solved Daily)
export function Death({ drill, given, title, sub, cleared = false, children }: { drill: Drill; given: string; title: string; sub: string; cleared?: boolean; children: ReactNode }) {
  const T = useT();
  const choice = (n: string) => drill.choices?.[parseInt(n, 10) - 1];
  return (
    <div className={cleared ? "death cleared" : "death"}>
      <h2 className="death-title" tabIndex={-1} id="death-title">
        {title}
      </h2>
      <p className="death-sub">{sub}</p>
      <div className="death-card">
        <div className="rep-head">
          <span className={"rep-type type-" + drill.type}>{tt("rep_type_" + drill.type)}</span>
          <span className="rep-topic">{topicTitle(drill.topic)}</span>
        </div>
        {drill.type === "boss" ? (
          <>
            <Markdown text={drill.prompt} className="rep-task" wrapCode />
            <div className="lbl">{T("rep_a_solution")}</div>
            <CodeView wrap code={drill.exercise!.solution} label={T("rep_a_solution")} />
          </>
        ) : drill.type === "bug" ? (
          <>
            <CodeView wrap code={drill.display.split("\n").map((l, i) => (String(i + 1) === drill.answer ? `${l}   // <- the bug` : l)).join("\n")} label={T("rep_code_bug_marked")} />
            <p className="answer-cmp">
              {given ? (
                <>
                  {T("rep_you_picked", { n: given })}{" "}
                </>
              ) : null}
              {T("rep_bug_is_on", { n: drill.answer })} <code>{drill.fix}</code>
            </p>
          </>
        ) : drill.type === "choice" ? (
          <>
            {drill.display && <CodeView wrap code={drill.display} label={T("rep_the_code")} />}
            <p className="muted">
              <InlineMd text={drill.prompt} />
            </p>
            <dl className="answer-cmp">
              {choice(given) && (
                <>
                  <dt>{T("rep_you_said")}</dt>
                  <dd>
                    <InlineMd text={choice(given)!} />
                  </dd>
                </>
              )}
              <dt>{T("rep_the_answer")}</dt>
              <dd className="good">
                <InlineMd text={choice(drill.answer) ?? ""} />
              </dd>
            </dl>
          </>
        ) : (
          <>
            <CodeView wrap code={drill.type === "fill" ? fillTemplate(drill.display, [drill.answer]) : drill.display} label={T("rep_the_code")} />
            {drill.stdin && <InputBlock stdin={drill.stdin} />}
            <dl className="answer-cmp">
              {given && (
                <>
                  <dt>{T("rep_you_said")}</dt>
                  <dd>
                    <code>{given}</code>
                  </dd>
                </>
              )}
              <dt>{T("rep_the_answer")}</dt>
              <dd>
                {drill.type === "compiles" ? (
                  <b className="good">{drill.answer === "yes" ? T("rep_it_compiles") : T("rep_compile_error")}</b>
                ) : drill.type === "predict" ? (
                  <pre tabIndex={0} className="console tiny good">
                    {drill.answer}
                  </pre>
                ) : (
                  <code className="good">{drill.answer}</code>
                )}
              </dd>
            </dl>
          </>
        )}
        {drill.why && (
          <div className="why">
            <Markdown text={drill.why} wrapCode />
          </div>
        )}
        <p className="report-row">
          <ReportLink info={() => ({ kind: T("rep_report_kind"), title: `${topicTitle(drill.topic)}: ${tt("rep_type_" + drill.type)}`, id: drill.id, code: drill.display || drill.exercise?.seed, result: given ? T("rep_i_answered", { given }) : T("rep_answered_earlier") })} />
        </p>
      </div>
      <div className="death-actions">{children}</div>
    </div>
  );
}
