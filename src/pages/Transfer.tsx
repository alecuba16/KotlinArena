// /transfer/: where a transfer link opens (/transfer/#p=...). It reads the link in this browser,
// shows what importing would change, and imports only when the learner chooses Merge or Replace.
// Afterwards the #p= part is removed from the address, so a reload doesn't offer it again.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTitle } from "../lib/title";
import { TransferError, decodeTransfer, isTransferHash, type Transfer as TransferData } from "../lib/transfer";
import { ImportReview, LoadFile, TransferNote } from "../components/Transfer";
import { useT } from "../i18n";

type View = { kind: "none" } | { kind: "reading" } | { kind: "review"; t: TransferData; from: "link" | "file" } | { kind: "error"; message: string } | { kind: "done"; message: string };

export default function Transfer() {
  const T = useT();
  useTitle(T("tp_title"));
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const [view, setView] = useState<View>(() => (isTransferHash(hash) ? { kind: "reading" } : { kind: "none" }));
  const messageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isTransferHash(hash)) return;
    let current = true;
    setView({ kind: "reading" });
    decodeTransfer(hash).then(
      (t) => current && setView({ kind: "review", t, from: "link" }),
      (e) => current && setView({ kind: "error", message: e instanceof TransferError ? e.message : T("tp_unreadable") }),
    );
    return () => {
      current = false;
    };
  }, [hash, T]);

  // The link has been used (or turned down): take it out of the address (history.replaceState).
  const dropLink = () => {
    if (isTransferHash(window.location.hash)) navigate({ pathname, search: "" }, { replace: true });
  };
  const finish = (message: string) => {
    dropLink();
    setView({ kind: "done", message });
    requestAnimationFrame(() => messageRef.current?.focus());
  };

  return (
    <div className="narrow transfer-page">
      <div className="page-head">
        <h1>{T("tp_title")}</h1>
        <p className="muted">{T("tp_lead")}</p>
      </div>
      <section className="card" aria-label={T("tp_import")}>
        {view.kind === "reading" && <p role="status">{T("tp_reading")}</p>}
        {view.kind === "review" && <ImportReview transfer={view.t} from={view.from} headingLevel={2} onDone={finish} onCancel={() => finish(T("tp_nothing_changed"))} />}
        {view.kind === "error" && (
          <div className="banner banner-fail transfer-error" role="alert">
            {view.message}
          </div>
        )}
        {view.kind === "done" && (
          <div ref={messageRef} tabIndex={-1} className="transfer-done" role="status">
            <p>{view.message}</p>
          </div>
        )}
        {view.kind === "done" && (
          <div className="actions">
            <Link className="btn btn-primary" to="/learn/">
              {T("tp_continue_learning")}
            </Link>
            <Link className="btn" to="/settings/">
              {T("footer_settings")}
            </Link>
          </div>
        )}
        {(view.kind === "none" || view.kind === "error") && (
          <>
            {view.kind === "none" && <p>{T("tp_no_link")}</p>}
            <p>{T("tp_also_file")}</p>
            <div className="actions">
              <LoadFile onLoaded={(t) => setView({ kind: "review", t, from: "file" })} onError={(message) => setView({ kind: "error", message })} />
              <Link className="btn btn-ghost" to="/settings/#your-progress">
                {T("tp_progress_in_settings")}
              </Link>
            </div>
          </>
        )}
      </section>
      <TransferNote />
    </div>
  );
}
