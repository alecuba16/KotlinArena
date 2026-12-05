import { Link } from "react-router-dom";
import { useTitle } from "../lib/title";
import { useT } from "../i18n";

export default function NotFound() {
  const T = useT();
  useTitle(T("nf_title"));
  return (
    <div className="page-head narrow">
      <h1>{T("nf_title")}</h1>
      <p>{T("nf_p")}</p>
      <p>
        <Link to="/learn/">{T("home_see_all_modules")}</Link> {T("nf_or")} <Link to="/">{T("nf_home")}</Link>.
      </p>
    </div>
  );
}
