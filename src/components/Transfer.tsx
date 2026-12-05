// Moving progress to another device (src/lib/transfer.ts): the "Your progress" section of
// Settings (a transfer link with Copy, Share and a QR code; a progress file to download or load)
// and the summary shown before an import, used by Settings and the /transfer/ page.
import { useEffect, useId, useRef, useState } from "react";
import { Copy, Download, QrCode, Share2, Upload } from "lucide-react";
import { saveFile, shareText, inApp } from "../lib/platform";
import { getState, importProgress, readPlayground } from "../state/store";
import { LONG_LINK, TransferError, encodeTransfer, fileName, fileText, makeTransfer, mergeTransfer, parseFile, replaceWithTransfer, summarize, summaryText, type Transfer } from "../lib/transfer";
import { publicLink, publicUrl } from "../lib/site";
import { isoDay, recordDate } from "../lib/record";
import proProjects from "virtual:pro-track";
import { QR_MAX_CHARS } from "../lib/qr-limit";
import type { QrDrawing } from "../lib/qr";
import { useT } from "../i18n";

/** The site's address (the deploy domain when the build knows it, the current origin otherwise), for links and files. */
export const siteAddress = () => publicUrl() + import.meta.env.BASE_URL;

const fmt = (k: number) => k.toLocaleString("en-US");

/** The two sentences about what a link or file holds; the only words about privacy. */
export function TransferNote() {
  const T = useT();
  return (
    <p className="transfer-note">
      {T("tf_note")}
    </p>
  );
}

/** A QR code of a link, black on white (in both themes, so cameras read it), with its quiet zone. The encoder loads when it's first needed. */
function QrImage({ link }: { link: string }) {
  const T = useT();
  const [q, setQ] = useState<QrDrawing | null>(null);
  // Separate from "still loading": the encoder's file didn't load (an old tab after the site was updated), or it couldn't encode the link.
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setQ(null);
    setFailed(false);
    import("../lib/qr").then(
      ({ qrFor }) => {
        if (!current) return;
        const d = qrFor(link);
        if (d) setQ(d);
        else setFailed(true);
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [link]);
  if (failed)
    return (
      <p className="qr-failed" role="status">
        {T("tf_qr_failed_1")}{" "}
        <button type="button" className="linkish" onClick={() => location.reload()}>
          {T("step_reload")}
        </button>
        {T("tf_qr_failed_2")}
      </p>
    );
  if (!q) return null;
  return (
    <figure className="transfer-qr">
      <svg viewBox={`0 0 ${q.size} ${q.size}`} role="img" aria-label={T("tf_qr_aria")} shapeRendering="crispEdges">
        <rect width={q.size} height={q.size} fill="#fff" />
        <path d={q.path} fill="#000" />
      </svg>
      <figcaption className="small">{T("tf_scan")}</figcaption>
    </figure>
  );
}

async function copyText(text: string, field: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers: select the field and copy that.
    if (!field) return false;
    field.focus();
    field.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    }
  }
}

/** Saves a text as a file (the browser's download, or whatever the host bridge does with it). */
function download(name: string, text: string) {
  void saveFile(name, "application/json", new Blob([text], { type: "application/json" }));
}

/** "Load a progress file": a button that opens the file picker, and the file's progress (or a message) when one is picked. */
export function LoadFile({ onLoaded, onError }: { onLoaded: (t: Transfer) => void; onError: (message: string) => void }) {
  const T = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn" onClick={() => input.current?.click()}>
        <Upload className="icon" aria-hidden="true" /> {T("tf_load_file")}
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="progress-file"
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!file) return;
          try {
            if (file.size > 50_000_000) throw new TransferError("damaged", T("tf_file_too_big"));
            onLoaded(parseFile(await file.text()));
          } catch (err) {
            onError(err instanceof TransferError ? err.message : T("tf_file_unreadable"));
          }
        }}
      />
    </>
  );
}

/**
 * The summary of an import and its choices: Merge (the default), Replace or Cancel. Nothing
 * changes until one of the first two is pressed. `headingLevel` fits the page it's on.
 */
export function ImportReview({ transfer, from, onDone, onCancel, headingLevel = 3 }: { transfer: Transfer; from: "link" | "file"; onDone: (message: string) => void; onCancel: () => void; headingLevel?: 2 | 3 }) {
  const T = useT();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useEffect(() => headingRef.current?.focus(), []);
  const summary = summarize(getState(), readPlayground(), transfer, proProjects);
  const text = summaryText(summary);
  const H = headingLevel === 2 ? "h2" : "h3";

  return (
    <section className="import-review" aria-labelledby={id}>
      <H id={id} ref={headingRef} tabIndex={-1} className="h3">
        {T("tf_import_this")}
      </H>
      <p>
        {T("tf_this_1")}{T(from === "link" ? "tf_a_link" : "tf_a_file")}
        {transfer.madeAt ? (
          <>
            {" "}{T("tf_made_on")} <time dateTime={isoDay(transfer.madeAt)}>{recordDate(transfer.madeAt)}</time>
          </>
        ) : null}
        . {text.has}
      </p>
      <p className="import-label">{T("tf_merge_label")}</p>
      <ul className="import-changes">
        {text.merge.map((line) => (
          <li key={line}>{line[0].toUpperCase() + line.slice(1)}.</li>
        ))}
      </ul>
      <p className="small muted">{T("tf_merging_keeps")} {text.replace}</p>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            const m = mergeTransfer(getState(), readPlayground(), transfer);
            importProgress(m.state, m.playground);
            onDone(T("tf_merged", { detail: summary.merge.addSteps ? T(summary.merge.addSteps === 1 ? "tf_step_was_added" : "tf_steps_were_added", { n: fmt(summary.merge.addSteps) }) : "" }));
          }}
        >
          {T("tf_merge_btn")}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => {
            const r = replaceWithTransfer(transfer, readPlayground(), Date.now(), getState().settings.name);
            importProgress(r.state, r.playground);
            onDone(T("tf_replaced"));
          }}
        >
          {T("tf_replace_btn")}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          {T("common_cancel")}
        </button>
      </div>
    </section>
  );
}

type Made = { link: string; withCode: boolean };

/** The "Your progress" tools of Settings: a transfer link, a progress file, and importing a file. */
export function ProgressTransfer() {
  const T = useT();
  const [withCode, setWithCode] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const [qr, setQr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [loaded, setLoaded] = useState<Transfer | null>(null);
  const [fileMessage, setFileMessage] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const fileMessageRef = useRef<HTMLParagraphElement>(null);
  // After an import or Cancel, the summary goes away: keyboard focus moves to the message that replaces it.
  const tellFile = (m: string) => {
    setLoaded(null);
    setFileMessage(m);
    requestAnimationFrame(() => fileMessageRef.current?.focus());
  };
  const linkHeading = useRef<HTMLParagraphElement>(null);
  const canShare = typeof navigator !== "undefined" && (typeof navigator.share === "function" || inApp());

  const make = async (code: boolean) => {
    setBusy(true);
    setStatus("");
    setQr(false);
    try {
      const t = makeTransfer(getState(), code ? readPlayground() : null, code, Date.now());
      const link = publicLink("transfer/") + "#" + (await encodeTransfer(t));
      setMade({ link, withCode: code });
      setStatus(T("tf_link_ready", { n: fmt(link.length) }));
      requestAnimationFrame(() => linkHeading.current?.focus());
    } finally {
      setBusy(false);
    }
  };

  const long = !!made && made.link.length > LONG_LINK;
  const qrFits = !!made && made.link.length <= QR_MAX_CHARS;

  return (
    <>
      <TransferNote />
      <h3 className="h4">{T("tf_link_h")}</h3>
      <fieldset className="radio-row">
        <legend>{T("tf_includes")}</legend>
        <label>
          <input type="radio" name="transfer-what" value="progress" checked={!withCode} onChange={() => setWithCode(false)} /> {T("tf_progress_only")}
        </label>
        <label>
          <input type="radio" name="transfer-what" value="code" checked={withCode} onChange={() => setWithCode(true)} /> {T("tf_progress_code")}
        </label>
      </fieldset>
      <p className="small muted">
        {withCode ? T("tf_what_code") : T("tf_what_progress")}
      </p>
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => make(withCode)}>
          {T("tf_make_link")}
        </button>
      </div>
      {made && (
        <div className="transfer-link">
          <p ref={linkHeading} tabIndex={-1} className="transfer-length">
            {T(made.withCode ? "tf_progress_and_code" : "tf_progress_only_2", { n: fmt(made.link.length) })}
          </p>
          {long && <p className="banner banner-info transfer-long">{T("tf_long_warning")}</p>}
          <label className="lbl" htmlFor="transfer-link-text">
            {T("tf_transfer_link")}
          </label>
          <textarea id="transfer-link-text" ref={field} className="share-link transfer-text" readOnly rows={3} value={made.link} onFocus={(e) => e.currentTarget.select()} />
          <div className="actions">
            <button
              type="button"
              className="btn"
              onClick={async () => setStatus((await copyText(made.link, field.current)) ? T("tf_link_copied") : T("tf_copy_from_box"))}
            >
              <Copy className="icon" aria-hidden="true" /> {T("tf_copy")}
            </button>
            {canShare && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  if (shareText(T("tf_share_title"), made.link)) setStatus(T("sp_shared"));
                  else setStatus(T("tf_share_failed"));
                }}
              >
                <Share2 className="icon" aria-hidden="true" /> {T("pg_share")}
              </button>
            )}
            <button type="button" className="btn" aria-expanded={qr} onClick={() => setQr((q) => !q)}>
              <QrCode className="icon" aria-hidden="true" /> {qr ? T("tf_hide_qr") : T("tf_qr")}
            </button>
          </div>
          {qr &&
            (qrFits ? (
              <QrImage link={made.link} />
            ) : (
              <div className="qr-refused" role="status">
                <p>
                  {T("tf_qr_too_long", { max: fmt(QR_MAX_CHARS), n: fmt(made.link.length) })}{" "}
                  {made.withCode ? T("tf_qr_shorter") : T("tf_qr_early_only")}
                </p>
                {made.withCode && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      setWithCode(false);
                      await make(false);
                      setQr(true);
                    }}
                  >
                    {T("tf_make_progress_only")}
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
      <p className="visually-hidden" role="status">
        {status}
      </p>

      <h3 className="h4">{T("tf_file_h")}</h3>
      <p className="small muted">{T("tf_file_p")}</p>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            const now = Date.now();
            download(fileName(now), fileText(makeTransfer(getState(), readPlayground(), true, now), siteAddress()));
            setFileMessage(T("tf_saving", { file: fileName(now) }));
          }}
        >
          <Download className="icon" aria-hidden="true" /> {T("tf_download_file")}
        </button>
        <LoadFile
          onLoaded={(t) => {
            setFileMessage("");
            setLoaded(t);
          }}
          onError={(m) => {
            setLoaded(null);
            setFileMessage(m);
          }}
        />
      </div>
      <p ref={fileMessageRef} tabIndex={-1} className="small transfer-file-message" role="status">
        {fileMessage}
      </p>
      {loaded && (
        <ImportReview
          transfer={loaded}
          from="file"
          onDone={tellFile}
          onCancel={() => tellFile(T("tp_nothing_changed"))}
        />
      )}
    </>
  );
}
