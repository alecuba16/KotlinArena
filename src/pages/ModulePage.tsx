import { useEffect } from "react";
import { ArrowRight, Check, ChevronRight } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { moduleById, modules, plan, prefetchModule, stepPath , moduleTitleSummary, stepTitle} from "../content";
import { useStore } from "../state/store";
import { challengeDone, moduleProgress } from "../state/derived";
import MoocCredit from "../components/MoocCredit";
import ExtraTag from "../components/ExtraTag";
import NotFound from "./NotFound";
import { useTitle } from "../lib/title";
import { finishedPart, isoDay, moduleFinished, recordDate } from "../lib/record";
import { useT, tt } from "../i18n";

/** The MOOC's last module (the end of Java Programming II): its page points on to the Pro Track. */
const COURSE_END = plan.filter((m) => m.course === "II").pop()?.id;

export default function ModulePage() {
  const T = useT();
  const { moduleId = "" } = useParams();
  const m = moduleById.get(moduleId);
  const s = useStore((x) => x);
  useTitle(m ? T("record_module_colon", { n: m.number, title: m.title }) : T("mod_not_found"));
  const next = m && (m.steps.find((st) => !s.steps[st.id]?.done) ?? m.steps[0]);
  // Fetch the step the main button opens, then the module's other steps, so opening one is instant.
  useEffect(() => (m && next ? prefetchModule(m.id, [next.slug]) : undefined), [m, next]);
  if (!m || !next) return <NotFound />;
  const pr = moduleProgress(s, m);
  const started = m.steps.some((st) => s.steps[st.id]);
  const fin = moduleFinished(s, m);
  const part = fin.done ? finishedPart(s, plan, modules, m.id) : null;
  return (
    <div className="module-page narrow">
      <nav className="crumbs" aria-label={T("nav_breadcrumb")}>
        <Link to="/learn/">{T("step_breadcrumb")}</Link> <ChevronRight className="icon" aria-hidden="true" /> <span>{tt("course_" + m.course)}{m.part != null ? T("mod_comma_part", { n: m.part }) : ""}</span>
      </nav>
      <div className="page-head">
        <div className="eyebrow">
          {T("mod_module_n", { n: m.number })}
          <ExtraTag module={m} />
        </div>
        <h1>{moduleTitleSummary(m).title}</h1>
        <p className="lead">{moduleTitleSummary(m).summary}</p>
        <p className="muted small">
          {T("mod_steps_3", { n: m.steps.length })} {T("learn_steps_done_aria", { n: pr.done, m: pr.total })}.
        </p>
        {fin.done && (
          <p className="record-link">
            <Check className="icon" aria-hidden="true" />
            <span>
              {T("mod_you_finished")}{fin.doneAt != null ? <> {T("proj_on")} <time dateTime={isoDay(fin.doneAt)}>{recordDate(fin.doneAt)}</time></> : null}
              {part != null ? T("mod_with_it_part", { n: part }) : ""}. <Link to="/record/">{T("step_see_record")}</Link>
            </span>
          </p>
        )}
        <p>
          <Link className="btn btn-primary" to={stepPath(m, next)}>
            {T(pr.done === pr.total ? "mod_review" : started ? "learn_continue" : "learn_start", { title: next.title })} <ArrowRight className="icon" aria-hidden="true" />
          </Link>
        </p>
      </div>
      <h2 className="h3">{T("mod_steps")}</h2>
      <ol className="steplist">
        {m.steps.map((st, i) => {
          const sp = s.steps[st.id];
          const n = [...Array(st.challenges).keys()].filter((k) => challengeDone(sp, k)).length;
          return (
            <li key={st.id} className={sp?.done ? "done" : ""}>
              <Link to={stepPath(m, st)}>
                <span className="step-check" aria-hidden="true">
                  {sp?.done ? <Check className="icon" /> : i + 1}
                </span>
                <span className="step-title">
                  {stepTitle(st)}
                  {sp?.done && <span className="visually-hidden">{T("step_done_paren")}</span>}
                </span>
                <span className="kind-tag">
                  {n}/{st.challenges}
                  <span className="visually-hidden">{T("mod_challenges_done")}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      {m.id === COURSE_END && (
        <section className="card course-end" aria-labelledby="course-end-h">
          <h2 id="course-end-h" className="h3">
            {T("mod_after_course")}
          </h2>
          <p>
            {T("mod_after_course_p")} <Link to="/pro/">{T("home_see_pro")}</Link>
          </p>
        </section>
      )}
      <MoocCredit module={m} />
    </div>
  );
}
