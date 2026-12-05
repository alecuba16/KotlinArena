// Deathmatch: endless practice reps from the drills of the steps you've finished. Four modes:
// Deathmatch (one life), Casual (three lives), Warm-up (spaced review of due drills) and
// Interview prep. Adapted from C/C++ Arena.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Crosshair, Flame, Heart, Lock, Skull, X } from "lucide-react";
import { modules, stepPath, moduleTitleSummary } from "../content";
import { useDrills } from "../content/drills";
import type { Drill } from "../content/types";
import { getState, patchSettings, useStore, type DmMode } from "../state/store";
import { BOSS_EVERY, INTERVIEW, MIN_RANKED, blip, callout, drillUnlocked, isDue, lives, pickNext, practiceStreak, rankFor, recordRep, recordRun, topicTitle, unlockedTopics } from "../practice/engine";
import { engineSupported } from "../engine/client";
import { Death, Rep } from "../practice/Reps";
import ShareButton from "../components/ShareButton";
import { useTitle } from "../lib/title";
import { useT } from "../i18n";

type Phase = "lobby" | "playing" | "review" | "dead" | "cleared";
type Kill = { id: number; topic: string; type: Drill["type"]; ms: number; ok: boolean };

export default function Deathmatch() {
  const T = useT();
  useTitle(T("dm_title"));
  const set = useDrills();
  if (set === undefined || set === "error")
    return (
      <div className="lobby practice-page">
        <div className="page-head">
          <h1>{T("dm_title")}</h1>
          {set === "error" ? (
            <p className="banner banner-fail" role="alert">
              {T("dm_load_error")}
            </p>
          ) : (
            <p className="muted">{T("dm_loading")}</p>
          )}
        </div>
      </div>
    );
  return <Arena drills={set.drills} />;
}

function Arena({ drills }: { drills: Drill[] }) {
  const T = useT();
  const s = useStore((x) => x);
  const modeName = (m: DmMode) => T("dm_mode_" + m);
  const unlocked = unlockedTopics(drills, s);
  const chosen = unlocked.filter((t) => !s.settings.topicsOff.includes(t));
  const topics = chosen.length ? chosen : unlocked;
  // Boss reps need the Java engine; in a browser that can't run it they're left out.
  const [canRun] = useState(engineSupported);
  const bossOn = s.settings.boss && canRun;
  const topicPool = useMemo(
    () => drills.filter((d) => d.topic !== INTERVIEW && topics.includes(d.topic) && (bossOn || d.type !== "boss") && drillUnlocked(s, d)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drills, topics.join(","), bossOn, s.settings.unlockAll, s.steps, s.drills, s.placed],
  );
  const interviewPool = useMemo(() => drills.filter((d) => d.topic === INTERVIEW && (bossOn || d.type !== "boss")), [drills, bossOn]);
  // Warm-up reviews every due drill, interview questions included.
  const warmupPool = useMemo(() => [...topicPool, ...interviewPool], [topicPool, interviewPool]);
  const dueCount = warmupPool.filter((d) => isDue(s.drills[d.id])).length;
  const quickCount = topicPool.filter((d) => d.type !== "boss").length;

  const [phase, setPhaseState] = useState<Phase>("lobby");
  const [mode, setMode] = useState<DmMode>("deathmatch");
  const [drill, setDrill] = useState<Drill | null>(null);
  const [streak, setStreak] = useState(0);
  const [runBest, setRunBest] = useState(0);
  const [reps, setReps] = useState(0);
  const [kills, setKills] = useState(0);
  const [hp, setHp] = useState(1);
  const [feed, setFeed] = useState<Kill[]>([]);
  const [flash, setFlash] = useState<"hit" | "miss" | null>(null);
  const [shout, setShout] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [lastWrong, setLastWrong] = useState<{ drill: Drill; given: string } | null>(null);
  const [startBest, setStartBest] = useState(0);
  const recent = useRef<string[]>([]);
  const repStart = useRef(0);
  const feedId = useRef(0);
  const shoutTimer = useRef<ReturnType<typeof setTimeout>>();
  // Which rep is on screen, and the phase, as of now: an answer from an earlier rep (a boss rep
  // still being checked when the learner gave up or left) is ignored.
  const repNo = useRef(0);
  const phaseNow = useRef<Phase>("lobby");
  const runAt = useRef(0);
  const setPhase = (p: Phase) => {
    phaseNow.current = p;
    setPhaseState(p);
  };

  const poolFor = useCallback((m: DmMode) => (m === "interview" ? interviewPool : m === "warmup" ? warmupPool : topicPool), [interviewPool, warmupPool, topicPool]);
  const canStart = (m: DmMode) => (m === "deathmatch" ? quickCount >= MIN_RANKED : m === "warmup" ? dueCount > 0 : poolFor(m).length > 0);

  const nextRep = useCallback(
    (n: number, m: DmMode) => {
      const d = pickNext(poolFor(m), getState(), recent.current, n, m);
      repNo.current++;
      if (!d) {
        setPhase("cleared");
        return;
      }
      recent.current = [...recent.current, d.id].slice(-30);
      setDrill(d);
      repStart.current = performance.now();
    },
    [poolFor],
  );

  const start = (m: DmMode) => {
    if (!canStart(m)) return;
    setMode(m);
    setStreak(0);
    setRunBest(0);
    setReps(0);
    setKills(0);
    setHp(lives(m));
    setFeed([]);
    setLastWrong(null);
    setSaid(T("dm_started", { mode: modeName(m), n: lives(m), life_lives: T(lives(m) === 1 ? "dm_life" : "dm_lives") }));
    setStartBest(getState().dm.best[m]);
    recent.current = [];
    runAt.current = Date.now();
    setPhase("playing");
    nextRep(0, m);
  };

  // The run is saved after every answer, so leaving needs nothing more.
  const leave = () => setPhase("lobby");

  const answer = (rep: number, given: string, ok: boolean) => {
    if (!drill || rep !== repNo.current || phaseNow.current !== "playing") return;
    const ms = performance.now() - repStart.current;
    recordRep(drill, ok);
    const r = reps + 1;
    const st = ok ? streak + 1 : streak;
    const k = kills + (ok ? 1 : 0);
    const best = Math.max(runBest, st);
    recordRun({ at: runAt.current, mode, streak: best, reps: r, kills: k });
    setReps(r);
    setKills(k);
    setRunBest(best);
    setFeed((f) => [{ id: feedId.current++, topic: drill.topic, type: drill.type, ms, ok }, ...f].slice(0, 6));
    const sound = getState().settings.sound;
    if (ok) {
      setStreak(st);
      const c = callout(st);
      if (sound) blip(c ? "streak" : drill.type === "boss" ? "boss" : "hit");
      setFlash("hit");
      setSaid(T("dm_said_correct", { head: mode === "warmup" ? T("dm_cleared_n", { n: k }) : T("dm_streak_n", { n: st }), c: c ? " " + c : "" }));
      if (c) {
        setShout(c);
        clearTimeout(shoutTimer.current);
        shoutTimer.current = setTimeout(() => setShout(null), 1100);
      }
      setTimeout(() => setFlash(null), 220);
      nextRep(r, mode);
    } else {
      if (sound) blip("miss");
      clearTimeout(shoutTimer.current);
      setShout(null);
      const left = hp - 1;
      setFlash("miss");
      setSaid(left <= 0 ? T("dm_said_eliminated") : T("dm_said_wrong", { n: left, life_lives: T(left === 1 ? "dm_life" : "dm_lives") }));
      setTimeout(() => setFlash(null), 300);
      setLastWrong({ drill, given });
      setHp(left);
      if (left <= 0) setPhase("dead");
      else {
        setPhase("review");
        if (mode !== "warmup") setStreak(0);
      }
    }
  };

  const continueAfterReview = () => {
    setLastWrong(null);
    setPhase("playing");
    nextRep(reps, mode);
  };

  // Keys on the review, eliminated and cleared screens, and Esc to leave a run.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const t = e.target as HTMLElement | null;
      // Esc leaves a run from an answer box too, but not from the code editor (there it leaves the
      // editor) or the site menu (there it closes the menu).
      if (e.key === "Escape") {
        if (t?.isContentEditable || t?.closest("header")) return;
        if (phase === "playing" || phase === "review" || phase === "cleared") leave();
        else if (phase === "dead") setPhase("lobby");
        return;
      }
      // Typing, and Enter on a link or button, do what they'd do anywhere else.
      if (t && (t.isContentEditable || t.closest("input, textarea, select"))) return;
      if (e.key === "Enter" && t?.closest("a, button, summary")) return;
      const letters = getState().settings.keys;
      if (phase === "dead" && (e.key === "Enter" || (letters && (e.key === "r" || e.key === "R")))) {
        e.preventDefault();
        start(mode);
      } else if (phase === "review" && e.key === "Enter") {
        e.preventDefault();
        continueAfterReview();
      } else if (phase === "cleared" && e.key === "Enter") leave();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  // A new rep: keyboard focus goes to its question (typed answers focus their own box).
  useEffect(() => {
    if (phase !== "playing" || !drill) return;
    if (drill.type !== "predict" && drill.type !== "fill") document.getElementById("rep-prompt")?.focus({ preventScroll: false });
  }, [drill, phase, reps]);

  // After a miss, focus goes to the verdict, so a screen reader reads the review from the top.
  useEffect(() => {
    if (phase === "review" || phase === "dead") document.getElementById("death-title")?.focus();
    else if (phase === "cleared") document.getElementById("cleared-title")?.focus();
  }, [phase]);

  if (phase === "lobby") return <Lobby drills={drills} pool={topicPool} quickCount={quickCount} interviewCount={interviewPool.length} unlocked={unlocked} selected={topics} dueCount={dueCount} canRun={canRun} canStart={canStart} onStart={start} />;

  const score = mode === "warmup" ? kills : runBest;
  const best = Math.max(startBest, score);
  const newBest = score > startBest && score > 0;
  const rankedUp = mode === "deathmatch" && rankFor(runBest).index > rankFor(startBest).index;
  const rep = repNo.current;
  return (
    <div className={"dm" + (flash ? " dm-flash-" + flash : "")}>
      <h1 className="visually-hidden">{T("dm_run_of", { mode: modeName(mode) })}</h1>
      <div className="hud">
        <div className="hud-streak">
          <div className="hud-n">{mode === "warmup" ? kills : streak}</div>
          <div className="hud-l">{mode === "warmup" ? T("dm_hud_cleared") : T("dm_hud_streak")}</div>
        </div>
        <div className="hud-mid">
          <div className="hud-mode">{T("dm_hud_" + mode)}</div>
          <div className="hud-lives" role="img" aria-label={T("dm_lives_left_aria", { n: hp, life_lives: T(hp === 1 ? "dm_life" : "dm_lives") })}>
            {Array.from({ length: lives(mode) }).map((_, i) => (
              <Heart key={i} className={i < hp ? "icon life" : "icon life life-lost"} aria-hidden="true" />
            ))}
          </div>
          <div className="hud-sub">
            {T("dm_hud_best", { best, reps })}
            {mode !== "warmup" && poolFor(mode).some((d) => d.type === "boss") && <> · {T("dm_hud_boss_in", { n: BOSS_EVERY - (reps % BOSS_EVERY) })}</>}
          </div>
        </div>
        {(phase === "playing" || phase === "review") && (
          <button type="button" className="btn btn-ghost hud-quit" onClick={leave}>
            {T("dm_leave")} <kbd aria-hidden="true">Esc</kbd>
          </button>
        )}
      </div>
      {shout && (
        <div className="shout" aria-hidden="true">
          {shout}
        </div>
      )}
      <p className="visually-hidden" role="status" aria-live="polite">
        {said}
      </p>
      <div className="dm-grid">
        <div className="dm-main">
          {phase === "playing" && drill && <Rep key={drill.id + ":" + rep} drill={drill} onAnswer={(g, ok) => answer(rep, g, ok)} />}
          {phase === "review" && lastWrong && (
            <Death drill={lastWrong.drill} given={lastWrong.given} title={T("dm_hit_title")} sub={T("dm_hit_sub", { n: hp, life_lives: T(hp === 1 ? "dm_life" : "dm_lives"), tail: mode !== "warmup" ? T("dm_streak_again") : "" })}>
              <button type="button" className="btn btn-primary" onClick={continueAfterReview}>
                {T("dm_continue")} <kbd aria-hidden="true">↵</kbd>
              </button>
            </Death>
          )}
          {phase === "dead" && lastWrong && (
            <Death
              drill={lastWrong.drill}
              given={lastWrong.given}
              title={T("dm_eliminated")}
              sub={(mode === "warmup" ? T("dm_cleared_n", { n: kills }) : mode === "deathmatch" ? T("dm_streak_n", { n: runBest }) : T("dm_best_streak_run", { n: runBest })) + (newBest ? T("dm_new_best") : "") + (rankedUp ? T("dm_ranked_up", { rank: rankFor(runBest).rank.name }) : "")}
            >
              <button type="button" className="btn btn-primary" onClick={() => start(mode)}>
                {T("dm_respawn")} <kbd aria-hidden="true">↵</kbd>
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setPhase("lobby")}>
                {T("dm_lobby")} <kbd aria-hidden="true">Esc</kbd>
              </button>
              {newBest && mode === "deathmatch" && (
                <ShareButton
                  card={{ kicker: T("dm_share_kicker"), title: T("dm_share_title", { n: runBest }), lines: [T("dm_share_rank", { rank: rankFor(runBest).rank.name }), T("dm_share_line2")], file: "kotlin-arena-streak.png" }}
                  text={T("dm_share_text", { n: runBest, rank: rankFor(runBest).rank.name })}
                />
              )}
            </Death>
          )}
          {phase === "cleared" && (
            <div className="death cleared">
              <h2 tabIndex={-1} id="cleared-title">
                {mode === "warmup" ? T("dm_warmup_cleared") : T("dm_no_drills_left")}
              </h2>
              <p>{mode === "warmup" ? T("dm_warmup_cleared_p", { n: kills, review_reviews: T(kills === 1 ? "dm_review" : "dm_reviews") }) : T("dm_no_drills_left_p")}</p>
              <button type="button" className="btn btn-primary" onClick={leave}>
                {T("dm_back_to_lobby")}
              </button>
            </div>
          )}
        </div>
        <aside className="killfeed" aria-label={T("dm_recent_answers")}>
          {feed.map((k) => (
            <div key={k.id} className={"kf " + (k.ok ? "kf-ok" : "kf-bad")}>
              <span className="kf-icon">
                {k.ok ? k.type === "boss" ? <Skull className="icon" aria-hidden="true" /> : <Crosshair className="icon" aria-hidden="true" /> : <X className="icon" aria-hidden="true" />}
                <span className="visually-hidden">{T(k.ok ? "dm_hit" : "dm_miss")}</span>
              </span>
              <span className="kf-topic">{topicTitle(k.topic)}</span>
              <span className="kf-time">{(k.ms / 1000).toFixed(1)} s</span>
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- lobby
type LobbyProps = { drills: Drill[]; pool: Drill[]; quickCount: number; interviewCount: number; unlocked: string[]; selected: string[]; dueCount: number; canRun: boolean; canStart: (m: DmMode) => boolean; onStart: (m: DmMode) => void };

function Lobby({ drills, pool, quickCount, interviewCount, unlocked, selected, dueCount, canRun, canStart, onStart }: LobbyProps) {
  const T = useT();
  const s = useStore((x) => x);
  const modeName = (m: DmMode) => T("dm_mode_" + m);
  const r = rankFor(s.dm.best.deathmatch);
  const days = practiceStreak(s.dm.days);
  const off = s.settings.topicsOff;
  const first = modules[0];
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  // /deathmatch/?topic=<module id> (Topics A to Z links so): mark that topic's chip and scroll to it.
  // The learner's own choice of topics (saved in Settings) only changes when they press a button.
  const [params] = useSearchParams();
  const asked = params.get("topic") ?? "";
  const target = drills.some((d) => d.topic === asked) && modules.some((m) => m.id === asked) ? asked : "";
  const targetOpen = !!target && unlocked.includes(target);
  const targetOn = targetOpen && selected.includes(target);
  useEffect(() => {
    if (!target) return;
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`dm-topic-${target}`)?.scrollIntoView({ block: "center" })));
  }, [target]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // Only when nothing in particular has focus: Enter on a control or the runs table does its own thing.
      const t = e.target as HTMLElement | null;
      if (e.key !== "Enter" || e.repeat || (t && t !== document.body && t !== document.documentElement)) return;
      if (canStart("deathmatch")) onStart("deathmatch");
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  return (
    <div className="lobby practice-page">
      <div className="page-head">
        <h1>{T("dm_title")}</h1>
        <p className="muted">{T("dm_lobby_lead", { n: BOSS_EVERY })}</p>
        <p className="muted small">
          {T("dm_lobby_topics_1")}<Link to="/topics/">{T("dm_lobby_topics_link")}</Link>{T("dm_lobby_topics_2")}
        </p>
      </div>
      <div className="lobby-grid">
        <div className="rank-card">
          <div className="rank-emblem" data-tier={Math.floor((r.index / 17) * 4)} aria-hidden="true">
            <svg viewBox="0 0 64 64" width="56" height="56">
              <circle cx="32" cy="32" r="18" fill="none" stroke="currentColor" strokeWidth="4" />
              <path d="M32 6v14M32 44v14M6 32h14M44 32h14" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
            </svg>
          </div>
          <div>
            <div className="rank-name">{r.rank.name}</div>
            <div className="muted small">
              {T("dm_best_streak")} <b>{s.dm.best.deathmatch}</b>
              {r.next && <> · {T("dm_next_rank", { n: r.next.at })}</>}
            </div>
            <div className="muted small">
              {T("dm_lobby_stats", { kills: s.dm.kills, bosses: s.dm.bossKills })}{" "}
              {days > 0 ? (
                <>
                  <Flame className="icon" aria-hidden="true" /> {T("dm_day_streak", { n: days })}
                </>
              ) : (
                T("dm_no_streak")
              )}
            </div>
          </div>
        </div>

        {unlocked.length === 0 ? (
          <div className="card">
            <h2 className="h3">{T("dm_none_unlocked")}</h2>
            <p>{T("dm_none_unlocked_p")}</p>
            <div className="actions">
              {first && (
                <Link className="btn btn-primary" to={stepPath(first, first.steps[0])}>
                  {T("dm_start_lesson_1")}
                </Link>
              )}
              <Link className="btn" to="/placement/">
                {T("home_placement")}
              </Link>
              {interviewCount > 0 && (
                <button type="button" className="btn" onClick={() => onStart("interview")}>
                  {T("dm_try_interview")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="modes">
            <button type="button" className="mode mode-dm" onClick={() => onStart("deathmatch")} disabled={!canStart("deathmatch")}>
              <span className="mode-name">{T("dm_mode_deathmatch")}</span>
              <span className="mode-desc">{canStart("deathmatch") ? T("dm_dm_desc") : T("dm_dm_locked", { n: MIN_RANKED, k: quickCount })}</span>
              <span className="mode-best">{T("dm_best", { n: s.dm.best.deathmatch })}{canStart("deathmatch") ? T("dm_enter") : ""}</span>
            </button>
            <button type="button" className="mode" onClick={() => onStart("casual")} disabled={!canStart("casual")}>
              <span className="mode-name">{T("dm_mode_casual")}</span>
              <span className="mode-desc">{T("dm_casual_desc")}</span>
              <span className="mode-best">{T("dm_best", { n: s.dm.best.casual })}</span>
            </button>
            <button type="button" className="mode" onClick={() => onStart("warmup")} disabled={!canStart("warmup")}>
              <span className="mode-name">{T("dm_mode_warmup")}</span>
              <span className="mode-desc">{T("dm_warmup_desc")}</span>
              <span className="mode-best">{T("dm_due_now", { n: dueCount })}</span>
            </button>
            <button type="button" className="mode mode-iv" onClick={() => onStart("interview")} disabled={!canStart("interview")}>
              <span className="mode-name">{T("dm_mode_interview")}</span>
              <span className="mode-desc">{T("dm_interview_desc", { n: interviewCount })}</span>
              <span className="mode-best">{T("dm_best", { n: s.dm.best.interview })}</span>
            </button>
          </div>
        )}
      </div>

      <section className="card" aria-labelledby="maps-h">
        <div className="row-between">
          <h2 className="h3" id="maps-h">
            {T("dm_topics")}
          </h2>
          {unlocked.length > 1 && (
            <button type="button" className="linkish" onClick={() => patchSettings({ topicsOff: [] })}>
              {T("dm_select_all")}
            </button>
          )}
        </div>
        {target && (
          <p className="dm-topic-note small">
            <b>{topicTitle(target)}</b>{T("dm_topic_marked")}{" "}
            {!targetOpen ? (
              T("dm_topic_locked")
            ) : targetOn && selected.length === 1 ? (
              T("dm_topic_only")
            ) : (
              <>
                {targetOn ? T("dm_topic_in") : T("dm_topic_out")}
                <button type="button" className="linkish" onClick={() => patchSettings({ topicsOff: unlocked.filter((t) => t !== target) })}>
                  {T("dm_topic_only_this")}
                </button>
              </>
            )}
          </p>
        )}
        <div className="chips">
          {modules.map((m) => {
            const all = drills.filter((d) => d.topic === m.id);
            if (!all.length) return null;
            const isOpen = unlocked.includes(m.id);
            const on = isOpen && selected.includes(m.id);
            const open = all.filter((d) => drillUnlocked(s, d)).length;
            return (
              <button
                type="button"
                key={m.id}
                id={`dm-topic-${m.id}`}
                className={"chip" + (on ? " chip-on" : "") + (isOpen ? "" : " chip-locked") + (m.id === target ? " chip-target" : "")}
                disabled={!isOpen}
                aria-pressed={isOpen ? on : undefined}
                title={!isOpen ? T("dm_chip_locked") : open < all.length ? T("dm_chip_partial", { open, total: all.length }) : n(all.length, T("dm_drill"), T("dm_drills"))}
                onClick={() => {
                  // At least one topic stays in the rotation.
                  if (on && selected.length > 1) patchSettings({ topicsOff: [...new Set([...off.filter((t) => !selected.includes(t)), m.id])] });
                  else if (!on) patchSettings({ topicsOff: off.filter((t) => t !== m.id) });
                }}
              >
                {isOpen ? null : <Lock className="icon" aria-hidden="true" />}
                {moduleTitleSummary(m).title} <span className="chip-n">{open < all.length ? `${open}/${all.length}` : all.length}</span>
                {!isOpen && <span className="visually-hidden">{T("dm_locked_paren")}</span>}
              </button>
            );
          })}
        </div>
        <p className="muted small">
          {T("dm_rotation", { a: n(quickCount, T("dm_quick_drill"), T("dm_quick_drills")), b: pool.length > quickCount ? T("dm_rotation_and", { x: n(pool.length - quickCount, T("dm_boss_rep"), T("dm_boss_reps")) }) : "" })}
        </p>
        <div className="toggles">
          <label>
            <input type="checkbox" checked={s.settings.boss && canRun} disabled={!canRun} onChange={(e) => patchSettings({ boss: e.target.checked })} /> {T("dm_boss_toggle", { n: BOSS_EVERY })}{canRun ? "" : T("dm_boss_off")}
          </label>
          <label>
            <input type="checkbox" checked={s.settings.sound} onChange={(e) => patchSettings({ sound: e.target.checked })} /> {T("dm_sound")}
          </label>
          <label>
            <input type="checkbox" checked={s.settings.unlockAll} onChange={(e) => patchSettings({ unlockAll: e.target.checked })} /> {T("dm_unlock_all")}
          </label>
          <label>
            <input type="checkbox" checked={s.settings.keys} onChange={(e) => patchSettings({ keys: e.target.checked })} /> {T("dm_keys_toggle")}
          </label>
        </div>
      </section>

      {s.dm.runs.length > 0 && (
        <section className="card">
          <h2 className="h3" id="runs-h">
            {T("dm_recent_runs")}
          </h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-labelledby="runs-h">
            <table className="runs">
              <thead>
                <tr>
                  <th scope="col">{T("dm_th_when")}</th>
                  <th scope="col">{T("dm_th_mode")}</th>
                  <th scope="col">{T("dm_th_best_streak")}</th>
                  <th scope="col">{T("dm_th_right")}</th>
                  <th scope="col">{T("dm_th_reps")}</th>
                </tr>
              </thead>
              <tbody>
                {s.dm.runs.slice(0, 8).map((run, i) => (
                  <tr key={i}>
                    <td>{new Date(run.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                    <td>{modeName(run.mode)}</td>
                    <td>{run.streak}</td>
                    <td>{run.kills}</td>
                    <td>{run.reps}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
