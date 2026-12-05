import { Link } from "react-router-dom";
import type { MoocSection } from "../content/types";
import { MOOC_LICENSE_URL, MOOC_URL } from "../lib/site";
import { useT } from "../i18n";

const Ext = () => {
  const T = useT();
  return <span className="visually-hidden">{T("app_opens_new_tab_paren")}</span>;
};

/** Which MOOC sections a module follows, with the attribution the CC BY-NC-SA license asks for. */
export default function MoocCredit({ module: m, compact }: { module: { mooc: MoocSection[]; course: string }; compact?: boolean }) {
  const T = useT();
  const ext = <Ext />;
  if (m.course === "extra" || m.mooc.length === 0) {
    return (
      <aside className="credit" aria-label={T("mc_about_module")}>
        <p>{T("mc_extra_1")} <a href={MOOC_LICENSE_URL} target="_blank" rel="noopener noreferrer license">CC BY-NC-SA 4.0{ext}</a>{T("record_period")}</p>
      </aside>
    );
  }
  const sections = m.mooc.map((s, i) => (
    <span key={s.section}>
      {i > 0 && (i === m.mooc.length - 1 ? T("mc_and") : ", ")}
      <a href={MOOC_URL + s.path} target="_blank" rel="noopener noreferrer">
        {s.section} {s.title}
        {ext}
      </a>
      {s.portion ? ` (${s.portion})` : ""}
    </span>
  ));
  return (
    <aside className={"credit" + (compact ? " credit-compact" : "")} aria-label={T("mc_credits")}>
      <p>
        {T("mc_follows_1")} {m.mooc.length > 1 ? T("mc_sections") : T("mc_section")} {sections}{T("mc_follows_2")}{" "}
        <a href={MOOC_URL} target="_blank" rel="noopener noreferrer">
          Java Programming{ext}
        </a>{" "}
        {T("mc_follows_3")}{" "}
        <a href={MOOC_LICENSE_URL} target="_blank" rel="noopener noreferrer license">
          CC BY-NC-SA 4.0{ext}
        </a>
        {T("mc_follows_4")} <Link to="/about/">{T("mc_more")}</Link>
      </p>
    </aside>
  );
}
