// /record/: a personal record of what this browser's progress says the learner finished: modules
// by part, projects, dates and totals, with a name the learner types (kept in settings, never sent
// anywhere). "Print or save as PDF" opens the browser's print dialog; the print styles (record.css)
// make the record itself a plain one- or two-page document. It says plainly what it is not.
import { useEffect, useId } from "react";
import { Link } from "react-router-dom";
import { Printer } from "lucide-react";
import { BrandMark } from "../components/Brand";
import { modules, plan, projects, projectTitleSummary } from "../content";
import { proProjectTitleSummary } from "../lib/pro-es";
import { NAME_MAX, buildRecord, cleanName, isoDay, recordDate, type FinishedModule, type RecordPart } from "../lib/record";
import { patchSettings, useStore } from "../state/store";
import { useTitle } from "../lib/title";
import { useT } from "../i18n";
import { tt } from "../i18n";
import { print } from "../lib/platform";
import proProjects from "virtual:pro-track";
import { proRecord } from "../lib/pro";
import "../record.css";

function When({ at }: { at: number | null }) {
  const T = useT();
  return at == null ? <span className="record-nodate">{T("record_date_not_saved")}</span> : <time dateTime={isoDay(at)}>{recordDate(at)}</time>;
}

/** "Part 3", or for the extra modules (no part), the numbers they have: "Modules 55 to 59". */
function partName(p: RecordPart) {
  if (p.part != null) return tt("record_part", { n: p.part });
  const n = p.finished.map((m) => m.number);
  return n.length === 1 ? tt("record_module_n", { n: n[0] }) : tt("record_modules_a_to_b", { a: Math.min(...n), b: Math.max(...n) });
}

function PartBlock({ p }: { p: RecordPart }) {
  const T = useT();
  const id = useId();
  return (
    <section className="record-part" aria-labelledby={id}>
      <h4 id={id} className="record-part-h">
        <span>{partName(p)}</span>
        <span className="visually-hidden">, </span>
        <span className="record-part-state">
          {p.complete ? (
            <>
              {T("record_finished")} <When at={p.doneAt} />
            </>
          ) : (
            T("record_n_of_m_modules", { n: p.finished.length, m: p.total })
          )}
        </span>
      </h4>
      <ul className="record-list">
        {p.finished.map((m: FinishedModule) => (
          <li key={m.id}>
            <span className="record-item">
              {T("record_module_colon", { n: m.number, title: m.title })}
            </span>
            <span className="record-date">
              <When at={m.doneAt} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Record() {
  const T = useT();
  useTitle(T("record_title"));
  const s = useStore((x) => x);
  const typed = s.settings.name ?? "";
  const name = cleanName(typed);
  const r = buildRecord(s, plan, modules, projects);
  const t = r.totals;
  const shown = r.parts.filter((p) => p.finished.length > 0);
  // Pro Track projects with items the learner ticked: their own marks, never a result the site checked.
  const pro = proRecord(s.pro, proProjects);
  const nothing = t.modules === 0 && t.projects === 0 && pro.length === 0;
  const address = `${location.host}${import.meta.env.BASE_URL}`.replace(/\/$/, "");
  const today = Date.now();

  // While this page is open, printing prints the record only (record.css).
  useEffect(() => {
    document.documentElement.classList.add("record-print");
    return () => document.documentElement.classList.remove("record-print");
  }, []);

  const courses = (["I", "II", "extra"] as const).map((c) => ({ c, parts: shown.filter((p) => p.course === c) })).filter((x) => x.parts.length);

  return (
    <div className="narrow record-page">
      <div className="page-head record-screen">
        <h1 id="record-h">{T("record_title")}</h1>
        <p className="muted">{T("record_lead")}</p>
      </div>

      <section className="card record-controls record-screen" aria-label={T("record_controls_aria")}>
        <label htmlFor="record-name" className="record-label">
          {T("record_name_label")}
        </label>
        <input id="record-name" className="record-name-input" type="text" autoComplete="name" maxLength={NAME_MAX} value={typed} onChange={(e) => patchSettings({ name: e.target.value })} />
        <p className="small muted">{T("record_name_note")}</p>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => print(T("record_print_title"))}>
            <Printer className="icon" aria-hidden="true" /> {T("record_print_save")}
          </button>
        </div>
      </section>

      <article className="record-sheet" aria-labelledby="record-title">
        <header className="record-top">
          <span className="record-brand">
            <BrandMark />
            <span className="brand-name">
              Kotlin <b>{T("app_brand_arena")}</b>
            </span>
          </span>
          <span className="record-address">{address}</span>
        </header>
        <h2 id="record-title" className="record-title">
          {T("record_personal")}
        </h2>
        {name ? <p className="record-who">{name}</p> : null}
        <p className="record-made">
          {/* The dates are when the listed items were finished; an item without a saved time has none, so "everything with a date". */}
          {T("record_made_on")} <When at={today} />.
          {r.first != null && r.last != null ? (
            <>
              {" "}
              {isoDay(r.first) === isoDay(r.last) ? (
                <>
                  {T("record_all_finished_on")} <When at={r.first} />.
                </>
              ) : (
                <>
                  {T("record_dates_run_from")} <When at={r.first} /> {T("record_to")} <When at={r.last} />.
                </>
              )}
            </>
          ) : null}
        </p>
        <p className="record-notice">{T("record_notice")}</p>

        <h3 className="visually-hidden">{T("record_totals")}</h3>
        <dl className="record-totals">
          <div>
            <dt>{T("record_dt_modules")}</dt>
            <dd>
              {T("record_of", { n: t.modules, m: t.modulesTotal })}
            </dd>
          </div>
          <div>
            <dt>{T("record_dt_parts")}</dt>
            <dd>
              {T("record_of", { n: t.parts, m: t.partsTotal })}
            </dd>
          </div>
          {t.projectsTotal > 0 && (
            <div>
              <dt>{T("record_dt_projects")}</dt>
              <dd>
                {T("record_of", { n: t.projects, m: t.projectsTotal })}
              </dd>
            </div>
          )}
          <div>
            <dt>{T("record_dt_steps")}</dt>
            <dd>
              {T("record_of", { n: t.steps, m: t.stepsTotal })}
            </dd>
          </div>
          <div>
            <dt>{T("record_dt_challenges")}</dt>
            <dd>
              {T("record_of", { n: t.challenges, m: t.challengesTotal })}
            </dd>
          </div>
        </dl>

        {nothing ? (
          <p className="record-empty">
            {T("record_empty")}{" "}
            <Link to="/learn/" className="record-screen-inline">
              {T("record_see_course")}
            </Link>
          </p>
        ) : (
          <>
            {courses.map(({ c, parts }) => (
              <section key={c} className="record-course" aria-label={T("record_course_aria", { course: tt("course_" + c), })}>
                <h3 className="record-course-h">{tt("course_" + c)}</h3>
                <div className="record-parts">
                  {parts.map((p) => (
                    <PartBlock key={`${p.course}-${p.part}`} p={p} />
                  ))}
                </div>
              </section>
            ))}
            {r.projects.length > 0 && (
              <section className="record-course" aria-labelledby="record-projects-h">
                <h3 id="record-projects-h" className="record-course-h">
                  {T("footer_projects")}
                </h3>
                <ul className="record-list record-projects">
                  {r.projects.map((p) => {
                    const ps = projects.find((x) => x.id === p.id);
                    return (
                    <li key={p.id}>
                      <span className="record-item">{ps ? projectTitleSummary(ps).title : p.title}</span>
                      <span className="record-date">
                        <When at={p.doneAt} />
                      </span>
                    </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {pro.length > 0 && (
              <section className="record-course" aria-labelledby="record-pro-h">
                <h3 id="record-pro-h" className="record-course-h">
                  {T("record_pro_checklists")}
                </h3>
                <p className="record-pro-note">{T("record_pro_note")}</p>
                <ul className="record-list record-pro">
                  {pro.map((p) => {
                    const ps = proProjects.find((x) => x.id === p.id);
                    return (
                    <li key={p.id}>
                      <span className="record-item">{ps ? proProjectTitleSummary(ps).title : p.title}</span>
                      <span className="record-date">{p.ticked === p.total ? T("record_pro_all", { n: p.total }) : T("record_pro_of", { n: p.ticked, m: p.total })}</span>
                    </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
        <p className="record-foot">
          {T("record_foot")}
        </p>
      </article>

      <p className="small muted record-screen">
        {T("record_browser_says")} <Link to="/settings/#your-progress">{T("footer_settings")}</Link>{T("record_period")}
      </p>
    </div>
  );
}
