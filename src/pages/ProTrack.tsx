// /pro/: the Pro Track, projects for the learner's own computer (JDK 21, Maven, JUnit 5, and their
// own GitHub repository if they like). The page's guide is src/lib/pro-guide.ts; the projects come
// from the build (virtual:pro-track).
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import proProjects from "virtual:pro-track";
import { proProjectTitleSummary } from "../lib/pro-es";
import { useStore } from "../state/store";
import { useTitle } from "../lib/title";
import { proPath, ticked } from "../lib/pro";
import { PRO_GUIDE_HTML } from "../lib/pro-guide";
import { useT } from "../i18n";

export default function ProTrack() {
  const T = useT();
  useTitle(T("pro_title"));
  const pro = useStore((s) => s.pro);
  return (
    <div className="pro-page narrow">
      <nav className="crumbs" aria-label={T("nav_breadcrumb")}>
        <Link to="/learn/">{T("step_breadcrumb")}</Link> <ChevronRight className="icon" aria-hidden="true" /> <span>{T("footer_pro")}</span>
      </nav>
      <div className="page-head">
        <h1>{T("footer_pro")}</h1>
        <p className="lead">{T("pro_lead")}</p>
        <p className="pro-honest">{T("pro_honest")}</p>
      </div>
      <section aria-labelledby="pro-projects-h">
        <h2 id="pro-projects-h">{T("pro_the_projects")}</h2>
        {proProjects.length === 0 ? (
          <p className="card">{T("pro_on_their_way")}</p>
        ) : (
          <ul className="project-list pro-list">
            {proProjects.map((p) => {
              const n = ticked(pro[p.id], p.checklist);
              return (
                <li key={p.id} className="card project-card">
                  <h3 className="h3">
                    <Link to={proPath(p)}>{proProjectTitleSummary(p).title}</Link>
                  </h3>
                  <p>{proProjectTitleSummary(p).summary}</p>
                  <p className="muted small">
                    {T("pro_about_hours", { n: p.hours })} {n > 0 ? T("pro_list_marked", { n, m: p.checklist.length }) : T("pro_checklist_of", { n: p.checklist.length })}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <div className="md pro-guide" dangerouslySetInnerHTML={{ __html: PRO_GUIDE_HTML }} />
    </div>
  );
}
