import { BrowserRouter, NavLink, Route, Routes, Link, useLocation } from "react-router-dom";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Menu, Moon, Sun, X } from "lucide-react";
import { ArenaFamily, ArenaMenuLinks, ArenaSwitcher } from "./components/Arenas";
import { BrandMark } from "./components/Brand";
import { EngineBadge } from "./components/Engine";
import SyncIndicator from "./components/SyncIndicator";
import Home from "./pages/Home";
import Learn from "./pages/Learn";
import ModulePage from "./pages/ModulePage";
import Settings from "./pages/Settings";
import OAuthCallback from "./pages/OAuthCallback";
import About from "./pages/About";
import Transfer from "./pages/Transfer";
import Record from "./pages/Record";
import Projects from "./pages/Projects";
import ProTrack from "./pages/ProTrack";
import NotFound from "./pages/NotFound";
import { dailyPage, deathmatchPage, placementPage, playgroundPage, proProjectPage, projectPage, stepPage, topicsPage } from "./pages/editorPages";
export { loadPlayground, loadPractice, loadProProject, loadProjectPage, loadStepPage, loadTopics } from "./pages/editorPages";
import { patchSettings } from "./state/store";
import { useAppearance, useResolvedTheme } from "./lib/appearance";
import { useT } from "./i18n";
import { MOOC_LICENSE_URL, MOOC_URL, REPO_URL, REPORT_URL } from "./lib/site";

/** On navigation: scroll to the top and move keyboard and screen-reader focus to the new page. */
function RouteChange() {
  const { pathname } = useLocation();
  // The address focus was last moved for: the first page keeps the focus it has (StrictMode runs
  // this effect twice on the first page in development, so a "first run" flag isn't enough).
  const shown = useRef(pathname);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (shown.current === pathname) return;
    shown.current = pathname;
    const main = document.getElementById("main");
    const heading = main?.querySelector("h1");
    const target = heading instanceof HTMLElement ? heading : main;
    if (target && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target?.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}

function ThemeToggle() {
  const T = useT();
  const theme = useResolvedTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" className="theme-toggle" onClick={() => patchSettings({ theme: next })} aria-label={next === "light" ? T("app_switch_to_light") : T("app_switch_to_dark")} title={next === "light" ? T("app_switch_to_light") : T("app_switch_to_dark")}>
      {theme === "dark" ? <Sun className="icon" aria-hidden="true" /> : <Moon className="icon" aria-hidden="true" />}
    </button>
  );
}

function Footer() {
  const T = useT();
  const ext = <span className="visually-hidden">{T("app_opens_new_tab")}</span>;
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link to="/" className="brand" aria-label={T("app_arena_home")}>
              <BrandMark />
              <span className="brand-name">
                Kotlin <b>{T("app_brand_arena")}</b>
              </span>
            </Link>
            <p>{T("footer_learn")}</p>
          </div>
          <div className="footer-col">
            <h2>{T("footer_col_learn")}</h2>
            <ul>
              <li>
                <Link to="/learn/">{T("footer_all_modules")}</Link>
              </li>
              <li>
                <Link to="/learn/printing/">{T("footer_start_module_1")}</Link>
              </li>
              <li>
                <Link to="/projects/">{T("footer_projects")}</Link>
              </li>
              <li>
                <Link to="/pro/">{T("footer_pro")}</Link>
              </li>
              <li>
                <Link to="/topics/">{T("footer_topics")}</Link>
              </li>
              <li>
                <Link to="/playground/">{T("footer_playground")}</Link>
              </li>
            </ul>
          </div>
          <div className="footer-col">
            <h2>{T("footer_col_practice")}</h2>
            <ul>
              <li>
                <Link to="/deathmatch/">{T("footer_deathmatch")}</Link>
              </li>
              <li>
                <Link to="/daily/">{T("footer_daily")}</Link>
              </li>
              <li>
                <Link to="/placement/">{T("footer_placement")}</Link>
              </li>
            </ul>
          </div>
          <div className="footer-col">
            <h2>{T("footer_col_site")}</h2>
            <ul>
              <li>
                <Link to="/settings/">{T("footer_settings")}</Link>
              </li>
              <li>
                <Link to="/about/">{T("footer_about")}</Link>
              </li>
              <li>
                <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
                  {T("footer_source")}{ext}
                </a>
              </li>
              <li>
                <a href={REPORT_URL} target="_blank" rel="noopener noreferrer">
                  {T("footer_report")}{ext}
                </a>
              </li>
            </ul>
          </div>
        </div>
        <ArenaFamily />
        <div className="footer-bottom">
          <p>
            {T("footer_license_1")}{" "}
            <a href={MOOC_URL} target="_blank" rel="noopener noreferrer">
              Java Programming{ext}
            </a>
            {T("footer_license_2")}{" "}
            <a href={MOOC_LICENSE_URL} target="_blank" rel="noopener noreferrer license">
              CC BY-NC-SA 4.0{ext}
            </a>
            {T("footer_license_3")}
          </p>
          <p>{T("footer_privacy")}</p>
        </div>
      </div>
    </footer>
  );
}

const NAV: string[] = ["/learn/", "/deathmatch/", "/daily/", "/playground/", "/settings/", "/about/"];
const NAV_KEY: Record<string, string> = {
  "/learn/": "app_nav_learn",
  "/deathmatch/": "app_nav_deathmatch",
  "/daily/": "app_nav_daily",
  "/playground/": "app_nav_playground",
  "/settings/": "app_nav_settings",
  "/about/": "app_nav_about",
};

/** The header: the navigation on wide screens, a menu button on phones and tablets. */
function Header() {
  const T = useT();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const menuRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    // The menu comes before its button in the page, so move focus into it when it opens.
    navRef.current?.querySelector("a")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    // The page under the open menu can't be used (inert), so nothing half covered by the menu can be
    // tapped or reached; a tap there still closes the menu (focus leaves the header).
    const behind = document.querySelectorAll<HTMLElement>("#main, footer.footer");
    behind.forEach((el) => (el.inert = true));
    // Wide enough for the full navigation: the menu is gone, so close it and give the page back.
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = () => wide.matches && setOpen(false);
    wide.addEventListener("change", onWide);
    return () => {
      window.removeEventListener("keydown", onKey);
      behind.forEach((el) => (el.inert = false));
      wide.removeEventListener("change", onWide);
    };
  }, [open]);
  return (
    <header
      className="topbar"
      onBlur={(e) => {
        // Close the menu once keyboard focus leaves the header, so it never covers what has focus.
        if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <Link to="/" className="brand" aria-label={T("app_arena_home")}>
        <BrandMark />
        <span className="brand-name">
          Kotlin <b>{T("app_brand_arena")}</b>
        </span>
      </Link>
      <nav id="main-nav" ref={navRef} className={open ? "nav nav-open" : "nav"} aria-label={T("app_nav_main")}>
        {NAV.map((to) => (
          <NavLink key={to} to={to}>
            {T(NAV_KEY[to])}
          </NavLink>
        ))}
        <ArenaMenuLinks />
        <div className="nav-theme">
          <span>{T("app_theme")}</span>
          <ThemeToggle />
        </div>
      </nav>
      <div className="topbar-right">
        <EngineBadge />
        <SyncIndicator />
        <ArenaSwitcher onOpen={() => setOpen(false)} />
        <ThemeToggle />
        <Link to="/learn/" className="btn btn-primary btn-sm topbar-cta">
          {T("app_start_learning")}
        </Link>
        <button ref={menuRef} type="button" className="icon-btn menu-btn" aria-expanded={open} aria-controls="main-nav" aria-label={open ? T("app_close_menu") : T("app_open_menu")} onClick={() => setOpen((o) => !o)}>
          {open ? <X className="icon" aria-hidden="true" /> : <Menu className="icon" aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}

function Main({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <main className={pathname === "/" ? "main main-full" : "main"} id="main" tabIndex={-1}>
      {children}
    </main>
  );
}

function SkipLink() {
  const T = useT();
  return (
    <a className="skip-link" href="#main">
      {T("app_skip_to_content")}
    </a>
  );
}

export default function App() {
  useAppearance();
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "")}>
      <RouteChange />
      <SkipLink />
      <Header />
      <Main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/learn" element={<Learn />} />
          <Route path="/learn/:moduleId" element={<ModulePage />} />
          <Route path="/learn/:moduleId/:stepSlug" element={<stepPage.Route />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/:projectId" element={<projectPage.Route />} />
          <Route path="/pro" element={<ProTrack />} />
          <Route path="/pro/:proId" element={<proProjectPage.Route />} />
          <Route path="/topics" element={<topicsPage.Route />} />
          <Route path="/playground" element={<playgroundPage.Route />} />
          <Route path="/deathmatch" element={<deathmatchPage.Route />} />
          <Route path="/daily" element={<dailyPage.Route />} />
          <Route path="/placement" element={<placementPage.Route />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/callback" element={<OAuthCallback />} />
          <Route path="/about" element={<About />} />
          <Route path="/transfer" element={<Transfer />} />
          <Route path="/record" element={<Record />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Main>
      <Footer />
    </BrowserRouter>
  );
}
