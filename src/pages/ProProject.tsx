// /pro/<id>/: one Pro Track project: what it is and practices (with links to the modules), the
// download (the build's zip of pro-track/<id>/) and its folder on GitHub, the steps from its
// README, and the learner's own checklist, kept in progress (src/lib/pro.ts). Loaded with its own
// chunk (src/pages/editorPages.tsx), since it holds the projects' README text.
import { ChevronRight, Download, ExternalLink, ListChecks } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import proProjects from "virtual:pro-track";
import pages from "virtual:pro-track-pages";
import { moduleById, modulePath, plan, moduleTitleSummary } from "../content";
import { proPageEs, proProjectTitleSummary } from "../lib/pro-es";
import { setProTick, useStore } from "../state/store";
import { useTitle } from "../lib/title";
import { PRO_PATH, ticked } from "../lib/pro";
import NotFound from "./NotFound";
import { useT } from "../i18n";

/** A size in bytes as "4 KB" (at least 1 KB). */
const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

const SECTIONS: [keyof (typeof pages)[string]["sections"], string][] = [
  ["build", "pp_build"],
  ["need", "pp_need"],
  ["steps", "pp_steps"],
  ["tests", "pp_tests"],
  ["run", "pp_run"],
  ["github", "pp_github"],
];

export default function ProProject() {
  const T = useT();
  const { proId = "" } = useParams();
  const p = proProjects.find((x) => x.id === proId);
  const page = p ? proPageEs(p.id, pages[p.id]) : undefined;
  const progress = useStore((s) => s.pro[proId]);
  useTitle(p ? `${proProjectTitleSummary(p).title} · ${T("footer_pro")}` : T("proj_not_found"));
  if (!p || !page) return <NotFound />;
  const n = ticked(progress, page.checklist);
  const k = proProjects.indexOf(p);
  const next = proProjects[k + 1];
  return (
    <div className="pro-page pro-project narrow">
      <nav className="crumbs" aria-label={T("nav_breadcrumb")}>
        <Link to="/learn/">{T("step_breadcrumb")}</Link> <ChevronRight className="icon" aria-hidden="true" /> <Link to={PRO_PATH}>{T("footer_pro")}</Link>
      </nav>
      <div className="page-head">
        <p className="eyebrow">{T("pp_eyebrow", { n: p.hours })}</p>
        <h1>{proProjectTitleSummary(p).title}</h1>
        <p className="lead" dangerouslySetInnerHTML={{ __html: page.summaryHtml }} />
        <p className="actions">
          <a className="btn btn-primary" href={import.meta.env.BASE_URL + page.zip.file} download={`${p.id}.zip`}>
            <Download className="icon" aria-hidden="true" /> {T("pp_download", { kb: kb(page.zip.bytes) })}
          </a>
          <a className="btn" href={page.folder} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="icon" aria-hidden="true" /> {T("pp_folder")}<span className="visually-hidden">{T("app_opens_new_tab_paren")}</span>
          </a>
          {/* The checklist is at the end, after the whole README: this jumps there (a phone page is many screens long). */}
          <a className="btn" href="#checklist">
            <ListChecks className="icon" aria-hidden="true" /> {T("pp_your_checklist", { n, m: page.checklist.length })}
          </a>
        </p>
        <p className="muted small">{T("pp_unzip_1")}<Link to={PRO_PATH}>{T("pp_pro_page")}</Link>{T("pp_unzip_2")}</p>
      </div>

      <section aria-labelledby="pro-practices-h">
        <h2 id="pro-practices-h">{T("pp_practices")}</h2>
        <ul className="pro-practices">
          {page.practices.map((x) => {
            const pm = plan.find((m) => m.id === x.module);
            const live = moduleById.get(x.module);
            const name = pm ? T("pp_module_colon", { n: pm.number, title: live ? moduleTitleSummary(live).title : pm.title }) : x.module;
            return (
              <li key={x.module + x.what}>
                {x.what} ({T("pp_from")} {live ? <Link to={modulePath(live)}>{name}</Link> : name})
              </li>
            );
          })}
        </ul>
      </section>

      {SECTIONS.map(([key, heading]) =>
        page.sections[key] ? (
          <section key={key} aria-labelledby={`pro-${key}-h`}>
            <h2 id={`pro-${key}-h`}>{T(heading)}</h2>
            <div className="md" dangerouslySetInnerHTML={{ __html: page.sections[key] }} />
          </section>
        ) : null,
      )}

      <section className="card pro-checklist" aria-labelledby="checklist">
        <h2 id="checklist" className="h3">
          {T("pp_checklist_h")}
        </h2>
        <p className="small muted">
          {T("pp_checklist_p")}
        </p>
        <ul className="pro-items">
          {page.checklist.map((c) => {
            const id = `pro-item-${p.id}-${c.id}`;
            return (
              <li key={c.id}>
                <input id={id} type="checkbox" checked={!!progress?.items[c.id]?.done} onChange={(e) => setProTick(p.id, c.id, e.target.checked)} />
                <label htmlFor={id} dangerouslySetInnerHTML={{ __html: c.html }} />
              </li>
            );
          })}
        </ul>
        <p className="small" aria-live="polite">
          {T("pp_marked_done", { n, m: page.checklist.length })}
        </p>
      </section>

      <nav className="step-nav pro-nav" aria-label={T("footer_pro")}>
        <Link to={PRO_PATH}>{T("pp_all_pro")}</Link>
        {next && <Link to={`/pro/${next.id}/`}>{T("pp_next", { title: next.title })}</Link>}
      </nav>
    </div>
  );
}
