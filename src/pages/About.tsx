import { Link } from "react-router-dom";
import { course } from "../content";
import { MOOC_LICENSE_URL, MOOC_URL, REPO_URL, REPORT_ON_GITHUB, REPORT_URL } from "../lib/site";
import { useTitle } from "../lib/title";
import { useT } from "../i18n";

const A = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <ExtLink href={href}>{children}</ExtLink>
);
const ExtLink = ({ href, children }: { href: string; children: React.ReactNode }) => {
  const T = useT();
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden">{T("app_opens_new_tab_paren")}</span>
    </a>
  );
};

export default function About() {
  const T = useT();
  useTitle(T("about_title"));
  return (
    <div className="narrow about md">
      <div className="page-head">
        <h1>{T("about_title")}</h1>
        <p className="lead">{T("about_lead")}</p>
      </div>

      <h2>{T("about_h_course")}</h2>
      <p>
        {T("about_course_1")}<A href={MOOC_URL}>{T("about_mooc_link")}</A>{T("about_course_2")}<A href={MOOC_LICENSE_URL}>{T("about_cc_link")}</A>{T("about_course_3")}<A href={`${MOOC_URL}/credits`}>{T("about_credits_page")}</A>{T("about_course_4")}
      </p>
      <p>
        {T("about_own_p")}
      </p>
      <p>
        <Link to="/projects/">{T("footer_projects")}</Link>{T("about_projects_p")}
      </p>
      <p>
        {T("about_pro_1")}<Link to="/pro/">{T("footer_pro")}</Link>{T("about_pro_2")}
      </p>
      <p>
        <Link to="/topics/">{T("about_topics_link")}</Link>{T("about_topics_p")}
      </p>

      <h2>{T("about_h_engine")}</h2>
      <p>
        {T("about_engine_p")}
      </p>
      <p>
        {T("about_outputs_p", { jdk: course.jdk })}
      </p>
      <p>
        {T("about_fx_p1")} <code>npm run fx-check</code>{T("about_fx_p2")}
      </p>

      <h2>{T("about_h_checked")}</h2>
      <p>
        {T("about_checked_p")}
      </p>
      <p>{T("about_ai_p")}</p>

      <h2>{T("about_h_privacy")}</h2>
      <p>{T("about_privacy_p")}</p>
      <p>
        {T("about_transfer_1")}<Link to="/settings/">{T("footer_settings")}</Link>{T("about_transfer_2")}
      </p>
      <p>
        <Link to="/record/">{T("about_record_link")}</Link>{T("about_record_p")}
      </p>

      <h2>{T("about_h_licenses")}</h2>
      <ul>
        <li>{T('about_lic_lessons')} <code>content/</code>{T('about_lic_lessons2')}</li>
        <li>
          {T("about_lic_code_1")}<ExtLink href={`${REPO_URL}/blob/main/LICENSE`}>LICENSE</ExtLink>{T("about_lic_code_2")}<ExtLink href={import.meta.env.BASE_URL + "licenses/npm-packages.txt"}>{T("about_lic_texts")}</ExtLink>.
        </li>
        <li>
          {T("about_lic_engine_1")}<ExtLink href={`${REPO_URL}/blob/main/THIRD_PARTY_NOTICES.md`}>{T("about_lic_notices")}</ExtLink> {T("about_lic_and")} <ExtLink href={`${REPO_URL}/blob/main/engine/SOURCES.md`}>{T("about_lic_sources")}</ExtLink>{T("about_lic_engine_2")}<ExtLink href={import.meta.env.BASE_URL + "engine/licenses/compiler/OpenJDK-LICENSE.txt"}>{T("about_lic_openjdk")}</ExtLink> {T("about_lic_and")} <ExtLink href={import.meta.env.BASE_URL + "engine/licenses/runner/THIRD_PARTY_LICENSES.txt"}>{T("about_lic_runner")}</ExtLink>.
        </li>
        <li>
          {T("about_lic_pro")}
        </li>
        <li>
          {T("about_lic_junit_1")}<ExtLink href="https://github.com/junit-team/junit4">JUnit</ExtLink>{T("about_lic_junit_2")}<ExtLink href={import.meta.env.BASE_URL + "engine/licenses/libraries/JUnit-4.13.2-LICENSE.txt"}>{T("about_lic_license")}</ExtLink>{T("about_lic_junit_3")}<ExtLink href="https://github.com/hamcrest/JavaHamcrest">Hamcrest</ExtLink>{T("about_lic_junit_4")}<ExtLink href={import.meta.env.BASE_URL + "engine/licenses/libraries/Hamcrest-Core-1.3-LICENSE.txt"}>{T("about_lic_license")}</ExtLink>{T("about_lic_junit_5")}
        </li>
      </ul>
      <p>{T('about_trademarks')}</p>

      <h2>{T("about_h_source")}</h2>
      <p>
        {T("about_source_1")}<ExtLink href={REPO_URL}>GitHub</ExtLink>{T("about_source_2")}<ExtLink href={REPORT_URL}>{REPORT_ON_GITHUB ? T("about_open_issue") : T("about_send_report")}</ExtLink>{T("about_source_3")}<Link to="/settings/">{T("about_settings_page")}</Link>{T("about_source_4")}
      </p>
    </div>
  );
}
