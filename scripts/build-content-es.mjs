// Builds the Spanish (es) content artifacts from the English ones plus the overlays in content/es/.
// It never compiles anything: code, tests, seeds, solutions, hashes all come from the English build
// artifacts (src/generated/course.json and public/lessons/), so they can never drift. It only
// rewrites the prose fields the overlays give: module titles and summaries, step titles, lesson
// text (which carries the task, the part after "**Your turn:**"), tasks and hints of the extra
// challenges, topic explanations, drill and placement prose.
//
// Outputs:
//   src/generated/course-es.json        sparse by id: {modules: [{id, title?, summary?,
//                                       steps: [{id, slug, title?}]}], plan: [{id, title?}]}
//   public/lessons/<module>/<slug>-<hash>-es.json   the lesson with Spanish prose, English code
//   src/generated/topics-es.json        [{term, about}] for the translated topics
//   src/generated/drills-es.json        {drills: {id: {why?, prompt?}}, placement: {id: {why?, prompt?}}}
//
// Overlay sources (content/es/):
//   course.es.yaml      {modules: {<module id>: {title}}} (module titles, one place for the plan
//                       and the module list)
//   modules/*.yaml       same shape as content/modules/<file>.yaml, prose fields only:
//                       {id, summary?, steps: [{id, slug, title?, text?, hints?, more: [{task?, hints?}]}]}
//                       (the lesson's task lives in text, as in English, after "**Tu turno:**").
//                       Any field may be left out; a step with no text and no title produces no -es
//                       lesson file, so the runtime falls back to the English one.
//   topics.es.yaml      {topics: [{term, about}]} (term must exist in src/generated/topics.json)
//   drills/<topic>.yaml same shape as content/drills/<topic>.yaml, prose fields only:
//                       {topic, drills: [{after, why?, prompt?}]}, matched to the English drills of
//                       that topic in file order
//   placement.es.yaml   {placement: [{id?, why?, prompt?}]}, matched in order (id optional)
//
// Unknown module/step/topic ids in an overlay are always an error. English entries with no overlay
// are a warning (missing Spanish falls back to English at runtime), an error with --strict. --check
// writes nothing and exits 1 if the generated artifacts are out of date with their sources (for CI).
//
// Usage: node scripts/build-content-es.mjs [--strict] [--check]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ES = path.join(ROOT, "content", "es");
const GENERATED = path.join(ROOT, "src", "generated");
const LESSONS = path.join(ROOT, "public", "lessons");

const strict = process.argv.includes("--strict");
const check = process.argv.includes("--check");
const warnings = [];
const fail = (msg) => {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
};
const warn = (msg) => {
  if (strict) fail(msg);
  warnings.push(msg);
};

const readYaml = (file) => YAML.parse(fs.readFileSync(file, "utf8"));
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

// --------------------------------------------------------------- overlays
const modulesDir = path.join(ES, "modules");
const courseTitles = new Map(); // module id -> Spanish title (course.es.yaml)
const moduleOverlays = new Map(); // module id -> overlay steps (modules/*.yaml)
const topicsOverlay = new Map(); // term -> about (topics.es.yaml)
const drillOverlays = new Map(); // drill id -> {why?, prompt?} (drills/*.yaml)
const placementOverlay = []; // {id?, why?, prompt?} (placement.es.yaml), in file order

const overlayNames = fs.existsSync(ES) ? fs.readdirSync(ES) : [];
const esFile = (base) => (overlayNames.includes(base) ? path.join(ES, base) : null);
const courseEsFile = esFile("course.es.yaml");
if (courseEsFile)
  for (const [id, m] of Object.entries(readYaml(courseEsFile)?.modules ?? {})) {
    if (!m?.title) fail(`es overlay course.es.yaml: module "${id}" has no title`);
    courseTitles.set(id, m.title);
  }

if (fs.existsSync(modulesDir))
  for (const f of fs.readdirSync(modulesDir).filter((x) => /\.ya?ml$/.test(x))) {
    const rel = `content/es/modules/${f}`;
    const raw = readYaml(path.join(modulesDir, f));
    if (!raw?.id) fail(`es overlay ${rel}: no module id`);
    if (moduleOverlays.has(raw.id)) fail(`es overlay: module "${raw.id}" appears in two files`);
    if (courseTitles.has(raw.id) && raw.title) fail(`es overlay: module "${raw.id}" has a title in ${rel} and in course.es.yaml; titles live in course.es.yaml`);
    moduleOverlays.set(raw.id, raw);
  }

const topicsFile = esFile("topics.es.yaml");
if (topicsFile)
  for (const t of readYaml(topicsFile)?.topics ?? []) {
    if (!t?.term) fail(`es overlay topics.es.yaml: a topic has no term`);
    if (!t.about) fail(`es overlay topics.es.yaml: topic "${t.term}" has no about`);
    if (topicsOverlay.has(t.term)) fail(`es overlay topics.es.yaml: term "${t.term}" appears twice`);
    topicsOverlay.set(t.term, t.about);
  }

const drillTopics = new Map(); // topic -> [{after, why?, prompt?}] (drills/*.yaml), in file order
const drillsDir = path.join(ES, "drills");
// id -> slug for every step of every module, for accepting slugs in drill `after` fields.
const slugsById = new Map(
  readJson(path.join(GENERATED, "course.json"))
    .modules.flatMap((m) => m.steps.map((s) => [s.id, s.slug])),
);
if (fs.existsSync(drillsDir))
  for (const f of fs.readdirSync(drillsDir).filter((x) => /\.ya?ml$/.test(x))) {
    const rel = `content/es/drills/${f}`;
    const raw = readYaml(path.join(drillsDir, f));
    if (!raw?.topic) fail(`es overlay ${rel}: no topic`);
    const en = readYaml(path.join(ROOT, "content", "drills", f));
    if (en?.topic !== raw.topic) fail(`es overlay ${rel}: topic "${raw.topic}" doesn't match content/drills/${f} (${en?.topic})`);
    if ((en?.drills?.length ?? 0) !== (raw.drills?.length ?? -1)) fail(`es overlay ${rel}: content/drills/${f} has ${en?.drills?.length ?? 0} drill(s) but the overlay has ${raw.drills?.length ?? 0}`);
    if (drillTopics.has(raw.topic)) drillTopics.get(raw.topic).push(...raw.drills);
    else drillTopics.set(raw.topic, raw.drills);
  }

const placementFile = esFile("placement.es.yaml");
if (placementFile) placementOverlay.push(...(readYaml(placementFile)?.placement ?? []));

// In-course projects (content/projects/*.yaml): same overlay idea as modules, prose only. The
// overlay's id/after must be the English ones, milestone ids in order, and per milestone only
// title/task/hints (never the code fields).
const projectsDir = path.join(ES, "projects");
const projectOverlays = new Map(); // project id -> overlay
if (fs.existsSync(projectsDir))
  for (const f of fs.readdirSync(projectsDir).filter((x) => /\.ya?ml$/.test(x))) {
    const rel = `content/es/projects/${f}`;
    const raw = readYaml(path.join(projectsDir, f));
    if (!raw?.id) fail(`es overlay ${rel}: no project id`);
    if (projectOverlays.has(raw.id)) fail(`es overlay: project "${raw.id}" appears in two files`);
    projectOverlays.set(raw.id, raw);
  }

// --------------------------------------------------------------- course index
const course = readJson(path.join(GENERATED, "course.json"));
const knownModules = new Set(course.modules.map((m) => m.id));
for (const id of courseTitles.keys()) if (!knownModules.has(id)) fail(`es overlay course.es.yaml: module "${id}" doesn't exist`);
for (const id of moduleOverlays.keys()) if (!knownModules.has(id)) fail(`es overlay modules/*: module "${id}" doesn't exist`);

const courseEs = { modules: [], plan: [] };
for (const m of course.modules) {
  const o = moduleOverlays.get(m.id);
  const title = courseTitles.get(m.id);
  const out = { id: m.id, steps: [] };
  if (title) out.title = title;
  if (o?.summary) out.summary = o.summary;
  if (!title && !o) warn(`module "${m.id}" has no Spanish overlay`);
  if (o) {
    const known = new Set(m.steps.map((s) => s.id));
    for (const s of o.steps ?? []) {
      if (!known.has(s.id)) fail(`es overlay: module "${m.id}" has a step "${s.id}" that doesn't exist (known: ${m.steps.map((x) => x.id).join(", ")})`);
      if (s.slug !== m.steps.find((x) => x.id === s.id)?.slug) fail(`es overlay: step "${s.id}" has slug "${s.slug}" but the English one is "${m.steps.find((x) => x.id === s.id)?.slug}"`);
    }
  }
  for (const s of m.steps) {
    const so = o?.steps?.find((x) => x.id === s.id);
    if (o && !so) warn(`step "${s.id}" has no Spanish overlay`);
    const hasLesson = !!(so && (so.text || so.hints || so.more));
    out.steps.push({ id: s.id, slug: s.slug, ...(so?.title ? { title: so.title } : {}), ...(hasLesson ? { lesson: true } : {}) });
  }
  courseEs.modules.push(out);
}
for (const p of course.plan) courseEs.plan.push({ id: p.id, ...(courseTitles.get(p.id) ? { title: courseTitles.get(p.id) } : {}) });

// The projects' Spanish titles and summaries are sparse by id in course-es.json (filled in with
// the lesson files below, where the written files are tracked).

// --------------------------------------------------------------- lesson files
// Only the prose fields (title, text and hints of the lesson, task and hints of the `more`
// challenges) come from the overlay; everything else, above all the code fields, is the English
// file untouched. The name is the English one with -es appended, so lessonUrl logic stays trivial.
const lessonFiles = new Set();
let lessonsEs = 0;
const lessonTexts = new Map(); // rel path -> the exact text this build writes (for --check)
for (const m of course.modules) {
  const o = moduleOverlays.get(m.id);
  for (const s of m.steps) {
    const so = o?.steps?.find((x) => x.id === s.id);
    if (!so || (!so.title && !so.text && !so.hints && !so.more)) continue;
    const enFile = path.join(LESSONS, m.id, `${s.slug}-${s.hash}.json`);
    if (!fs.existsSync(enFile)) fail(`missing English lesson file: ${path.relative(ROOT, enFile)} (run npm run content first)`);
    const step = readJson(enFile);
    if (so.title) step.title = so.title;
    if (so.text) {
      // The task lives in the lesson text after the "**Your turn:**" paragraph; the Spanish text
      // carries it the same way ("**Tu turno:**"), so the step's task must follow.
      const enTask = step.text.split("**Your turn:**")[1];
      const esTask = so.text.split("**Tu turno:**")[1];
      if (enTask && !esTask) fail(`es overlay: step "${s.id}" has a task ("**Your turn:**" paragraph) in English but none ("**Tu turno:**") in Spanish`);
      step.text = so.text;
      if (esTask) {
        // Same shape as the English task: trimmed, one trailing newline, capitalized.
        const trimmed = esTask.trim();
        step.task = trimmed.charAt(0).toUpperCase() + trimmed.slice(1) + "\n";
      }
    }
    if (so.hints) {
      if (!Array.isArray(so.hints) || so.hints.length !== (step.hints?.length ?? 0))
        fail(`es overlay: step "${s.id}" has ${step.hints?.length ?? 0} hint(s) in English but ${so.hints?.length} in Spanish`);
      step.hints = so.hints;
    }
    if (so.more) {
      if (so.more.length !== (step.more?.length ?? 0))
        fail(`es overlay: step "${s.id}" has ${step.more?.length ?? 0} extra challenge(s) in English but ${so.more.length} in Spanish`);
      so.more.forEach((mo, i) => {
        if (mo.task) step.more[i].task = mo.task;
        if (mo.hints) {
          if (!Array.isArray(mo.hints) || mo.hints.length !== (step.more[i].hints?.length ?? 0))
            fail(`es overlay: step "${s.id}", extra challenge ${i + 1}, has ${step.more[i].hints?.length ?? 0} hint(s) in English but ${mo.hints?.length} in Spanish`);
          step.more[i].hints = mo.hints;
        }
      });
    }
    const file = path.join(LESSONS, m.id, `${s.slug}-${s.hash}-es.json`);
    lessonFiles.add(file);
    lessonTexts.set(path.relative(ROOT, file), JSON.stringify(step));
    lessonsEs++;
  }
}

// --------------------------------------------------------------- projects
// Like the lesson files above, prose only: the English project file (its code, tests and hashes
// never move) with the overlay's title, summary, intro and per-milestone title/task/hints.
{
  const courseProjects = course.projects ?? [];
  for (const id of projectOverlays.keys()) if (!courseProjects.some((p) => p.id === id)) fail(`es overlay projects/*: project "${id}" doesn't exist (known: ${courseProjects.map((p) => p.id).join(", ")})`);
  const projectIndexEs = [];
  let projectsEs = 0;
  for (const p of courseProjects) {
    const o = projectOverlays.get(p.id);
    if (!o) {
      warn(`project "${p.id}" has no Spanish overlay`);
      continue;
    }
    if (o.after && o.after !== p.after) fail(`es overlay projects/*: project "${p.id}" is after "${o.after}" but the English one is after "${p.after}"`);
    const enFile = path.join(LESSONS, "projects", `${p.id}-${p.hash}.json`);
    if (!fs.existsSync(enFile)) fail(`missing English project file: ${path.relative(ROOT, enFile)} (run npm run content first)`);
    const project = readJson(enFile);
    if (o.title) project.title = o.title;
    if (o.summary) project.summary = o.summary;
    if (o.intro) project.intro = o.intro;
    const overlayMilestones = o.milestones ?? [];
    if (overlayMilestones.length !== project.milestones.length)
      fail(`es overlay projects/*: project "${p.id}" has ${project.milestones.length} milestone(s) in English but ${overlayMilestones.length} in Spanish`);
    const msOut = [];
    overlayMilestones.forEach((mo, i) => {
      const en = project.milestones[i];
      if (mo.id !== en.id) fail(`es overlay projects/*: project "${p.id}", milestone ${i + 1}, has id "${mo?.id}" but the English one is "${en.id}"`);
      if (mo.title) en.title = mo.title;
      if (mo.task) en.task = mo.task;
      if (mo.hints) {
        if (!Array.isArray(mo.hints) || mo.hints.length !== (en.hints?.length ?? 0))
          fail(`es overlay projects/*: project "${p.id}", milestone ${i + 1}, has ${en.hints?.length ?? 0} hint(s) in English but ${mo.hints.length} in Spanish`);
        en.hints = mo.hints;
      }
      msOut.push({ id: en.id, ...(mo.title ? { title: mo.title } : {}) });
    });
    const file = path.join(LESSONS, "projects", `${p.id}-${p.hash}-es.json`);
    lessonFiles.add(file);
    lessonTexts.set(path.relative(ROOT, file), JSON.stringify(project));
    projectsEs++;
    projectIndexEs.push({ id: p.id, ...(o.title ? { title: o.title } : {}), ...(o.summary ? { summary: o.summary } : {}), milestones: msOut });
  }
  if (projectIndexEs.length) courseEs.projects = projectIndexEs;
  if (projectsEs) console.log(`es projects: ${projectsEs}/${courseProjects.length}`);
}

// --------------------------------------------------------------- topics
const topics = readJson(path.join(GENERATED, "topics.json"));
const knownTerms = new Set(topics.map((t) => t.term));
for (const term of topicsOverlay.keys()) if (!knownTerms.has(term)) fail(`es overlay topics.es.yaml: topic "${term}" doesn't exist in src/generated/topics.json`);
const topicsEs = [];
for (const t of topics) {
  const about = topicsOverlay.get(t.term);
  if (about) topicsEs.push({ term: t.term, about });
}

// --------------------------------------------------------------- drills, placement
const drillSet = readJson(path.join(GENERATED, "drills.json"));
// The drill overlays are matched to the English drills of their topic in file order (the ids, like
// printing-3, needn't be in the overlay: the build checks each one's `after` step instead).
{
  const byTopic = new Map(); // topic -> [drill, ...] in generated (file) order
  for (const d of drillSet.drills) {
    const list = byTopic.get(d.topic) ?? [];
    list.push(d);
    byTopic.set(d.topic, list);
  }
  for (const [topic, drills] of drillTopics) {
    const en = byTopic.get(topic);
    if (!en) fail(`es overlay drills: topic "${topic}" has no English drills`);
    if (drills.length > en.length) fail(`es overlay drills: topic "${topic}" has ${drills.length} drill(s) but the English file has ${en.length}`);
    // The overlay's `after` matches the English drill file's. drills.json stores the step's id;
    // most English drill files use the step's slug, a few (like equals-hashcode.yaml) the id, so
    // both are accepted: the id as-is, or the slug that maps back to that id.
    drills.forEach((d, i) => {
      // The per-file check above already compared the overlay's `after` with the English drill
      // yaml's. drills.json stores the step's id and fills a default (`<topic>-review`) when the
      // English yaml omits `after`, so a drill without `after` in the overlay (and in the English
      // yaml) can't be compared here.
      if (d?.after !== undefined) {
        const slugs = new Map((course.modules.find((m) => m.id === topic)?.steps ?? []).map((s) => [s.id, s.slug]));
        if (d.after !== en[i].after && d.after !== slugs.get(en[i].after))
          fail(`es overlay drills: topic "${topic}", drill ${i + 1}, is after "${d.after}" but the English one (${en[i].id}) is after "${en[i].after}"`);
      }
      const fields = {};
      if (d.why) fields.why = d.why;
      if (d.prompt) fields.prompt = d.prompt;
      if (!Object.keys(fields).length) fail(`es overlay drills: drill "${en[i].id}" has no prose`);
      drillOverlays.set(en[i].id, fields);
    });
  }
}
const drillsEs = { drills: {}, placement: {} };
for (const d of drillSet.drills) {
  const o = drillOverlays.get(d.id);
  if (o) drillsEs.drills[d.id] = o;
}
// The placement overlay is one entry per English question, in order; ids in it must match.
if (placementOverlay.length > drillSet.placement.length) fail(`es overlay placement.es.yaml: ${placementOverlay.length} questions but the English file has ${drillSet.placement.length}`);
placementOverlay.forEach((q, i) => {
  const en = drillSet.placement[i];
  if (q?.id && q.id !== en.id) fail(`es overlay placement.es.yaml: entry ${i + 1} has id "${q.id}" but the English one is "${en.id}"`);
  const fields = {};
  if (q?.why) fields.why = q.why;
  if (q?.prompt) fields.prompt = q.prompt;
  if (!Object.keys(fields).length) fail(`es overlay placement.es.yaml: entry ${i + 1} (${en.id}) has no prose`);
  drillsEs.placement[en.id] = fields;
});

// --------------------------------------------------------------- pro track
// The Pro Track's Spanish data (content/es/pro-track/pro-track.es.yaml + the projects' README.es.md
// sections), sparse per project id: anything missing falls back to English at runtime.
let proTrackEs = [];
{
  const esDir = path.join(ES, "pro-track");
  const overlayFile = path.join(esDir, "pro-track.es.yaml");
  const readmeShown = {
    "Qué vas a construir": "build",
    "Qué necesitas": "need",
    Pasos: "steps",
    "Ejecutar las pruebas": "tests",
    "Ejecutar el programa": "run",
    "Subirlo a GitHub (opcional)": "github",
  };
  if (fs.existsSync(overlayFile)) {
    const { readProTrack, markdownHtml, inlineHtml, plainText } = await import("./pro-track/site.mjs");
    const { readReadme } = await import("./pro-track/project.mjs");
    const en = readProTrack(ROOT, { zips: false });
    if (en.problems.length) fail(`pro-track: ${en.problems[0]}`);
    const overlay = readYaml(overlayFile);
    const byId = new Map((overlay?.projects ?? []).map((p) => [p.id, p]));
    const planIds = new Set(en.plan.map((m) => m.id));
    proTrackEs = [];
    for (const p of en.projects) {
      const o = byId.get(p.id);
      if (!o) {
        warn(`pro-track: project "${p.id}" has no Spanish overlay`);
        continue;
      }
      // The overlay mirrors the English project: same checklist ids in order, and every practice
      // names a module of the course plan (the Spanish text is all that changes).
      const enIds = p.checklist.map((c) => c.id).join(",");
      const esIds = (Array.isArray(o.checklist) ? o.checklist : []).map((c) => c?.id).join(",");
      if (esIds !== enIds) fail(`es overlay pro-track: project "${p.id}" checklist ids are "${esIds}" but the English ones are "${enIds}"`);
      for (const x of Array.isArray(o.practices) ? o.practices : []) {
        if (!planIds.has(x?.module)) fail(`es overlay pro-track: project "${p.id}" practices: "${x?.module}" isn't a module id of content/course.yaml`);
        if (typeof x?.what !== "string" || !x.what.trim()) fail(`es overlay pro-track: project "${p.id}" practices: the one for ${x?.module} needs "what"`);
      }
      const readmeFile = path.join(esDir, `${p.id}.README.es.md`);
      if (!fs.existsSync(readmeFile)) {
        warn(`pro-track: project "${p.id}" has no ${p.id}.README.es.md`);
        continue;
      }
      const readme = readReadme(fs.readFileSync(readmeFile, "utf8"));
      const sections = {};
      for (const [heading, key] of Object.entries(readmeShown)) {
        const s = readme.sections.find((x) => x.heading === heading);
        sections[key] = s ? markdownHtml(s.body, p.id, 3, []) : "";
      }
      proTrackEs.push({
        id: p.id,
        title: readme.title ?? p.id,
        summary: plainText(readme.summary),
        summaryHtml: inlineHtml(readme.summary, p.id, []),
        hours: String(o.hours ?? ""),
        practices: (Array.isArray(o.practices) ? o.practices : []).map((x) => ({ module: String(x?.module ?? ""), what: String(x?.what ?? "") })),
        checklist: (Array.isArray(o.checklist) ? o.checklist : []).map((c) => ({
          id: String(c?.id ?? ""),
          text: plainText(String(c?.text ?? "")),
          html: inlineHtml(String(c?.text ?? ""), p.id, []),
        })),
        sections,
      });
    }
  }
}

// --------------------------------------------------------------- check / write
const outputs = [
  [path.join(GENERATED, "course-es.json"), JSON.stringify(courseEs)],
  [path.join(GENERATED, "topics-es.json"), JSON.stringify(topicsEs)],
  [path.join(GENERATED, "drills-es.json"), JSON.stringify(drillsEs)],
  [path.join(GENERATED, "pro-track-es.json"), JSON.stringify(proTrackEs)],
];
if (check) {
  let stale = 0;
  const outOfDate = (file, text) => {
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) {
      stale++;
      console.error(`ERROR: out of date: ${path.relative(ROOT, file)}`);
    }
  };
  for (const [file, text] of outputs) outOfDate(file, text);
  for (const [rel, text] of lessonTexts) outOfDate(path.join(ROOT, rel), text);
  for (const dir of fs.readdirSync(LESSONS))
    for (const f of fs.readdirSync(path.join(LESSONS, dir))) {
      const full = path.join(LESSONS, dir, f);
      if (f.endsWith("-es.json") && !lessonFiles.has(full)) {
        stale++;
        console.error(`ERROR: out of date: ${path.relative(ROOT, full)} is no longer built`);
      }
    }
  if (stale) process.exit(1);
  console.log("es content up to date");
  process.exit(0);
}
for (const [file, text] of outputs) fs.writeFileSync(file, text);
for (const [rel, text] of lessonTexts) fs.writeFileSync(path.join(ROOT, rel), text);
// -es files that name an English lesson no longer translated are removed, like build-content.mjs
// removes stale lesson files.
for (const dir of fs.readdirSync(LESSONS)) {
  const full = path.join(LESSONS, dir);
  for (const f of fs.readdirSync(full)) {
    const file = path.join(full, f);
    if (f.endsWith("-es.json") && !lessonFiles.has(file)) fs.rmSync(file);
  }
}
for (const w of warnings) console.warn("warn:", w);
console.log(
  `es content ok: ${lessonsEs} lesson(s) in Spanish, ` +
    `${courseEs.modules.filter((m) => m.title).length}/${courseEs.modules.length} module(s) titled, ` +
    `${topicsEs.length}/${topics.length} topic(s), ${Object.keys(drillsEs.drills).length}/${drillSet.drills.length} drill(s), ` +
    `${Object.keys(drillsEs.placement).length}/${drillSet.placement.length} placement question(s)` +
    (warnings.length ? ` (${warnings.length} warning(s))` : ""),
);