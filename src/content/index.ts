// The course index (every page needs it) and each step's lesson, loaded when needed.
import { useEffect, useState } from "react";
import raw from "../generated/course.json";
import rawEs from "../generated/course-es.json";
import { getState, subscribe, useStore } from "../state/store";
import type { Challenge, CourseIndex, ModuleSummary, PlannedModule, Project, ProjectSummary, Step, StepSummary } from "./types";

export const course = raw as unknown as CourseIndex;
export const modules = course.modules;
export const plan = course.plan;
export const moduleById = new Map(modules.map((m) => [m.id, m]));

// ---------------------------------------------------------------- Spanish (es)
// What content exists in Spanish (scripts/build-content-es.mjs): sparse, keyed by id, so anything
// missing falls back to English at runtime.
export type CourseEsIndex = {
  modules: { id: string; title?: string; summary?: string; steps: { id: string; slug: string; title?: string; lesson?: boolean }[] }[];
  plan: { id: string; title?: string }[];
  projects?: { id: string; title?: string; summary?: string; milestones: { id: string; title?: string }[] }[];
};
const courseEs = rawEs as unknown as CourseEsIndex;
const moduleEsById = new Map(courseEs.modules.map((m) => [m.id, m]));
const stepEsById = new Map(courseEs.modules.flatMap((m) => m.steps.map((s) => [s.id, s] as const)));
const projectEsById = new Map((courseEs.projects ?? []).map((p) => [p.id, p]));

/** The learner's interface language (src/state/store.ts), as a hook. */
export function useLang(): "en" | "es" {
  return useStore((s) => s.settings.lang);
}

/** A module's Spanish title and summary, or undefined when they don't exist. */
export function moduleEs(id: string): { title?: string; summary?: string } {
  const m = moduleEsById.get(id);
  return m ? { title: m.title, summary: m.summary } : {};
}

/** A step's Spanish title, or undefined (used by titles and navigation the lesson isn't loaded for). */
export function stepTitleEs(stepId: string): string | undefined {
  return stepEsById.get(stepId)?.title;
}

/** A step title in the current language: the Spanish one when it exists, English otherwise. */
export function stepTitle(step: { id: string; title: string }): string {
  return getState().settings.lang === "es" ? (stepEsById.get(step.id)?.title ?? step.title) : step.title;
}

/** A plan entry's title in the current language (Spanish only has titles there). */
export function planTitle(p: { id: string; title: string }): string {
  return getState().settings.lang === "es" ? (courseEs.plan.find((x) => x.id === p.id)?.title ?? p.title) : p.title;
}

/** A module's title and summary in the current language (see stepTitle). */
export function moduleTitleSummary(m: { id: string; title: string; summary: string }): { title: string; summary: string } {
  const es = getState().settings.lang === "es" ? moduleEsById.get(m.id) : undefined;
  return es?.title ? { title: es.title, summary: es.summary ?? m.summary } : { title: m.title, summary: m.summary };
}

/** The address of a step's Spanish lesson file, or null when the step has none (fall back to English). */
export function lessonUrlEs(moduleId: string, s: StepSummary): string | null {
  if (!stepEsById.get(s.id)?.lesson) return null;
  return `${import.meta.env.BASE_URL}lessons/${moduleId}/${s.slug}-${s.hash}-es.json`;
}

// Addresses end with a slash, like the pre-rendered pages (/learn/printing/first-program/index.html).
export const modulePath = (m: { id: string }) => `/learn/${m.id}/`;
export const stepPath = (m: { id: string }, s: { slug: string }) => `/learn/${m.id}/${s.slug}/`;

/** A step's challenges: its own exercise first, then the others. */
export function challengesOf(step: Step): Challenge[] {
  return [step, ...step.more];
}

export const totalSteps = modules.reduce((a, m) => a + m.steps.length, 0);
export const totalChallenges = modules.reduce((a, m) => a + m.steps.reduce((b, s) => b + s.challenges, 0), 0);

// ---------------------------------------------------------------- steps
// Each step's lesson and challenges are a file of their own, fetched when the step is opened. The
// hash in its name changes with its content, so a saved copy is never out of date. In Spanish the
// file is the same name with -es (lessonUrlEs); a step without one falls back to English.
const loaded = new Map<string, Step>();
const loading = new Map<string, Promise<Step | null>>();
const stepSummary = (moduleId: string, slug: string) => moduleById.get(moduleId)?.steps.find((s) => s.slug === slug);

/** The address of a step's lesson file. */
export const lessonUrl = (moduleId: string, s: StepSummary) => `${import.meta.env.BASE_URL}lessons/${moduleId}/${s.slug}-${s.hash}.json`;

/** Thrown when a lesson file isn't on the site: the site was updated since this page was opened. */
export class LessonGone extends Error {}

/** Loads a step's lesson (cached). Resolves with null for an unknown step. */
export function loadStep(moduleId: string, slug: string): Promise<Step | null> {
  const summary = stepSummary(moduleId, slug);
  if (!summary) return Promise.resolve(null);
  const key = summary.id;
  const have = loaded.get(key);
  if (have) return Promise.resolve(have);
  let p = loading.get(key);
  if (!p) {
    // The lesson the learner should see: Spanish when it exists and the language is es, English
    // otherwise (getState, not a hook, so non-React callers can load too).
    let url = lessonUrl(moduleId, summary);
    if (getState().settings.lang === "es") {
      const es = lessonUrlEs(moduleId, summary);
      if (es) url = es;
    }
    p = fetch(url)
      .then((res) => {
        if (res.status === 404) throw new LessonGone(res.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<Step>;
      })
      .then((step) => {
        loaded.set(key, step);
        return step;
      });
    // A failed load (offline, for example) is tried again next time.
    p.catch(() => loading.delete(key));
    loading.set(key, p);
  }
  return p;
}

// The lesson cache is per language: switching drops it, so the other language's files load fresh
// (a step shown before the switch keeps its language until it's reloaded, like a page would).
{
  let lang = getState().settings.lang;
  subscribe(() => {
    const now = getState().settings.lang;
    if (now === lang) return;
    lang = now;
    loaded.clear();
    loading.clear();
    loadedProjects.clear();
    loadingProjects.clear();
  });
}

/** Runs `fn` when the browser has nothing else to do; returns a function that cancels it. */
function whenIdle(fn: () => void): () => void {
  if ("requestIdleCallback" in window) {
    const id = requestIdleCallback(fn, { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 1500);
  return () => clearTimeout(id);
}

/**
 * Fetches a module's steps in the background, when the browser has nothing else to do, so moving
 * to any of them is instant (the steps in `first` right away).
 */
export function prefetchModule(moduleId: string, first: string[] = []) {
  const m = moduleById.get(moduleId);
  if (!m) return () => {};
  for (const slug of first) loadStep(moduleId, slug).catch(() => {});
  return whenIdle(() => {
    for (const s of m.steps) loadStep(moduleId, s.slug).catch(() => {});
  });
}

/**
 * Fetches one step in the background, when the browser has nothing else to do (a "Continue" link's),
 * and `code`, the lesson page's own code, so the step shows at once when it's opened.
 */
export function prefetchStep(moduleId: string, slug: string, code?: () => Promise<unknown>) {
  return whenIdle(() => {
    loadStep(moduleId, slug).catch(() => {});
    code?.().catch(() => {});
  });
}

/**
 * A step's lesson: undefined while loading, null when there's no such step, "error" when loading
 * failed, "gone" when the site was updated since this page was opened. `waited` is true when the
 * lesson had to be fetched after the step was opened (a loading message was on screen).
 */
export function useStep(moduleId: string, slug: string): { step: Step | null | undefined | "error" | "gone"; waited: boolean } {
  const summary = stepSummary(moduleId, slug);
  const key = summary?.id ?? "";
  const now = () => (summary ? loaded.get(key) : null);
  type State = { key: string; step: Step | null | undefined | "error" | "gone"; waited: boolean };
  const [state, setState] = useState<State>(() => ({ key, step: now(), waited: false }));
  useEffect(() => {
    let live = true;
    const have = now();
    if (have !== undefined) setState((s) => (s.key === key && s.step === have ? s : { key, step: have, waited: false }));
    else {
      setState((s) => (s.key === key && s.step === undefined ? s : { key, step: undefined, waited: true }));
      loadStep(moduleId, slug).then(
        (step) => live && setState({ key, step, waited: true }),
        (e) => live && setState({ key, step: e instanceof LessonGone ? "gone" : "error", waited: true }),
      );
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Right after a move to another step, before the effect runs: that step, if it's loaded already.
  return state.key === key ? state : { step: now(), waited: false };
}

export const COURSE_NAMES: Record<PlannedModule["course"], string> = {
  I: "Java Programming I",
  II: "Java Programming II",
  extra: "Extra modules",
};

/** The plan grouped by course and then by MOOC part. */
export function planByCourse(): { course: PlannedModule["course"]; parts: { part: number | null; modules: PlannedModule[] }[] }[] {
  const out: ReturnType<typeof planByCourse> = [];
  for (const m of plan) {
    let c = out.find((x) => x.course === m.course);
    if (!c) out.push((c = { course: m.course, parts: [] }));
    let p = c.parts.find((x) => x.part === m.part);
    if (!p) c.parts.push((p = { part: m.part, modules: [] }));
    p.modules.push(m);
  }
  return out;
}

// ---------------------------------------------------------------- projects
export const projects: ProjectSummary[] = course.projects ?? [];
export const projectById = new Map(projects.map((p) => [p.id, p]));
export const projectPath = (p: { id: string }) => `/projects/${p.id}/`;
/** The planned module a project comes after (the last one whose topics it needs). */
export const projectAfter = (p: { after: string }) => plan.find((m) => m.id === p.after);

/** The address of a project's file (its intro and milestones). */
export const projectUrl = (p: ProjectSummary) => `${import.meta.env.BASE_URL}lessons/projects/${p.id}-${p.hash}.json`;

/** Whether a project has a Spanish file to load instead (its title or summary is translated). */
export const projectHasEs = (p: ProjectSummary): boolean => !!projectEsById.get(p.id)?.title;

/** The address of a project's Spanish file, or null when it has none (fall back to English). */
export function projectUrlEs(p: ProjectSummary): string | null {
  if (!projectHasEs(p)) return null;
  return `${import.meta.env.BASE_URL}lessons/projects/${p.id}-${p.hash}-es.json`;
}

/** A project's title and summary in the current language (see stepTitle). */
export function projectTitleSummary(p: { id: string; title: string; summary: string }): { title: string; summary: string } {
  const es = getState().settings.lang === "es" ? projectEsById.get(p.id) : undefined;
  return es?.title ? { title: es.title, summary: es.summary ?? p.summary } : { title: p.title, summary: p.summary };
}

/** A project milestone's title in the current language (see stepTitle). */
export function milestoneTitle(projectId: string, m: { id: string; title: string }): string {
  const es = getState().settings.lang === "es" ? projectEsById.get(projectId)?.milestones.find((x) => x.id === m.id) : undefined;
  return es?.title ?? m.title;
}

const loadedProjects = new Map<string, Project>();
const loadingProjects = new Map<string, Promise<Project | null>>();

/** Loads a project's file (cached). Resolves with null for an unknown project. */
export function loadProject(id: string): Promise<Project | null> {
  const summary = projectById.get(id);
  if (!summary) return Promise.resolve(null);
  const have = loadedProjects.get(id);
  if (have) return Promise.resolve(have);
  let p = loadingProjects.get(id);
  if (!p) {
    // The project file the learner should see: Spanish when it exists and the language is es, like
    // a step's lesson (loadStep).
    let url = projectUrl(summary);
    if (getState().settings.lang === "es") {
      const es = projectUrlEs(summary);
      if (es) url = es;
    }
    p = fetch(url)
      .then((res) => {
        if (res.status === 404) throw new LessonGone(res.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<Project>;
      })
      .then((project) => {
        loadedProjects.set(id, project);
        return project;
      });
    p.catch(() => loadingProjects.delete(id));
    loadingProjects.set(id, p);
  }
  return p;
}

/** A project's file: undefined while loading, null for no such project, "error" or "gone" (as useStep). */
export function useProject(id: string): { project: Project | null | undefined | "error" | "gone"; waited: boolean } {
  type State = { id: string; project: Project | null | undefined | "error" | "gone"; waited: boolean };
  const now = () => (projectById.has(id) ? loadedProjects.get(id) : null);
  const [state, setState] = useState<State>(() => ({ id, project: now(), waited: false }));
  useEffect(() => {
    let live = true;
    const have = now();
    if (have !== undefined) setState((s) => (s.id === id && s.project === have ? s : { id, project: have, waited: false }));
    else {
      setState((s) => (s.id === id && s.project === undefined ? s : { id, project: undefined, waited: true }));
      loadProject(id).then(
        (project) => live && setState({ id, project, waited: true }),
        (e) => live && setState({ id, project: e instanceof LessonGone ? "gone" : "error", waited: true }),
      );
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return state.id === id ? state : { project: now(), waited: false };
}

export type { ModuleSummary };
