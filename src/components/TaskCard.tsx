import { useEffect, useState } from "react";
import { ChevronDown, Target } from "lucide-react";
import { otherTestsUse } from "../content/otherTests";
import type { Exercise } from "../content/types";
import { describeEvents } from "../grader/window";
import Markdown from "./Markdown";
import InputText from "./InputText";
import { GivenFileView } from "./AssetImage";
import { FileName } from "./Results";
import { WindowFigure } from "./WindowView";
import { useT } from "../i18n";

/** Whether the example (what the check runs and the expected output) is folded on wide screens: "open" or "folded". */
const EXAMPLE_KEY = "kotlin-arena-task-example";

function readFolded(): boolean {
  try {
    return localStorage.getItem(EXAMPLE_KEY) !== "open";
  } catch {
    return true;
  }
}

/**
 * What the challenge asks for, set apart from the lesson so it's obvious: the task, then the exact
 * output the program must print, with the input it gets, and the files it must write.
 */
export default function TaskCard({ ex, task, index, total, label }: { ex: Exercise; task: string; index: number; total: number; label?: string }) {
  const T = useT();
  label ??= T("task_label_default");
  // Touch screens pick answers from each field's options instead of typing them.
  const [coarse, setCoarse] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const onChange = (e: MediaQueryListEvent) => setCoarse(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  // Tests that run the learner's JUnit tests on versions of the program.
  const junitTests = ex.tests.filter((t) => t.junit);
  const hiddenBuggy = junitTests.filter((t) => t.hidden && t.outcome === "fail").length;
  const hiddenPassing = junitTests.filter((t) => t.hidden && t.outcome !== "fail").length;
  // A "What does it print?" challenge must not show its answer. A challenge with a window shows the
  // first visible test with clicks and typing (events), and one whose program writes files the first
  // visible test that checks them (scripts/build-content.mjs checkTaskOutput picks the same).
  const shown = ex.kind === "predict" ? undefined : (ex.tests.find((t) => !t.hidden && t.events) ?? ex.tests.find((t) => !t.hidden && t.writes) ?? ex.tests.find((t) => !t.hidden && t.expect));
  const others = ex.tests.filter((t) => t !== shown);
  const moreTests = others.length;
  const hiddenCount = others.filter((t) => t.hidden).length;
  // What they use instead: "other input", "other command-line arguments", "other things the user does"...
  const what = otherTestsUse(shown, others);
  const whatT = what
    .split(" or ")
    .map((part) =>
      part === "input" ? T("task_use_input")
      : part === "files" ? T("task_use_files")
      : part === "calls" ? T("task_use_calls")
      : part === "command-line arguments" ? T("task_use_args")
      : part === "things the user does" ? T("task_use_events")
      : part)
    .join(T("task_use_or"));
  // The expected output (and the check's code) get boxes of their own below, so copies in the task text are dropped.
  const text = shown?.expect ? withoutBlock(task, shown.expect, shown.call) : task;
  // On wide screens the example starts folded, so the editor below gets the room (issue #27). The
  // choice is remembered. Narrow screens scroll the whole page, so there it's always shown.
  const [folded, setFolded] = useState(readFolded);
  const toggle = () => {
    setFolded(!folded);
    try {
      localStorage.setItem(EXAMPLE_KEY, folded ? "open" : "folded");
    } catch {
      // Private mode: the choice holds until the page is left.
    }
  };
  const onlyOutput = shown && !shown.call && !shown.stdin && !shown.args?.length && !shown.events && !shown.files && shown.outline == null && !shown.writes;
  const example = onlyOutput ? T("task_expected_output") : T("task_example_and_output");
  return (
    <section className="task-card" aria-labelledby="task-h">
      <div className="task-head">
        <h2 id="task-h" className="task-title" tabIndex={-1}>
          <Target className="icon" aria-hidden="true" /> {T("task_your_task")}
        </h2>
        {total > 1 && (
          <span className="task-count">
            {T("task_count", { label, n: index + 1, m: total })}
          </span>
        )}
      </div>
      <Markdown text={text} className="task-body" />
      {junitTests.length > 0 && (
        <div className="task-expect">
          <div className="lbl">{junitTests.some((t) => t.outcome === "fail") ? T("task_check_runs_yours") : T("task_check_runs_given")}</div>
          <ul className="task-versions">
            {junitTests
              .filter((t) => !t.hidden)
              .map((t, i) => (
                <li key={i}>
                  {t.name}: <strong>{t.outcome === "fail" ? T("task_at_least_one_fails") : T("task_every_test_passes")}</strong>
                </li>
              ))}
          </ul>
          {hiddenBuggy > 0 && (
            <p className="task-note">
              {T(hiddenBuggy === 1 ? "task_hidden_buggy_1" : "task_hidden_buggy_n", { n: hiddenBuggy })}
            </p>
          )}
          {hiddenPassing > 0 && (
            <p className="task-note">
              {T(hiddenPassing === 1 ? "task_hidden_passing_1" : "task_hidden_passing_n", { n: hiddenPassing })}
            </p>
          )}
        </div>
      )}
      {ex.kind === "fill" && (
        <p className="task-note">{coarse ? T("task_tap_field") : T("task_type_blanks")}</p>
      )}
      {ex.kind === "predict" && <p className="task-note">{T("task_predict_note")}</p>}
      {shown && (
        <div className="task-expect" data-folded={folded || undefined}>
          <button type="button" className="linkish task-fold" aria-expanded={!folded} aria-controls="task-io" onClick={toggle}>
            <ChevronDown className="icon" aria-hidden="true" /> {folded ? T("task_show") : T("task_hide")} {example}
          </button>
          <div id="task-io" className={"task-io" + (shown.stdin || shown.call || shown.files || shown.events || shown.args ? " two" : "")}>
            {shown.call ? (
              <div>
                <div className="lbl">{T("task_check_runs")}</div>
                <pre className="console tiny" tabIndex={0}>
                  {shown.call.replace(/\n$/, "")}
                </pre>
              </div>
            ) : null}
            {shown.stdin ? (
              <div>
                <div className="lbl">{T("task_input")}</div>
                <pre className="console tiny" tabIndex={0}>
                  <InputText text={shown.stdin} />
                </pre>
              </div>
            ) : null}
            {shown.args?.length ? (
              <div>
                <div className="lbl">{T("task_args")}</div>
                <pre className="console tiny" tabIndex={0}>
                  {shown.args.map((a) => (/[\s"]/.test(a) || a === "" ? JSON.stringify(a) : a)).join(" ")}
                </pre>
              </div>
            ) : null}
            {shown.events ? (
              <div>
                <div className="lbl">{T("task_what_user_does")}</div>
                <p className="task-events">{describeEvents(shown.events)}</p>
              </div>
            ) : null}
            {Object.entries(shown.files ?? {}).map(([name, value]) => (
              <div key={name}>
                <div className="lbl">
                  {typeof value === "string" ? T("task_the_file") : T("task_the_image")} <FileName name={name} />
                </div>
                <GivenFileView value={value} />
              </div>
            ))}
            <div>
              <div className="lbl">{T("task_expected")}</div>
              <pre className="console task-output" tabIndex={0}>
                {shown.expect || <em className="muted">{T("task_nothing")}</em>}
              </pre>
              {shown.outline != null && (
                <div>
                  <div className="lbl">{T("task_window_look")}</div>
                  <WindowFigure window={shown.window ?? null} outline={shown.outline} />
                </div>
              )}
              {Object.entries(shown.writes ?? {}).map(([name, text]) => (
                <div key={name}>
                  <div className="lbl">
                    {T("task_the_file")} <FileName name={name} /> {T("task_file_after_run")}
                  </div>
                  <pre className="console tiny" tabIndex={0}>
                    {text.replace(/\n$/, "") || <em className="muted">{T("task_empty")}</em>}
                  </pre>
                </div>
              ))}
            </div>
          </div>
          {moreTests > 0 && (
            <p className="task-note">
              {hiddenCount === moreTests
                ? T("task_more_hidden", { n: moreTests, test_tests: T(moreTests === 1 ? "task_one" : "task_many"), what: whatT })
                : hiddenCount
                  ? T("task_more_some_hidden", { n: moreTests, test_tests: T(moreTests === 1 ? "task_one" : "task_many"), what: whatT })
                  : T("task_more_visible", { n: moreTests, test_tests: T(moreTests === 1 ? "task_one" : "task_many"), what: whatT })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

const norm = (s: string) => s.replace(/[ \t]+$/gm, "").trim();

/** The task without fenced blocks that only repeat the expected output or the check's code, which the boxes below show. */
function withoutBlock(task: string, expect: string, call?: string): string {
  if (call) {
    // "The check runs: <code> and expects: <output>", both shown again below.
    const both = task.replace(/The check runs:\s*\n^```[^\n]*\n([\s\S]*?)^```[ \t]*\n\s*and expects:\s*\n^```[^\n]*\n([\s\S]*?)^```[ \t]*$/m, (m, code: string, body: string) =>
      norm(code) === norm(call) && norm(body) === norm(expect) ? "The code the check runs and the output it expects are shown below." : m,
    );
    if (both !== task) return both.trimEnd() + "\n";
  }
  const out = task.replace(/(:?)\s*\n^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm, (m, colon: string, body: string) => (norm(body) === norm(expect) ? (colon ? ": see the expected output below." : "") : m));
  return out === task ? task : out.trimEnd() + "\n";
}
