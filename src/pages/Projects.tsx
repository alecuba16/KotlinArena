import { Check, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { projectPath, projects, projectTitleSummary } from "../content";
import { useStore } from "../state/store";
import { useTitle } from "../lib/title";
import AfterModule from "../components/AfterModule";
import { useT } from "../i18n";

/** The projects: larger programs built over several milestones, each after the modules it needs. */
export default function Projects() {
  const T = useT();
  useTitle(T("footer_projects"));
  const progress = useStore((s) => s.projects);
  return (
    <div className="projects-page narrow">
      <nav className="crumbs" aria-label={T("nav_breadcrumb")}>
        <Link to="/learn/">{T("step_breadcrumb")}</Link> <ChevronRight className="icon" aria-hidden="true" /> <span>{T("footer_projects")}</span>
      </nav>
      <div className="page-head">
        <h1>{T("footer_projects")}</h1>
        <p className="lead">{T("projects_lead")}</p>
        <p className="muted small">{T("projects_after")}</p>
      </div>
      {projects.length === 0 ? (
        <p className="card">{T("projects_none")}</p>
      ) : (
        <ul className="project-list">
          {projects.map((p) => {
            const pr = progress[p.id];
            const done = p.milestones.filter((m) => pr?.milestones[m.id]?.done).length;
            return (
              <li key={p.id} className={"card project-card" + (pr?.done ? " done" : "")}>
                <h2 className="h3">
                  <Link to={projectPath(p)}>{projectTitleSummary(p).title}</Link>
                  {pr?.done && (
                    <span className="done-chip">
                      <Check className="icon" aria-hidden="true" /> {T("step_done")}
                    </span>
                  )}
                </h2>
                <p className="project-after muted small">
                  <AfterModule p={p} />
                </p>
                <p>{projectTitleSummary(p).summary}</p>
                <p className="muted small">
                  {T("projects_milestones", { n: p.milestones.length, m: done })}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
