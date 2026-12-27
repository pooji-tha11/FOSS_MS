import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const STATUS_BADGE = {
  open: "bg-status-blue-tint text-status-blue border-status-blue/30",
  in_progress: "bg-status-amber-tint text-status-amber border-status-amber/30",
  pending: "bg-status-amber-tint text-status-amber border-status-amber/30",
  resolved: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
  approved: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
  rejected: "bg-status-red-tint text-status-red border-status-red/30",
  closed: "bg-page-bg text-muted-text border-border-subtle",
};

const PRIORITY_BADGE = {
  high: "bg-status-red-tint text-status-red border-status-red/30",
  medium: "bg-status-amber-tint text-status-amber border-status-amber/30",
  low: "bg-page-bg text-muted-text border-border-subtle",
};

const TRIAGE_OPTIONS = [
  { key: "open", label: "Open" },
  { key: "in_progress", label: "In Progress" },
  { key: "pending", label: "Pending" },
];

function getInitials(name = "") {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0].toUpperCase())
      .join("") || "?"
  );
}

function formatTimestamp(isoString) {
  if (!isoString) return "";
  try {
    return new Date(isoString).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return isoString;
  }
}

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function SafeFormattedText({ text, emptyLabel = "No description provided." }) {
  if (!text || !text.trim()) {
    return <p className="text-body-sm italic text-muted-text">{emptyLabel}</p>;
  }

  const renderInline = (line, lineIdx) => {
    const linkPattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    const parts = [];
    let lastIndex = 0;
    let match;
    while ((match = linkPattern.exec(line)) !== null) {
      if (match.index > lastIndex) parts.push(line.slice(lastIndex, match.index));
      parts.push(
        <a
          key={`l-${lineIdx}-${match.index}`}
          href={match[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foss-green-hover underline hover:text-foss-green"
        >
          {match[1]}
        </a>
      );
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < line.length) parts.push(line.slice(lastIndex));
    return parts.length > 0 ? parts : line;
  };

  return (
    <div className="space-y-1.5 text-body-md text-body-text break-words">
      {text.split("\n").map((line, idx) => (
        <p key={idx} className={line.trim() === "" ? "h-2" : ""}>
          {renderInline(line, idx)}
        </p>
      ))}
    </div>
  );
}

function AttachmentRow({ att, busy, onDelete }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded border border-border-subtle bg-page-bg px-3 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className="material-symbols-outlined text-[18px] text-muted-text shrink-0" aria-hidden="true">
          description
        </span>
        <div className="min-w-0">
          <a
            href={att.download_url}
            className="block truncate font-label text-label-sm text-on-surface hover:text-foss-green-hover hover:underline"
          >
            {att.original_filename}
          </a>
          <span className="text-[11px] text-muted-text">
            {formatBytes(att.size_bytes)} · {att.uploader_name}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <a
          href={att.download_url}
          aria-label={`Download ${att.original_filename}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted-text hover:bg-surface hover:text-on-surface"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            download
          </span>
        </a>
        {att.can_delete && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onDelete(att.id)}
            aria-label={`Delete ${att.original_filename}`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted-text hover:bg-status-red-tint hover:text-status-red disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              delete
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

export default function TicketDetailPage() {
  const { ticketId } = useParams();
  const ticketFileRef = useRef(null);
  const replyFileRef = useRef(null);

  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [replyDraft, setReplyDraft] = useState("");
  const [replyFiles, setReplyFiles] = useState([]);

  const loadTicket = useCallback(async () => {
    setError("");
    try {
      const data = await apiFetch(`/api/v1/tickets/${ticketId}`);
      setTicket(data.ticket);
      setNotFound(false);
    } catch (err) {
      if (err.status === 404) {
        setNotFound(true);
      } else {
        setError(err.message || "Could not load ticket.");
      }
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    setLoading(true);
    loadTicket();
  }, [loadTicket]);

  const handleStatusChange = async (nextStatus) => {
    if (!ticket || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/tickets/${ticket.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      setTicket(data.ticket);
    } catch (err) {
      setError(err.message || "Could not update ticket status.");
    } finally {
      setBusy(false);
    }
  };

  const handleTicketFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (ticketFileRef.current) ticketFileRef.current.value = "";
    if (!file || !ticket) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError("File exceeds the 10 MB maximum attachment size.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const data = await apiFetch(`/api/v1/tickets/${ticket.id}/attachments`, {
        method: "POST",
        body: formData,
      });
      setTicket(data.ticket);
    } catch (err) {
      setError(err.message || "Could not upload attachment.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAttachment = async (attId) => {
    setBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/attachments/${attId}`, { method: "DELETE" });
      if (data.ticket) setTicket(data.ticket);
      else await loadTicket();
    } catch (err) {
      setError(err.message || "Could not delete attachment.");
    } finally {
      setBusy(false);
    }
  };

  const handlePickReplyFiles = (e) => {
    const picked = Array.from(e.target.files || []);
    if (replyFileRef.current) replyFileRef.current.value = "";
    for (const file of picked) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(`"${file.name}" exceeds the 10 MB maximum attachment size.`);
        return;
      }
    }
    setError("");
    setReplyFiles((prev) => [...prev, ...picked]);
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    const trimmed = replyDraft.trim();
    if (!trimmed || !ticket) return;

    setBusy(true);
    setError("");
    try {
      const msgRes = await apiFetch(`/api/v1/tickets/${ticket.id}/messages`, {
        method: "POST",
        body: JSON.stringify({ body_md: trimmed }),
      });
      let latestTicket = msgRes.ticket;
      const messageId = msgRes.message_id;

      for (const file of replyFiles) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("message_id", String(messageId));
        const attRes = await apiFetch(`/api/v1/tickets/${ticket.id}/attachments`, {
          method: "POST",
          body: formData,
        });
        latestTicket = attRes.ticket;
      }

      setTicket(latestTicket);
      setReplyDraft("");
      setReplyFiles([]);
    } catch (err) {
      setError(err.message || "Could not post reply.");
    } finally {
      setBusy(false);
    }
  };

  if (notFound) {
    return <NotFoundPage />;
  }

  const caps = ticket?.capabilities || {};

  return (
    <AppShell breadcrumb={ticket ? `Tickets / ${ticket.ticket_key}` : "Tickets / Detail"}>
      <div className="p-6 max-w-[1360px] mx-auto space-y-5">
        {loading && !ticket ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-24 rounded bg-skeleton-base" />
            <div className="h-80 rounded bg-skeleton-base" />
          </div>
        ) : ticket ? (
          <>
            {/* Top Ticket Header */}
            <div className="rounded-md border border-border-subtle bg-surface p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link
                      to="/tickets"
                      className="inline-flex items-center gap-1 font-label text-label-sm text-muted-text hover:text-on-surface"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        arrow_back
                      </span>
                      Tickets
                    </Link>
                    <span className="text-border-subtle">/</span>
                    <span className="rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-on-surface">
                      {ticket.ticket_key}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                        STATUS_BADGE[ticket.status] || STATUS_BADGE.open
                      }`}
                    >
                      {ticket.status_label}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                        PRIORITY_BADGE[ticket.priority] || PRIORITY_BADGE.medium
                      }`}
                    >
                      {ticket.priority} priority
                    </span>
                    <span className="rounded-full border border-border-subtle bg-page-bg px-2.5 py-0.5 text-[11px] font-medium text-muted-text">
                      {ticket.ticket_type_label}
                    </span>
                  </div>

                  <h1 className="font-headline text-headline-lg text-on-surface">{ticket.subject}</h1>
                </div>

                {/* Action Buttons (role-gated) */}
                <div className="flex flex-wrap items-center gap-2">
                  {caps.can_reject && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange("rejected")}
                      className="rounded border border-status-red/40 bg-status-red-tint px-3.5 py-1.5 font-label text-label-sm text-status-red hover:opacity-90 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  )}
                  {caps.can_approve && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange("approved")}
                      className="rounded bg-foss-green px-3.5 py-1.5 font-label text-label-sm font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                    >
                      Approve
                    </button>
                  )}
                  {caps.can_resolve && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange("resolved")}
                      className="rounded bg-foss-green px-3.5 py-1.5 font-label text-label-sm font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                    >
                      Resolve
                    </button>
                  )}
                  {caps.can_close && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange("closed")}
                      className="rounded border border-border-subtle bg-surface px-3.5 py-1.5 font-label text-label-sm text-on-surface hover:bg-page-bg disabled:opacity-50"
                    >
                      Close ticket
                    </button>
                  )}
                  {caps.can_reopen && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange("open")}
                      className="rounded bg-charcoal px-3.5 py-1.5 font-label text-label-sm text-on-dark hover:opacity-90 disabled:opacity-50"
                    >
                      Reopen ticket
                    </button>
                  )}
                </div>
              </div>
            </div>

            {error && (
              <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
                {error}
              </div>
            )}

            {/* Main 2-Column Content */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              {/* Left 2 cols: Initial Ticket + Attachments + Conversation */}
              <div className="lg:col-span-2 space-y-5">
                {/* Original Request Card */}
                <div className="rounded-md border border-border-subtle bg-surface p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-foss-green-tint font-label text-label-sm font-semibold text-foss-green-hover">
                        {getInitials(ticket.requester?.full_name)}
                      </span>
                      <div>
                        <p className="font-label text-label-lg text-on-surface">
                          {ticket.requester?.full_name || "Former Member"}
                        </p>
                        <p className="text-[11px] text-muted-text">
                          Opened {formatTimestamp(ticket.created_at)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-md border border-border-subtle bg-page-bg p-4">
                    <SafeFormattedText text={ticket.description_md} />
                  </div>

                  {/* Ticket Attachments */}
                  <div className="pt-2 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-title text-title-md text-on-surface">
                        Attachments ({(ticket.attachments || []).length})
                      </h2>
                      {caps.can_upload && (
                        <>
                          <input
                            ref={ticketFileRef}
                            type="file"
                            accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.log,.md,.csv,.json,.zip"
                            onChange={handleTicketFileUpload}
                            className="hidden"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => ticketFileRef.current?.click()}
                            className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface px-2.5 py-1 font-label text-label-sm text-on-surface hover:border-foss-green disabled:opacity-50"
                          >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                              attach_file
                            </span>
                            Add file
                          </button>
                        </>
                      )}
                    </div>

                    {(ticket.attachments || []).length > 0 ? (
                      <div className="space-y-2">
                        {ticket.attachments.map((att) => (
                          <AttachmentRow
                            key={att.id}
                            att={att}
                            busy={busy}
                            onDelete={handleDeleteAttachment}
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="text-body-sm text-muted-text italic">No files attached.</p>
                    )}
                  </div>
                </div>

                {/* Conversation Thread */}
                <div className="rounded-md border border-border-subtle bg-surface p-6 space-y-4">
                  <h2 className="font-title text-title-md text-on-surface">
                    Conversation ({(ticket.messages || []).length})
                  </h2>

                  {(ticket.messages || []).length === 0 ? (
                    <p className="text-body-sm text-muted-text italic">No replies yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {ticket.messages.map((msg) => (
                        <div
                          key={msg.id}
                          className="rounded-md border border-border-subtle bg-page-bg p-4 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-charcoal font-label text-[11px] font-semibold text-on-dark">
                                {getInitials(msg.author_name)}
                              </span>
                              <span className="font-label text-label-sm text-on-surface">
                                {msg.author_name}
                              </span>
                            </div>
                            <span className="text-label-sm text-muted-text">
                              {formatTimestamp(msg.created_at)}
                            </span>
                          </div>
                          <SafeFormattedText text={msg.body_md} />

                          {(msg.attachments || []).length > 0 && (
                            <div className="pt-2 space-y-1.5 border-t border-border-subtle">
                              {msg.attachments.map((att) => (
                                <AttachmentRow
                                  key={att.id}
                                  att={att}
                                  busy={busy}
                                  onDelete={handleDeleteAttachment}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {ticket.status === "closed" ? (
                    <div className="rounded border border-border-subtle bg-page-bg px-4 py-3 text-body-sm text-muted-text">
                      This ticket is closed. Closed tickets cannot be modified or replied to unless reopened by a Club Admin.
                    </div>
                  ) : (
                    caps.can_reply && (
                      <form onSubmit={handleSendReply} className="space-y-3 border-t border-border-subtle pt-4">
                        <textarea
                          rows={3}
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder="Write a reply..."
                          className="w-full rounded border border-border-subtle bg-surface px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
                        />

                        {replyFiles.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {replyFiles.map((f, idx) => (
                              <span
                                key={`${f.name}-${idx}`}
                                className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-page-bg px-3 py-1 text-label-sm text-on-surface"
                              >
                                {f.name}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReplyFiles((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-muted-text hover:text-status-red"
                                  aria-label={`Remove ${f.name}`}
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between">
                          <div>
                            <input
                              ref={replyFileRef}
                              type="file"
                              multiple
                              accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.log,.md,.csv,.json,.zip"
                              onChange={handlePickReplyFiles}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => replyFileRef.current?.click()}
                              className="inline-flex items-center gap-1.5 rounded border border-border-subtle px-3 py-1.5 font-label text-label-sm text-muted-text hover:text-on-surface"
                            >
                              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                                attach_file
                              </span>
                              Attach
                            </button>
                          </div>

                          <button
                            type="submit"
                            disabled={busy || !replyDraft.trim()}
                            className="rounded bg-foss-green px-4 py-1.5 font-label text-label-lg font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                          >
                            {busy ? "Sending..." : "Send reply"}
                          </button>
                        </div>
                      </form>
                    )
                  )}
                </div>
              </div>

              {/* Right Sidebar: Details & Activity */}
              <div className="space-y-5">
                <div className="rounded-md border border-border-subtle bg-surface p-5 space-y-4">
                  <h2 className="font-title text-title-md text-on-surface">Details</h2>

                  {caps.can_triage && (
                    <div>
                      <span className="block font-label text-label-sm text-muted-text mb-1.5">
                        Status
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {TRIAGE_OPTIONS.map((st) => (
                          <button
                            key={st.key}
                            type="button"
                            disabled={busy || ticket.status === st.key}
                            onClick={() => handleStatusChange(st.key)}
                            className={`rounded border px-2.5 py-1 font-label text-label-sm transition ${
                              ticket.status === st.key
                                ? "border-foss-green bg-foss-green-tint text-foss-green-hover font-semibold"
                                : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <dl className="space-y-3 text-body-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-text">From</dt>
                      <dd className="font-medium text-on-surface text-right">
                        {ticket.requester?.full_name || "Former Member"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-text">To</dt>
                      <dd className="font-medium text-on-surface text-right">
                        {ticket.assignee?.full_name || "Unassigned"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-text">Type</dt>
                      <dd className="text-on-surface text-right">{ticket.ticket_type_label}</dd>
                    </div>
                    {ticket.project_name && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-text">Project</dt>
                        <dd className="text-right">
                          <Link
                            to={`/projects/${ticket.project_id}`}
                            className="text-foss-green-hover hover:underline"
                          >
                            {ticket.project_name}
                          </Link>
                        </dd>
                      </div>
                    )}
                    {ticket.task_key && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-text">Task</dt>
                        <dd className="font-mono text-mono-sm text-on-surface">{ticket.task_key}</dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-text">Created</dt>
                      <dd className="text-on-surface text-right">
                        {formatTimestamp(ticket.created_at)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-text">Due</dt>
                      <dd className="text-on-surface text-right">{ticket.due_date || "—"}</dd>
                    </div>
                    {ticket.closed_at && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-text">Closed</dt>
                        <dd className="text-on-surface text-right">
                          {formatTimestamp(ticket.closed_at)}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>

                {/* Activity Log */}
                <div className="rounded-md border border-border-subtle bg-surface p-5 space-y-3">
                  <h2 className="font-title text-title-md text-on-surface">
                    Activity ({(ticket.activities || []).length})
                  </h2>
                  <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                    {(ticket.activities || []).map((act) => (
                      <div
                        key={act.id}
                        className="rounded border border-border-subtle bg-page-bg px-3 py-2 text-body-sm"
                      >
                        <p className="text-body-text">
                          <span className="font-semibold text-on-surface">{act.actor_label}</span>{" "}
                          {act.summary}
                        </p>
                        <span className="mt-0.5 block text-[11px] text-muted-text">
                          {formatTimestamp(act.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
