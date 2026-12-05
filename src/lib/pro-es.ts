// The Pro Track's Spanish copy: the build's src/generated/pro-track-es.json (made by
// scripts/build-content-es.mjs from content/es/pro-track/), laid on top of the English
// virtual:pro-track modules at runtime. The zip and the GitHub folder are the same in both
// languages; ids, hours and the checklist ids never change, only the text.
import proTrackEs from "../generated/pro-track-es.json";
import { getState } from "../state/store";
import type { ProPageData, ProProject } from "./pro";

/** One project's Spanish copy as the build has it (all fields optional: whatever is missing falls back to English). */
export type ProEsEntry = {
  id: string;
  title?: string;
  summary?: string;
  summaryHtml?: string;
  hours?: string;
  practices?: { module: string; what: string }[];
  checklist?: { id: string; text: string; html: string }[];
  sections?: Partial<ProPageData["sections"]>;
};

const esById = new Map<string, ProEsEntry>((proTrackEs as ProEsEntry[]).map((x) => [x.id, x]));

/** A project's title and summary in the current language (English when it has no Spanish copy). */
export function proProjectTitleSummary(p: ProProject): { title: string; summary: string } {
  const es = getState().settings.lang === "es" ? esById.get(p.id) : undefined;
  return es?.title ? { title: es.title, summary: es.summary ?? p.summary } : { title: p.title, summary: p.summary };
}

/** A project's page data in the current language: Spanish text where it exists, the English page otherwise. */
export function proPageEs(id: string, page: ProPageData): ProPageData {
  const es = getState().settings.lang === "es" ? esById.get(id) : undefined;
  if (!es) return page;
  return {
    ...page,
    summaryHtml: es.summaryHtml ?? page.summaryHtml,
    practices: es.practices ?? page.practices,
    checklist: es.checklist ?? page.checklist,
    sections: { ...page.sections, ...es.sections },
  };
}