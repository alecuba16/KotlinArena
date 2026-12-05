import { ArrowRight, BookOpen, CalendarCheck, Check, Compass, Cpu, Crosshair, Lightbulb, ListChecks, Smartphone, WifiOff } from "lucide-react";
import { Link } from "react-router-dom";
import { useEffect } from "react";
import { course, modules, plan, prefetchStep, projects, stepPath, totalChallenges, totalSteps, modulePath, stepTitle } from "../content";
import { localDay, useStore } from "../state/store";
import { nextStep, stepsDone } from "../state/derived";
import { useTitle } from "../lib/title";
import { loadStepPage } from "./editorPages";
import { MOOC_URL } from "../lib/site";
import { highlight } from "../components/highlight";
import { useT } from "../i18n";

const SAMPLE = `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        String name = scanner.nextLine();
        System.out.println("Hello, " + name + "!");
    }
}`;

export default function Home() {
  const T = useT();
  useTitle(null);
  const s = useStore((x) => x);
  const next = nextStep(s);
  const done = stepsDone(s);
  const first = modules[0];
  const drillCount = modules.reduce((a, m) => a + m.drills, 0) + course.interviewDrills;
  const dailyDone = localDay() in s.daily;
  const allLive = modules.length === plan.length;
  const extraCount = plan.filter((m) => m.course === "extra").length;
  const moocCount = plan.length - extraCount;
  // Fetch the lesson the Continue button opens, so it shows at once.
  const nextKey = done && next ? [next.module.id, next.step.slug] : null;
  useEffect(() => (nextKey ? prefetchStep(nextKey[0], nextKey[1], loadStepPage) : undefined), [nextKey?.[0], nextKey?.[1]]);
  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-bg" aria-hidden="true" />
        <div className="container hero-grid">
          <div>
            <div className="eyebrow">{T("home_eyebrow")}</div>
            <h1>
              {T("home_hero_1")} <span className="hero-accent">{T("home_hero_real")}</span> {T("home_hero_2")}
            </h1>
            <p className="hero-lead">{T("home_hero_lead")}</p>
            <div className="hero-actions">
              {next && (
                <Link className="btn btn-brand btn-lg" to={done ? stepPath(next.module, next.step) : modulePath(first)}>
                  {done ? T("home_continue", { title: stepTitle(next.step) }) : T("home_start_module_1")} <ArrowRight className="icon" aria-hidden="true" />
                </Link>
              )}
              <Link className="btn btn-lg" to="/learn/">
                {T("home_see_all_modules")}
              </Link>
            </div>
            <ul className="hero-points">
              <li>
                <Check className="icon" aria-hidden="true" /> {T("home_point_1")}
              </li>
              <li>
                <Check className="icon" aria-hidden="true" /> {T("home_point_2")}
              </li>
              <li>
                <Check className="icon" aria-hidden="true" /> {T("home_point_3")}
              </li>
            </ul>
          </div>
          <figure className="shot" aria-label={T("home_shot_aria")}>
            <div className="shot-bar">
              <span className="shot-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="shot-tab">Main.java</span>
            </div>
            <pre className="shot-code" tabIndex={0}>
              <code>{highlight(SAMPLE)}</code>
            </pre>
            <div className="shot-result">
              <span className="shot-pass">
                <Check className="icon" aria-hidden="true" /> {T("home_all_tests_passed")}
              </span>
              <ul>
                <li>
                  <Check className="icon ic-good" aria-hidden="true" /> {T("home_input_ada")}
                </li>
                <li>
                  <Check className="icon ic-good" aria-hidden="true" /> {T("home_hidden_test")}
                </li>
              </ul>
            </div>
          </figure>
        </div>
      </section>

      <section className="section-tight">
        <div className="container">
          <div className="card card-callout status-card">
            {allLive ? (
              <>
                <h2 className="h3">{T("home_all_online")}</h2>
                <p>
                  {T("home_online_lead", { n: plan.length, mooc: moocCount })}{extraCount > 0 && T("home_online_extra", { n: extraCount, module_modules: T(extraCount === 1 ? "home_one" : "home_many")})}{T("home_online_tail", { steps: totalSteps, ch: totalChallenges, drills: drillCount })} <Link to="/learn/">{T("home_course_page")}</Link>{T("home_lists_all")}
                </p>
                <p>
                  {projects.length ? T(projects.length === 1 ? "home_project_lets" : "home_projects_let", { n: projects.length }) : T("home_projects_way")} <Link to="/projects/">{T("home_see_projects")}</Link>
                </p>
                <p>
                  {T("home_pro_lead")} <Link to="/pro/">{T("home_see_pro")}</Link>
                </p>
              </>
            ) : (
              <>
                <h2 className="h3">{T("home_being_built")}</h2>
                <p>
                  {T("home_new_lead", { online: modules.length, total: plan.length, steps: totalSteps, ch: totalChallenges, drills: drillCount })} <Link to="/learn/">{T("home_course_page")}</Link>{T("home_lists_planned")}
                </p>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="section-head">
            <h2>{T("home_how_it_works")}</h2>
            <p className="section-lead">{T("home_how_lead")}</p>
          </div>
          <ol className="how">
            <li>
              <span className="how-icon" aria-hidden="true">
                <BookOpen className="icon" />
              </span>
              <h3>{T("home_read")}</h3>
              <p>{T("home_read_p")}</p>
            </li>
            <li>
              <span className="how-icon" aria-hidden="true">
                <ListChecks className="icon" />
              </span>
              <h3>{T("home_write")}</h3>
              <p>{T("home_write_p")}</p>
            </li>
            <li>
              <span className="how-icon" aria-hidden="true">
                <Lightbulb className="icon" />
              </span>
              <h3>{T("home_learn_mistakes")}</h3>
              <p>{T("home_learn_mistakes_p")}</p>
            </li>
          </ol>
        </div>
      </section>

      <section className="section section-practice">
        <div className="container">
          <div className="section-head">
            <h2>{T("home_practice")}</h2>
            <p className="section-lead">{T("home_practice_lead")}</p>
          </div>
          <div className="features">
            <Link className="feature" to="/deathmatch/">
              <span className="feature-icon" aria-hidden="true">
                <Crosshair className="icon" />
              </span>
              <h3>{T("home_dm")}</h3>
              <p>{T("home_dm_p")}</p>
            </Link>
            <Link className="feature" to="/daily/">
              <span className="feature-icon" aria-hidden="true">
                <CalendarCheck className="icon" />
              </span>
              <h3>{T("home_daily")}</h3>
              <p>{dailyDone ? T("home_daily_done") : T("home_daily_p")}</p>
            </Link>
            <Link className="feature" to="/placement/">
              <span className="feature-icon" aria-hidden="true">
                <Compass className="icon" />
              </span>
              <h3>{T("home_placement")}</h3>
              <p>{T("home_placement_p")}</p>
            </Link>
          </div>
        </div>
      </section>

      <section className="section section-alt">
        <div className="container">
          <div className="section-head">
            <h2>{T("home_runs_on_device")}</h2>
          </div>
          <div className="features">
            <div className="feature">
              <span className="feature-icon" aria-hidden="true">
                <Cpu className="icon" />
              </span>
              <h3>{T("home_in_browser")}</h3>
              <p>{T("home_in_browser_p")}</p>
            </div>
            <div className="feature">
              <span className="feature-icon" aria-hidden="true">
                <WifiOff className="icon" />
              </span>
              <h3>{T("home_offline")}</h3>
              <p>{T("home_offline_p")}</p>
            </div>
            <div className="feature">
              <span className="feature-icon" aria-hidden="true">
                <Smartphone className="icon" />
              </span>
              <h3>{T("home_phones")}</h3>
              <p>{T("home_phones_p")}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container faq-wrap">
          <div className="section-head">
            <h2>{T("home_questions")}</h2>
          </div>
          <div className="faq">
            <details>
              <summary>{T("home_faq1_q")}</summary>
              <p>
                {T("home_faq1_a_1")}<a href={MOOC_URL}>{T("home_faq1_link")}</a>{T("home_faq1_a_2")}
              </p>
            </details>
            <details>
              <summary>{T("home_faq2_q")}</summary>
              <p>
                {T("home_faq2_a_1")}<Link to="/pro/">{T("home_faq2_link")}</Link>{T("home_faq2_a_2")}
              </p>
            </details>
            <details>
              <summary>{T("home_faq3_q")}</summary>
              <p>{T("home_faq3_a")}</p>
            </details>
            <details>
              <summary>{T("home_faq4_q")}</summary>
              <p>{T("home_faq4_a")}</p>
            </details>
          </div>
        </div>
      </section>
    </div>
  );
}
