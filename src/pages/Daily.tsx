// The daily challenge: one drill a day, the same for everyone on the same date (it changes at local
// midnight). The first answer counts toward the streak, right or wrong. It's kept apart from
// Deathmatch: answering it doesn't unlock the drill there or change its review schedule.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, X } from "lucide-react";
import { useDrills } from "../content/drills";
import type { Drill } from "../content/types";
import { localDay, update, useStore } from "../state/store";
import { dailyStreak, topicTitle } from "../practice/engine";
import { Death, Rep } from "../practice/Reps";
import { useTitle } from "../lib/title";
import { useT } from "../i18n";

/** The day's drill: a hash of the date picks one of the quick drills. */
export function dailyDrill(drills: Drill[], day: string): Drill | null {
  const pool = drills.filter((d) => d.type !== "boss").sort((a, b) => a.id.localeCompare(b.id));
  if (!pool.length) return null;
  let h = 2166136261;
  for (const c of day) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return pool[h % pool.length];
}

export default function Daily() {
  const T = useT();
  useTitle(T("daily_title"));
  const set = useDrills();
  // The date the page was opened: a question answered after midnight still counts for it.
  const [day] = useState(localDay);
  const daily = useStore((s) => s.daily);
  const drill = useMemo(() => (set && set !== "error" ? dailyDrill(set.drills, day) : null), [set, day]);
  const done = day in daily;
  const streak = dailyStreak(daily);
  const last14 = Array.from({ length: 14 }, (_, k) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - k));
    const key = localDay(d);
    return { key, state: key in daily ? (daily[key] ? "right" : "wrong") : "none", label: d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) };
  });
  // The typed answer is kept for this visit only; the result (right or wrong) is saved.
  const givenKey = `kotlin-arena-daily-${day}`;
  let given = "";
  try {
    given = sessionStorage.getItem(givenKey) ?? "";
  } catch {
    /* ignore */
  }

  return (
    <div className="narrow practice-page">
      <div className="page-head">
        <h1>{T("daily_title")}</h1>
        <p className="muted">{T("daily_lead")}</p>
      </div>
      <div className="daily-head">
        <div className="stat">
          <div className="stat-n">{streak}</div>
          <div className="stat-l">{T("daily_day_streak")}</div>
        </div>
        <ol className="daily-days" aria-label={T("daily_last14")}>
          {last14.map((d) => (
            <li key={d.key} className={"dday dday-" + d.state} title={d.label}>
              {d.state === "right" ? <Check className="icon" aria-hidden="true" /> : d.state === "wrong" ? <X className="icon" aria-hidden="true" /> : null}
              <span className="visually-hidden">
                {d.label}: {d.state === "none" ? T("daily_not_played") : d.state === "right" ? T("daily_solved") : T("daily_missed")}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {set === undefined ? (
        <p className="muted">{T("daily_loading")}</p>
      ) : set === "error" || !drill ? (
        <p className="banner banner-fail" role="alert">
          {T("daily_load_error")}
        </p>
      ) : !done ? (
        <>
          <p className="muted small">{T("daily_topic", { topic: topicTitle(drill.topic) })}</p>
          <Rep
            drill={drill}
            onAnswer={(g, ok) => {
              try {
                sessionStorage.setItem(givenKey, g);
              } catch {
                /* ignore */
              }
              update((s) => ({ ...s, daily: { ...s.daily, [day]: ok } }));
              requestAnimationFrame(() => document.getElementById("death-title")?.focus());
            }}
          />
        </>
      ) : (
        <Death drill={drill} given={given} cleared={daily[day]} title={daily[day] ? T("daily_solved_title") : T("daily_not_this_time")} sub={daily[day] ? T("daily_streak_sub", { n: streak, day_days: T(streak === 1 ? "daily_day" : "daily_days") }) : T("daily_streak_counts")}>
          <Link className="btn btn-primary" to="/deathmatch/">
            {T("daily_keep_going")}
          </Link>
          <Link className="btn btn-ghost" to="/learn/">
            {T("daily_back_lessons")}
          </Link>
        </Death>
      )}
    </div>
  );
}
