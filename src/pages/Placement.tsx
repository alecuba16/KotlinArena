// The placement quiz: one question per module, in course order. The first question missed shows
// where to start; the modules before it can be skipped, which also unlocks their drills.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, X } from "lucide-react";
import { moduleById, modules, modulePath, plan, stepPath } from "../content";
import { useDrills } from "../content/drills";
import type { PlacementQuestion } from "../content/types";
import { update, useStore } from "../state/store";
import { Rep } from "../practice/Reps";
import { useTitle } from "../lib/title";
import ExtraTag from "../components/ExtraTag";
import { useT } from "../i18n";

type Answer = { ok: boolean; given: string };

/** Where to start (null: past every written module) and which modules can be skipped. */
export function placementResult(questions: PlacementQuestion[], answers: Answer[]) {
  const order = modules.map((m) => m.id);
  const firstWrong = answers.findIndex((a) => !a.ok);
  const at = firstWrong >= 0 ? order.indexOf(questions[firstWrong].module) : order.indexOf(questions[questions.length - 1].module) + 1;
  return { start: modules[at] ?? null, skip: order.slice(0, at) };
}

export default function Placement() {
  const T = useT();
  useTitle(T("pl_title"));
  const set = useDrills();
  const placed = useStore((s) => s.placed);
  const [phase, setPhase] = useState<"intro" | "quiz" | "done">("intro");
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [applied, setApplied] = useState(false);
  const questions = set && set !== "error" ? set.placement : [];
  const first = modules[0];
  const i = answers.length;

  // An answer counts for the question it was given on: a second tap before the next question
  // shows is ignored instead of replacing an answer.
  const record = (index: number, a: Answer) => {
    setAnswers((prev) => (prev.length === index ? [...prev, a] : prev));
    requestAnimationFrame(() => document.getElementById("quiz-h")?.focus());
  };
  useEffect(() => {
    if (phase === "quiz" && questions.length && answers.length >= questions.length) setPhase("done");
  }, [answers.length, questions.length, phase]);

  if (set === undefined) return <Intro loading />;
  if (set === "error" || !questions.length)
    return (
      <div className="narrow">
        <h1>{T("pl_title")}</h1>
        <p className="banner banner-fail" role="alert">
          {T("pl_load_error")}
        </p>
      </div>
    );

  if (phase === "intro")
    return (
      <Intro count={questions.length}>
        <div className="actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setPhase("quiz")}>
            {T("pl_start")}
          </button>
          {first && (
            <Link className="btn btn-lg" to={stepPath(first, first.steps[0])}>
              {T("pl_im_new")}
            </Link>
          )}
        </div>
        {placed.length > 0 && (
          <p className="small">
            {T("pl_skipping", { n: placed.length, module_modules: T(placed.length === 1 ? "pl_module" : "pl_modules") })}{" "}
            <button type="button" className="linkish" onClick={() => update((s) => ({ ...s, placed: [], placedAt: Date.now() }))}>
              {T("pl_stop_skipping")}
            </button>
          </p>
        )}
      </Intro>
    );

  if (phase === "quiz" && i < questions.length) {
    const q = questions[i];
    return (
      <div className="narrow">
        <h1 className="h2" id="quiz-h" tabIndex={-1}>
          {T("pl_question_n", { n: i + 1, m: questions.length })}
        </h1>
        <div className="bar" aria-hidden="true">
          <div style={{ width: `${(i / questions.length) * 100}%` }} />
        </div>
        <p className="muted small">
          {T("pl_topic", { title: moduleById.get(q.module)?.title ?? "" })}
          <ExtraTag module={moduleById.get(q.module)} />
        </p>
        <Rep key={q.id} drill={q} onAnswer={(given, ok) => record(i, { ok, given })} />
        <div className="actions">
          <button type="button" className="btn btn-ghost" onClick={() => record(i, { ok: false, given: "(skipped)" })}>
            {T("pl_dont_know")}
          </button>
        </div>
      </div>
    );
  }

  const r = placementResult(questions, answers);
  const right = answers.filter((a) => a.ok).length;
  return (
    <div className="narrow">
      <div className="page-head">
        <h1 id="quiz-h" tabIndex={-1}>
          {T("pl_starting_point")}
        </h1>
        <p>
          {T("pl_you_got", { n: right, m: questions.length })}{" "}
          {r.start ? (
            <>
              {T("pl_start_at")} <b>{r.start.title}</b>
              <ExtraTag module={r.start} />
              {r.skip.length ? T("pl_skipping_before", { n: r.skip.length, module_modules: T(r.skip.length === 1 ? "pl_module" : "pl_modules") }) : "."}
            </>
          ) : (
            modules.length === plan.length
              ? T("pl_know_everything")
              : T("pl_know_so_far")
          )}
        </p>
      </div>
      <ol className="placement-results">
        {questions.map((q, k) => (
          <li key={q.id} className={answers[k]?.ok ? "ok" : "miss"}>
            <span className="res-icon">{answers[k]?.ok ? <Check className="icon" aria-hidden="true" /> : <X className="icon" aria-hidden="true" />}</span> {moduleById.get(q.module)?.title}
            <ExtraTag module={moduleById.get(q.module)} />
            <span className="visually-hidden">{answers[k]?.ok ? T("pl_colon_right") : T("pl_colon_missed")}</span>
          </li>
        ))}
      </ol>
      <div className="actions">
        {r.skip.length > 0 && !applied && (
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => {
              update((s) => ({ ...s, placed: [...new Set([...s.placed, ...r.skip])], placedAt: Date.now() }));
              setApplied(true);
            }}
          >
            {T("pl_skip_unlock", { n: r.skip.length, module_modules: T(r.skip.length === 1 ? "pl_module" : "pl_modules") })}
          </button>
        )}
        {r.start ? (
          <Link className={"btn btn-lg" + (applied || !r.skip.length ? " btn-primary" : "")} to={modulePath(r.start)}>
            {T("pl_go_to", { title: r.start.title })}
          </Link>
        ) : (
          <Link className={"btn btn-lg" + (applied ? " btn-primary" : "")} to="/deathmatch/">
            {T("pl_go_to_dm")}
          </Link>
        )}
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            setAnswers([]);
            setApplied(false);
            setPhase("quiz");
          }}
        >
          {T("pl_again")}
        </button>
      </div>
      <p role="status">{applied ? T("pl_done_status") : ""}</p>
    </div>
  );
}

function Intro({ count, loading, children }: { count?: number; loading?: boolean; children?: React.ReactNode }) {
  const T = useT();
  return (
    <div className="narrow">
      <div className="page-head">
        <h1>{T("pl_title")}</h1>
        <p>{T("pl_intro_1")}{loading ? T("pl_answer_few") : T("pl_answer_n", { n: count ?? 0 })}{T("pl_intro_2")}{modules.length === plan.length ? "" : T("pl_written_so_far")}{T("pl_intro_3")}</p>
        <p className="muted small">{T("pl_intro_take_time")}</p>
      </div>
      {loading ? <p className="muted">{T("pl_loading")}</p> : children}
    </div>
  );
}
