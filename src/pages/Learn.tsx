import { useEffect } from "react";
import { Check, Lock } from "lucide-react";
import { Link } from "react-router-dom";
import { moduleById, modulePath, modules, plan, planByCourse, projects, stepTitle, moduleTitleSummary, planTitle } from "../content";
import { useStore } from "../state/store";
import { moduleProgress, nextStep } from "../state/derived";
import { prefetchStep, stepPath } from "../content";
import { useTitle } from "../lib/title";
import { loadStepPage } from "./editorPages";
import ExtraTag from "../components/ExtraTag";
import { moduleFinished } from "../lib/record";
import type { PlannedModule } from "../content/types";
import type { State } from "../state/store";
import { useT, tt } from "../i18n";

/** Every module of a part is written and finished (the end of the part then links to the record). */
const partDone = (s: State, part: PlannedModule[]) =>
  part.every((pm) => {
    const m = moduleById.get(pm.id);
    return !!m && moduleFinished(s, m).done;
  });

const courseNote = (T: (k: string) => string, c: string) => T("learn_note_" + c);

export default function Learn() {
  const T = useT();
  useTitle(T("learn_title"));
  const s = useStore((x) => x);
  const next = nextStep(s);
  const courses = planByCourse();
  const allLive = modules.length === plan.length;
  const started = Object.keys(s.steps).length > 0;
  // Fetch the lesson the Continue button opens, so it shows at once.
  useEffect(() => (next ? prefetchStep(next.module.id, next.step.slug, loadStepPage) : undefined), [next?.module.id, next?.step.slug]);
  return (
    <div className="learn">
      <div className="page-head">
        <h1>{T("learn_h1")}</h1>
        <p className="muted">{T("learn_lead")}{allLive ? "" : T("learn_batches")}</p>
        {next && (
          <p className="actions">
            <Link className="btn btn-primary" to={stepPath(next.module, next.step)}>
              {T(started ? "learn_continue" : "learn_start", { title: stepTitle(next.step) })}
            </Link>
            {!started && (
              <Link className="btn" to="/placement/">
                {T("learn_know_java")}
              </Link>
            )}
          </p>
        )}
      </div>
      <section className="card learn-projects" aria-labelledby="projects-h">
        <h2 id="projects-h" className="h3">
          {T("footer_projects")}
        </h2>
        <p>
          {projects.length
            ? T(projects.length === 1 ? "learn_one_program" : "learn_n_programs", { n: projects.length })
            : T("learn_programs_way")}{" "}
          <Link to="/projects/">{T("home_see_projects")}</Link>
        </p>
      </section>
      <section className="card learn-projects" aria-labelledby="pro-h">
        <h2 id="pro-h" className="h3">
          {T("footer_pro")}
        </h2>
        <p>
          {T("learn_pro_p")} <Link to="/pro/">{T("home_see_pro")}</Link>
        </p>
      </section>
      <section className="card learn-projects" aria-labelledby="topics-h">
        <h2 id="topics-h" className="h3">
          {T("about_topics_link")}
        </h2>
        <p>
          {T("learn_topics_1")} <code>switch</code>, <code>HashMap</code>{T("learn_topics_2")} <Link to="/topics/">{T("learn_see_topics")}</Link>
        </p>
      </section>
      {courses.map((c) => (
        <section key={c.course} className="phase" aria-labelledby={`course-${c.course}`}>
          <h2 id={`course-${c.course}`} className="course-title">
            {tt("course_" + c.course)}
          </h2>
          <p className="muted small">{courseNote(T, c.course)}</p>
          {c.parts.map((p) => (
            <div key={String(p.part)} className="part">
              {p.part != null && <h3 className="phase-title">{T("record_part", { n: p.part })}</h3>}
              <ol className="modules">
                {p.modules.map((pm) => {
                  const m = moduleById.get(pm.id);
                  if (!m)
                    return (
                      <li key={pm.id} className="module module-planned">
                        <span className="module-num" aria-hidden="true">
                          {pm.number}
                        </span>
                        <span className="module-title">
                          <span className="visually-hidden">{T("record_module_colon", { n: pm.number, title: "" })}</span>
                          {planTitle(pm)}
                          <ExtraTag module={pm} />
                        </span>
                        <span className="module-count">
                          <Lock className="icon" aria-hidden="true" /> {T("learn_not_written")}
                        </span>
                      </li>
                    );
                  const pr = moduleProgress(s, m);
                  const complete = pr.done === pr.total;
                  return (
                    <li key={pm.id} className={"module module-live" + (complete ? " module-done" : "")}>
                      <Link to={modulePath(m)} className="module-link">
                        <span className="module-num" aria-hidden="true">
                          {complete ? <Check className="icon" /> : pm.number}
                        </span>
                        <span className="module-title">
                          <span className="visually-hidden">{T("record_module_colon", { n: pm.number, title: "" })}</span>
                          {moduleTitleSummary(m).title}
                          <ExtraTag module={pm} />
                        </span>
                        <span className="module-count">
                          <span aria-hidden="true">
                            {T("learn_steps", { n: pr.done, m: pr.total })}{s.placed.includes(m.id) && !complete ? T("learn_skipped") : ""}
                          </span>
                          <span className="visually-hidden">
                            {T("learn_steps_done_aria", { n: pr.done, m: pr.total })}{s.placed.includes(m.id) && !complete ? T("learn_skipped_aria") : ""}
                          </span>
                        </span>
                        <span className="bar module-bar" aria-hidden="true">
                          <span style={{ width: `${(pr.done / Math.max(pr.total, 1)) * 100}%` }} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
              {partDone(s, p.modules) && (
                <p className="record-link">
                  <Check className="icon" aria-hidden="true" />
                  <span>
                    {p.part != null ? T("learn_part_finished", { n: p.part }) : T("learn_extra_finished")} <Link to="/record/">{T("step_see_record")}</Link>
                  </span>
                </p>
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
