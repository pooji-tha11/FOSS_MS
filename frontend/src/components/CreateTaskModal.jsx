import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";

const STATUS_OPTIONS = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "To Do" },
  { value: "in_progress", label: "In Progress" },
  { value: "in_review", label: "In Review" },
  { value: "done", label: "Done" },
];

const PRIORITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

const STORY_POINT_OPTIONS = [1, 2, 3, 5, 8];

export default function CreateTaskModal({
  isOpen,
  project = null,
  defaultProjectId = null,
  initialStatus = "todo",
  onClose,
  onCreated,
}) {
  const { user } = useAuth();
  const [availableProjects, setAvailableProjects] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [title, setTitle] = useState("");
  const [descriptionMd, setDescriptionMd] = useState("");
  const [status, setStatus] = useState(initialStatus || "todo");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState("medium");
  const [selectedLabelIds, setSelectedLabelIds] = useState([]);
  const [dueDate, setDueDate] = useState("");
  const [storyPoints, setStoryPoints] = useState("");
  const [createAnother, setCreateAnother] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (isOpen) {
      setStatus(initialStatus || "todo");
      setError("");
    }
  }, [isOpen, initialStatus]);

  useEffect(() => {
    if (!isOpen || project) return;
    let cancelled = false;
    setLoadingProjects(true);
    apiFetch("/api/v1/projects?scope=all")
      .then((data) => {
        if (cancelled) return;
        const isAdmin = user?.role === "club_admin";
        const writable = (data.items || []).filter(
          (p) =>
            p.status !== "archived" &&
            (isAdmin ||
              ["project_lead", "maintainer", "contributor"].includes(
                p.current_user_project_role
              ))
        );
        setAvailableProjects(writable);
        const preferred =
          (defaultProjectId &&
            writable.find((p) => String(p.id) === String(defaultProjectId))) ||
          writable[0] ||
          null;
        setSelectedProjectId(preferred ? String(preferred.id) : "");
        setAssigneeId("");
        setSelectedLabelIds([]);
      })
      .catch((err) => {
        if (!cancelled) {
          setAvailableProjects([]);
          setError(err.message || "Could not load projects.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingProjects(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, project, defaultProjectId, user?.role]);

  if (!isOpen) {
    return null;
  }

  const activeProject =
    project ||
    availableProjects.find((p) => String(p.id) === String(selectedProjectId)) ||
    null;

  const resetForm = (nextStatus = status) => {
    setTitle("");
    setDescriptionMd("");
    setStatus(nextStatus);
    setAssigneeId("");
    setPriority("medium");
    setSelectedLabelIds([]);
    setDueDate("");
    setStoryPoints("");
    setError("");
  };

  const toggleLabel = (labelId) => {
    setSelectedLabelIds((prev) =>
      prev.includes(labelId) ? prev.filter((id) => id !== labelId) : [...prev, labelId]
    );
  };

  const handleClose = () => {
    if (submitting) return;
    resetForm("todo");
    setCreateAnother(false);
    onClose();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!activeProject) {
      setError("Please select a project first.");
      return;
    }
    if (!title.trim()) {
      setError("Task title is required.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const payload = {
        title: title.trim(),
        description_md: descriptionMd,
        status,
        priority,
        assignee_id: assigneeId ? Number(assigneeId) : null,
        label_ids: selectedLabelIds,
        due_date: dueDate || null,
        story_points: storyPoints ? Number(storyPoints) : null,
      };
      const data = await apiFetch(`/api/v1/projects/${activeProject.id}/tasks`, {
        method: "POST",
        body: JSON.stringify(payload),
      });

      window.dispatchEvent(new CustomEvent("foss:task-created", { detail: data.task }));
      if (onCreated) {
        onCreated(data.task);
      }

      if (createAnother) {
        resetForm(status);
      } else {
        resetForm("todo");
        setCreateAnother(false);
        onClose();
      }
    } catch (err) {
      setError(err.message || "Could not create task.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-near-black/50 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-task-modal-title"
    >
      <div className="w-full h-full sm:h-auto sm:max-w-2xl sm:max-h-[90vh] rounded-none sm:rounded-md border border-border-subtle bg-surface shadow-2xl overflow-hidden flex flex-col">
        <div className="flex items-center justify-between border-b border-border-subtle px-4 sm:px-6 py-4 shrink-0">
          <div>
            <span className="inline-block rounded-sm bg-page-bg border border-border-subtle px-2 py-0.5 font-mono text-mono-sm text-muted-text">
              {activeProject ? activeProject.key : "TASK"}
            </span>
            <h2
              id="create-task-modal-title"
              className="mt-1 font-headline text-headline-md text-on-surface"
            >
              Create Task
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-muted-text hover:bg-page-bg hover:text-on-surface"
            aria-label="Close create task modal"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
          {error && (
            <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
              {error}
            </div>
          )}

          {!project && (
            <div>
              <label htmlFor="task-project-select" className="block font-label text-label-lg text-on-surface mb-1.5">
                Project <span className="text-status-red">*</span>
              </label>
              {loadingProjects ? (
                <div className="rounded border border-border-subtle bg-page-bg px-3 py-2 text-body-sm text-muted-text">
                  Loading projects...
                </div>
              ) : availableProjects.length === 0 ? (
                <div className="rounded border border-border-subtle bg-page-bg px-3.5 py-3 text-body-sm text-muted-text flex items-center justify-between gap-3">
                  <span>
                    Join an open project as a Contributor (or ask a Project Lead/Admin) to create tasks.
                  </span>
                  <Link
                    to="/projects"
                    onClick={handleClose}
                    className="shrink-0 rounded bg-foss-green px-3 py-1 font-label text-label-sm text-on-dark hover:bg-foss-green-hover"
                  >
                    Browse Projects
                  </Link>
                </div>
              ) : (
                <select
                  id="task-project-select"
                  value={selectedProjectId}
                  onChange={(e) => {
                    setSelectedProjectId(e.target.value);
                    setAssigneeId("");
                    setSelectedLabelIds([]);
                  }}
                  className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
                >
                  {availableProjects.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name} ({p.key})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div>
            <label htmlFor="task-title-input" className="block font-label text-label-lg text-on-surface mb-1.5">
              Title <span className="text-status-red">*</span>
            </label>
            <input
              id="task-title-input"
              type="text"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Fix keyboard navigation in drawer"
              className="w-full rounded border border-border-subtle bg-surface px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="task-desc-input" className="block font-label text-label-lg text-on-surface mb-1.5">
              Description
            </label>
            <textarea
              id="task-desc-input"
              rows={4}
              value={descriptionMd}
              onChange={(e) => setDescriptionMd(e.target.value)}
              placeholder="Add acceptance criteria, steps to reproduce, or helpful context..."
              className="w-full rounded border border-border-subtle bg-surface px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="task-status-select" className="block font-label text-label-lg text-on-surface mb-1.5">
                Column / Status
              </label>
              <select
                id="task-status-select"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-assignee-select" className="block font-label text-label-lg text-on-surface mb-1.5">
                Assignee
              </label>
              <select
                id="task-assignee-select"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              >
                <option value="">Unassigned</option>
                {(activeProject?.members || []).map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.full_name} ({member.project_role})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-priority-select" className="block font-label text-label-lg text-on-surface mb-1.5">
                Priority
              </label>
              <select
                id="task-priority-select"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              >
                {PRIORITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-due-date-input" className="block font-label text-label-lg text-on-surface mb-1.5">
                Due Date
              </label>
              <input
                id="task-due-date-input"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="block font-label text-label-lg text-on-surface mb-1.5">Story Points</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setStoryPoints("")}
                className={`rounded border px-3 py-1.5 text-label-sm transition ${
                  storyPoints === ""
                    ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                    : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                }`}
              >
                None
              </button>
              {STORY_POINT_OPTIONS.map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => setStoryPoints(String(pt))}
                  className={`rounded border px-3 py-1.5 text-label-sm transition ${
                    storyPoints === String(pt)
                      ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                      : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                  }`}
                >
                  {pt} pt
                </button>
              ))}
            </div>
          </div>

          {(activeProject?.labels || []).length > 0 && (
            <div>
              <span className="block font-label text-label-lg text-on-surface mb-1.5">Labels</span>
              <div className="flex flex-wrap gap-2">
                {activeProject.labels.map((label) => {
                  const selected = selectedLabelIds.includes(label.id);
                  return (
                    <button
                      key={label.id}
                      type="button"
                      onClick={() => toggleLabel(label.id)}
                      className={`rounded-full border px-3 py-1 text-label-sm transition ${
                        selected
                          ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                          : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                      }`}
                    >
                      {label.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <label className="inline-flex items-center gap-2 text-body-sm text-muted-text cursor-pointer">
              <input
                type="checkbox"
                checked={createAnother}
                onChange={(e) => setCreateAnother(e.target.checked)}
                className="rounded border-border-subtle text-foss-green focus:ring-foss-green"
              />
              Create another
            </label>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                className="rounded border border-border-subtle px-4 py-2 text-label-lg text-on-surface hover:bg-page-bg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !activeProject}
                className="rounded bg-foss-green px-4 py-2 text-label-lg font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
              >
                {submitting ? "Creating..." : "Create Task"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
