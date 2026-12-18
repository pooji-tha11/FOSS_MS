import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const TICKET_TYPES = [
  { value: "help_request", label: "Help request" },
  { value: "resource_request", label: "Resource request" },
  { value: "review_request", label: "Review request" },
  { value: "leave_absence", label: "Leave or absence" },
  { value: "access", label: "Access request" },
  { value: "infra", label: "Infra request" },
  { value: "bug_report", label: "Bug report" },
];

const PRIORITIES = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

export default function CreateTicketPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [recipients, setRecipients] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loadingOptions, setLoadingOptions] = useState(true);

  const [subject, setSubject] = useState("");
  const [ticketType, setTicketType] = useState("help_request");
  const [priority, setPriority] = useState("medium");
  const [assigneeId, setAssigneeId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [descriptionMd, setDescriptionMd] = useState("");
  const [queuedFiles, setQueuedFiles] = useState([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [createdFallbackId, setCreatedFallbackId] = useState(null);

  const [searchParams] = useSearchParams();
  const preselectedTo = searchParams.get("to");

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/v1/tickets/form-options")
      .then((data) => {
        if (cancelled) return;
        const recs = data.recipients || [];
        setRecipients(recs);
        setProjects(data.projects || []);
        if (preselectedTo && recs.some((r) => String(r.id) === String(preselectedTo))) {
          setAssigneeId(String(preselectedTo));
        } else if (recs.length > 0) {
          setAssigneeId(String(recs[0].id));
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Could not load ticket options.");
      })
      .finally(() => {
        if (!cancelled) setLoadingOptions(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedProject = useMemo(
    () => projects.find((p) => String(p.id) === String(projectId)) || null,
    [projects, projectId]
  );

  const isRestrictedType = ticketType === "leave_absence" || ticketType === "access";

  const handleFilePick = (e) => {
    const picked = Array.from(e.target.files || []);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (picked.length === 0) return;

    for (const file of picked) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(`"${file.name}" exceeds the 10 MB maximum attachment size.`);
        return;
      }
    }
    setError("");
    setQueuedFiles((prev) => [...prev, ...picked]);
  };

  const handleRemoveQueuedFile = (idx) => {
    setQueuedFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!subject.trim()) {
      setError("Subject is required.");
      return;
    }
    if (!assigneeId) {
      setError("Please select an active member in Send to.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const payload = {
        subject: subject.trim(),
        ticket_type: ticketType,
        priority,
        assignee_id: Number(assigneeId),
        project_id: projectId ? Number(projectId) : null,
        task_id: taskId ? Number(taskId) : null,
        due_date: dueDate || null,
        description_md: descriptionMd,
      };
      const res = await apiFetch("/api/v1/tickets", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const newTicket = res.ticket;

      for (const file of queuedFiles) {
        const formData = new FormData();
        formData.append("file", file);
        try {
          await apiFetch(`/api/v1/tickets/${newTicket.id}/attachments`, {
            method: "POST",
            body: formData,
          });
        } catch (attErr) {
          setCreatedFallbackId(newTicket.id);
          setError(
            `Ticket ${newTicket.ticket_key} was created, but uploading "${file.name}" failed: ${
              attErr.message || "Invalid file."
            }`
          );
          setSubmitting(false);
          return;
        }
      }

      navigate(`/tickets/${newTicket.id}`);
    } catch (err) {
      setError(err.message || "Could not create ticket.");
      setSubmitting(false);
    }
  };

  return (
    <AppShell breadcrumb="Tickets / New ticket">
      <div className="p-6 max-w-3xl mx-auto space-y-5">
        <div>
          <Link
            to="/tickets"
            className="inline-flex items-center gap-1.5 font-label text-label-sm text-muted-text hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              arrow_back
            </span>
            Back to Tickets
          </Link>
          <h1 className="mt-2 font-headline text-headline-lg text-on-surface">New ticket</h1>
          <p className="mt-1 text-body-sm text-muted-text">
            Send a help, resource, review, leave, access, infra, or bug report request to an active club member.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-md border border-border-subtle bg-surface p-6 space-y-5"
        >
          {error && (
            <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              {createdFallbackId && (
                <Link
                  to={`/tickets/${createdFallbackId}`}
                  className="font-semibold underline hover:opacity-80"
                >
                  Open created ticket
                </Link>
              )}
            </div>
          )}

          <div>
            <label htmlFor="ticket-subject" className="block font-label text-label-lg text-on-surface mb-1.5">
              Subject <span className="text-status-red">*</span>
            </label>
            <input
              id="ticket-subject"
              type="text"
              required
              maxLength={200}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g., Need staging database read-only credentials"
              className="w-full rounded border border-border-subtle bg-surface px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
            />
          </div>

          <div>
            <span className="block font-label text-label-lg text-on-surface mb-1.5">Type</span>
            <div className="flex flex-wrap gap-2">
              {TICKET_TYPES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTicketType(t.value)}
                  className={`rounded-full border px-3.5 py-1.5 font-label text-label-sm transition ${
                    ticketType === t.value
                      ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                      : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {isRestrictedType && (
              <p className="mt-2 rounded-sm border border-status-amber/30 bg-status-amber-tint px-3 py-2 text-body-sm text-on-surface">
                Restricted privacy: Leave or absence and Access tickets (including attachments) are visible only to you, the recipient, and Club Admins, even if linked to a project. Only a Club Admin can approve or reject them.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="block font-label text-label-lg text-on-surface mb-1.5">Priority</span>
              <div className="flex gap-2">
                {PRIORITIES.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setPriority(p.value)}
                    className={`flex-1 rounded border px-3 py-2 font-label text-label-sm transition ${
                      priority === p.value
                        ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                        : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="ticket-due-date" className="block font-label text-label-lg text-on-surface mb-1.5">
                Due by
              </label>
              <input
                id="ticket-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ticket-recipient" className="block font-label text-label-lg text-on-surface mb-1.5">
              Send to <span className="text-status-red">*</span>
            </label>
            <select
              id="ticket-recipient"
              required
              disabled={loadingOptions}
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="w-full rounded border border-border-subtle bg-surface px-3 py-2.5 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
            >
              {recipients.length === 0 && <option value="">No active members available</option>}
              {recipients.map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.full_name} ({u.role_display_name})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ticket-project" className="block font-label text-label-lg text-on-surface mb-1.5">
                Related project (optional)
              </label>
              <select
                id="ticket-project"
                disabled={loadingOptions}
                value={projectId}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  setTaskId("");
                }}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              >
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} ({p.key})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="ticket-task" className="block font-label text-label-lg text-on-surface mb-1.5">
                Related task (optional)
              </label>
              <select
                id="ticket-task"
                disabled={!selectedProject}
                value={taskId}
                onChange={(e) => setTaskId(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface disabled:bg-page-bg disabled:text-muted-text focus:border-foss-green focus:outline-none"
              >
                <option value="">None</option>
                {(selectedProject?.tasks || []).map((t) => (
                  <option key={t.id} value={String(t.id)}>
                    {t.task_key} — {t.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="ticket-description" className="block font-label text-label-lg text-on-surface mb-1.5">
              Description
            </label>
            <textarea
              id="ticket-description"
              rows={5}
              value={descriptionMd}
              onChange={(e) => setDescriptionMd(e.target.value)}
              placeholder="Provide context, timelines, or steps to help your teammate respond..."
              className="w-full rounded border border-border-subtle bg-surface px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
            />
          </div>

          {/* Attachments */}
          <div>
            <span className="block font-label text-label-lg text-on-surface mb-1.5">Attachments</span>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.log,.md,.csv,.json,.zip"
              onChange={handleFilePick}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded border border-dashed border-border-subtle bg-page-bg px-4 py-4 text-body-sm text-muted-text hover:border-foss-green hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                upload_file
              </span>
              <span>Attach images, PDFs, text logs, or ZIP files (up to 10 MB each)</span>
            </button>

            {queuedFiles.length > 0 && (
              <ul className="mt-2.5 space-y-1.5">
                {queuedFiles.map((file, idx) => (
                  <li
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between rounded border border-border-subtle bg-page-bg px-3 py-2 text-body-sm"
                  >
                    <span className="truncate text-on-surface">{file.name}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveQueuedFile(idx)}
                      className="text-muted-text hover:text-status-red ml-2"
                      aria-label={`Remove ${file.name}`}
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        close
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-border-subtle pt-4">
            <Link
              to="/tickets"
              className="rounded border border-border-subtle px-4 py-2 font-label text-label-lg text-on-surface hover:bg-page-bg"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting || loadingOptions || recipients.length === 0}
              className="rounded bg-foss-green px-5 py-2 font-label text-label-lg font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
            >
              {submitting ? "Sending..." : "Send ticket"}
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
