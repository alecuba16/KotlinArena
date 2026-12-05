import { useState } from "react";
import { Check, CircleCheck, CircleX, X } from "lucide-react";
import type { FriendlyDiagnostic, GradeResult, WrittenFile } from "../grader/grade";
import { BinaryFile, GivenFileView } from "./AssetImage";
import { InlineMd } from "./Markdown";
import InputText from "./InputText";
import { WindowCompare } from "./WindowView";
import { notesShown } from "../grader/notes";
import { useT } from "../i18n";

/** The compiler's errors, each with its line and a plain-English explanation, then the full output on request. */
export function DiagnosticList({ diagnostics, raw, multiFile }: { diagnostics: FriendlyDiagnostic[]; raw: string; multiFile?: boolean }) {
  const T = useT();
  const [showRaw, setShowRaw] = useState(false);
  const errors = diagnostics.filter((d) => d.kind === "error");
  const shown = (errors.length ? errors : diagnostics.filter((d) => d.kind !== "note")).slice(0, 4);
  const more = (errors.length || diagnostics.length) - shown.length;
  // With several files, each message says which one it's about, with its folders (library/domain/Book.java).
  const fileOf = (d: FriendlyDiagnostic) => d.file;
  const named = multiFile || diagnostics.some((d) => d.line > 0 && fileOf(d) !== "Main.java");
  return (
    <div className="diags">
      {shown.map((d, i) => (
        <div key={i} className={"diag diag-" + d.kind}>
          <div className="diag-head">
            <span className="diag-sev">{d.kind}</span>
            {d.line > 0 && (
              <span className="diag-line">
                {named && (
                  <>
                    <FileName name={fileOf(d)} />,{" "}
                  </>
                )}
                {T("res_diag_line", { n: d.line })}
              </span>
            )}
          </div>
          <code className="diag-msg">{d.message}</code>
          {/* Plain text, not Markdown: notes quote code such as Comparable<Person> and "\\+". */}
          {d.friendly && <p className="diag-friendly">{d.friendly}</p>}
        </div>
      ))}
      {more > 0 && <p className="muted small">{T("res_diag_more", { n: more })}</p>}
      {raw && (
        <button type="button" className="linkish" aria-expanded={showRaw} onClick={() => setShowRaw(!showRaw)}>
          {showRaw ? T("res_hide") : T("res_show")}{T("res_compiler_printed")}
        </button>
      )}
      {showRaw && (
        <pre tabIndex={0} className="console small">
          {raw}
        </pre>
      )}
    </div>
  );
}

function Shown({ s, empty = "(nothing)" }: { s: string; empty?: string }) {
  if (s === "") return <em className="muted">{empty}</em>;
  return <>{s}</>;
}

/** A file's name in a label, in its own letters (the label is in capitals). */
export function FileName({ name }: { name: string }) {
  return <span className="lbl-file">{name}</span>;
}

// A file a free run wrote starts folded when it's longer than this.
const LONG_FILE_LINES = 15;
const LONG_FILE_CHARS = 1500;

/** The files a free run created or changed, each under its name; a long one starts folded, and one that isn't text is described, never shown as text. */
export function WrittenFiles({ files }: { files?: WrittenFile[] }) {
  const T = useT();
  if (!files?.length) return null;
  return (
    <div className="written-files">
      {files.map((f) => {
        if (f.bytes)
          return (
            <div key={f.name} className="written-file">
              <span className="lbl">
                {T("res_the_file")} <FileName name={f.name} /> {T("res_file_after_run")}
              </span>
              <BinaryFile bytes={f.bytes} />
            </div>
          );
        const text = (f.text ?? "").replace(/\n$/, "");
        const lines = text === "" ? 0 : text.split("\n").length;
        const label = (
          <span className="lbl">
            {T("res_the_file")} <FileName name={f.name} /> {T("res_file_after_run")}
          </span>
        );
        const body = (
          <pre tabIndex={0} className="console tiny">
            <Shown s={text} empty={T("res_empty")} />
          </pre>
        );
        return lines > LONG_FILE_LINES || text.length > LONG_FILE_CHARS ? (
          <details key={f.name} className="written-file">
            <summary>
              {label} <span className="muted small">({lines === 1 ? T("res_1_line") : T("res_n_lines", { n: lines })})</span>
            </summary>
            {body}
          </details>
        ) : (
          <div key={f.name} className="written-file">
            {label}
            {body}
          </div>
        );
      })}
    </div>
  );
}

export default function Results({ result }: { result: GradeResult }) {
  const T = useT();
  const warnings = result.diagnostics.filter((d) => d.kind === "warning");
  // The same crash under several tests is explained once, under the first; the others get a short line.
  const notes = notesShown(result.tests);
  return (
    <div className="results">
      {result.status === "pass" && (
        <div className="banner banner-pass">
          <span>
            <CircleCheck className="icon" aria-hidden="true" /> {T("res_all_tests_passed")}
          </span>
        </div>
      )}
      {result.status === "fail" && (
        <div className="banner banner-fail">
          <span>
            <CircleX className="icon" aria-hidden="true" /> {T("res_not_yet")}
          </span>
        </div>
      )}
      {result.status === "compile-error" && (
        <>
          <div className="banner banner-fail">
            <span>
              <CircleX className="icon" aria-hidden="true" /> {T("res_didnt_compile")}
            </span>
          </div>
          <DiagnosticList diagnostics={result.diagnostics} raw={result.javacOutput} multiFile={result.multiFile} />
        </>
      )}
      {result.status === "call-error" && (
        <>
          <div className="banner banner-fail">
            <span>
              <CircleX className="icon" aria-hidden="true" /> {T("res_call_error")}
            </span>
          </div>
          <ul className="rules" aria-label={T("res_why_call_error")}>
            {result.callProblems.map((p, i) => (
              <li key={i}>
                <InlineMd text={p} />
              </li>
            ))}
          </ul>
        </>
      )}
      {result.status === "internal-error" && (
        <div className="banner banner-fail">
          <span>{result.assetError ?? T("res_engine_error", { error: result.internalError })}</span>
        </div>
      )}
      {result.ruleProblems.length > 0 && result.status !== "compile-error" && (
        <ul className="rules" aria-label={T("res_rules_label")}>
          {result.ruleProblems.map((p, i) => (
            <li key={i}>
              <InlineMd text={p} />
            </li>
          ))}
        </ul>
      )}
      {result.styleProblems.length > 0 && result.status !== "compile-error" && (
        <div className="rules style-problems">
          <p>{T("res_style_rule")}</p>
          <ul aria-label={T("res_indentation")}>
            {result.styleProblems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {result.tests.length > 0 && (
        <ul className="tests" aria-label={T("res_tests")}>
          {result.tests.map((t, i) => (
            <li key={i} className={t.pass ? "t-pass" : "t-fail"}>
              <span className="t-icon">
                {t.pass ? <Check className="icon" aria-hidden="true" /> : <X className="icon" aria-hidden="true" />}
                <span className="visually-hidden">{t.pass ? T("res_passed") : T("res_failed")}</span>
              </span>
              <div className="t-body">
                <div className="t-name">
                  {t.hidden ? T("res_hidden_test") : t.name}
                  {!t.pass && t.hidden && <span className="muted"> {T("res_hidden_note")}</span>}
                </div>
                {!t.pass && !t.hidden && (
                  <div className="t-detail">
                    {t.call && t.call.trim() !== t.name ? (
                      <div>
                        <span className="lbl">{T("res_check_ran")}</span>
                        <pre tabIndex={0} className="console tiny">
                          {t.call.replace(/\n$/, "")}
                        </pre>
                      </div>
                    ) : null}
                    {t.args?.length ? (
                      <div>
                        <span className="lbl">{T("res_args")}</span>
                        <pre tabIndex={0} className="console tiny">
                          {t.args.map((a) => (/[\s"]/.test(a) || a === "" ? JSON.stringify(a) : a)).join(" ")}
                        </pre>
                      </div>
                    ) : null}
                    {t.stdin ? (
                      <div>
                        <span className="lbl">{T("res_input")}</span>
                        <pre tabIndex={0} className="console tiny">
                          <InputText text={t.stdin} />
                        </pre>
                      </div>
                    ) : null}
                    {Object.entries(t.files ?? {}).map(([name, value]) => (
                      <div key={name}>
                        <span className="lbl">
                          {typeof value === "string" ? T("res_the_file") : T("res_the_image")} <FileName name={name} />
                        </span>
                        <GivenFileView value={value} />
                      </div>
                    ))}
                    {/* When only a written file or the window is wrong, the output (which is right) isn't compared again. */}
                    {!((t.writes?.some((f) => !f.pass) || (t.window && !t.window.pass)) && t.got === t.expected) && (
                      <div className="t-cmp">
                        <div>
                          <span className="lbl">{T("res_expected")}</span>
                          <pre tabIndex={0} className="console tiny">
                            <Shown s={t.expected ?? ""} empty={T("res_nothing")} />
                          </pre>
                        </div>
                        <div>
                          <span className="lbl">{t.junit ? T("res_your_tests_printed") : T("res_your_program_printed")}</span>
                          <pre tabIndex={0} className="console tiny">
                            <Shown s={t.got ?? ""} />
                          </pre>
                        </div>
                      </div>
                    )}
                    {t.writes
                      ?.filter((f) => !f.pass)
                      .map((f) => (
                        <div key={f.name} className="t-cmp">
                          <div>
                            <span className="lbl">
                              {T("res_the_file")} <FileName name={f.name} /> {T("res_file_should_contain")}
                            </span>
                            <pre tabIndex={0} className="console tiny">
                              <Shown s={f.expected} empty={T("res_empty_file")} />
                            </pre>
                          </div>
                          <div>
                            <span className="lbl">{T("res_your_program_wrote")}</span>
                            <pre tabIndex={0} className="console tiny">
                              {f.got === null ? <em className="muted">{T("res_didnt_create", { name: f.name })}</em> : <Shown s={f.got} empty={T("res_empty_file")} />}
                            </pre>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
                {/* A test with events (what the user does): which ones; for a visible test, the windows (a hidden test never shows the expected one). */}
                {!t.pass && t.window && (
                  <div className="t-detail">
                    <p className="t-events">
                      <span className="lbl">{T("res_what_user_does")}</span> {t.window.eventsInWords}
                    </p>
                    {t.window.expectedOutline != null && !t.window.matches && <WindowCompare check={t.window} />}
                    {t.window.problems.length > 0 && (
                      <ul className="rules" aria-label={T("res_what_couldnt_happen")}>
                        {t.window.problems.map((p, k) => (
                          <li key={k}>{p.words ? `${p.words}: ${p.problem}` : p.problem}</li>
                        ))}
                      </ul>
                    )}
                    {t.window.mouseNotices?.map((m, k) => (
                      <p key={k} className="t-note">
                        {m}
                      </p>
                    ))}
                  </div>
                )}
                {!t.pass && notes[i] && <div className="t-note">{notes[i]}</div>}
                {!t.pass && !t.hidden && t.stderr && (
                  <details className="stderr">
                    <summary>{T("res_stderr_summary")}</summary>
                    <pre tabIndex={0} className="console tiny">
                      {t.stderr}
                    </pre>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {result.styleNotes.length > 0 && result.status !== "compile-error" && (
        <div className="style-notes">
          <span className="lbl">{T("res_style_note")}</span>
          <ul>
            {result.styleNotes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && result.status !== "compile-error" && (
        <details className="warnings">
          <summary>
            {T(warnings.length > 1 ? "res_warning_n" : "res_warning_1", { n: warnings.length })}
          </summary>
          <DiagnosticList diagnostics={warnings} raw="" multiFile={result.multiFile} />
        </details>
      )}
      <div className="muted small">{T("res_compiled_in", { s: (result.compileMs / 1000).toFixed(2) })}</div>
    </div>
  );
}
