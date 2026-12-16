import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../utils/api.js";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getAttachmentIcon(mimeType = "") {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "picture_as_pdf";
  if (mimeType === "application/zip") return "folder_zip";
  return "description";
}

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

function formatTimestamp(isoString) {
  if (!isoString) return "";
  try {
    return new Date(isoString).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return isoString;
  }
}

function getInitials(name = "") {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("") || "?"
  );
}

/**
 * Safely render markdown-like text as React nodes without innerHTML.
 * Only http(s) markdown links [label](url) are rendered as clickable anchors.
 */
function SafeFormattedText({ text, emptyLabel = "Nothing here yet." }) {
  if (!text || !text.trim()) {
    return <p className="text-body-sm italic text-muted-text">{emptyLabel}</p>;
  }

  const renderInline = (line, lineIdx) => {
    const linkPattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    const parts = [];
    let lastIndex = 0;
    let match;

    while ((match = linkPattern.exec(line)) !== null) {
      if (match.index > lastIndex) {
        parts.push(line.slice(lastIndex, match.index));
      }
      parts.push(
        <a
          key={`link-${lineIdx}-${match.index}`}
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

    if (lastIndex < line.length) {
      parts.push(line.slice(lastIndex));
    }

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

export default function TaskDetailDrawer({
  taskId,
  project,
  onClose,
  onTaskUpdated,
  onTaskDeleted,
}) {
  const [task, setTask] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("comments");

  // Title edit state
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // Description edit state
  const [editingDescription, setEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState("");

  // Subtask input
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [subtaskBusy, setSubtaskBusy] = useState(false);

  // Attachment upload/delete state
  const fileInputRef = useRef(null);
  const [attachmentBusy, setAttachmentBusy] = useState(false);

  // Comment input
  const [commentDraft, setCommentDraft] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);

  // Delete confirmation
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!taskId) {
      setTask(null);
      setError("");
      setConfirmDelete(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError("");
    setConfirmDelete(false);
    setEditingTitle(false);
    setEditingDescription(false);
    setActiveTab("comments");

    apiFetch(`/api/v1/tasks/${taskId}`)
      .then((data) => {
        if (!cancelled) {
          setTask(data.task);
          setTitleDraft(data.task.title || "");
          setDescriptionDraft(data.task.description_md || "");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || "Could not load task details.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [taskId]);

  useEffect(() => {
    if (!taskId) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !editingTitle && !editingDescription) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [taskId, editingTitle, editingDescription, onClose]);

  if (!taskId) {
    return null;
  }

  const caps = task?.user_capabilities || {};
  const members = project?.members || task?.project_members || [];
  const projectLabels = project?.labels || task?.project_labels || [];

  const applyUpdatedTask = (updatedTask) => {
    setTask(updatedTask);
    setTitleDraft(updatedTask.title || "");
    setDescriptionDraft(updatedTask.description_md || "");
    if (onTaskUpdated) {
      onTaskUpdated(updatedTask);
    }
  };

  const patchTask = async (payload) => {
    if (!task) return;
    setSaving(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      applyUpdatedTask(data.task);
      return true;
    } catch (err) {
      setError(err.message || "Could not update task.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleTitleSave = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setError("Title cannot be empty.");
      return;
    }
    if (trimmed === task.title) {
      setEditingTitle(false);
      return;
    }
    const ok = await patchTask({ title: trimmed });
    if (ok) setEditingTitle(false);
  };

  const handleDescriptionSave = async () => {
    const ok = await patchTask({ description_md: descriptionDraft });
    if (ok) setEditingDescription(false);
  };

  const handleLabelToggle = async (labelId) => {
    if (!caps.can_edit || !task) return;
    const currentIds = (task.labels || []).map((l) => l.id);
    const nextIds = currentIds.includes(labelId)
      ? currentIds.filter((id) => id !== labelId)
      : [...currentIds, labelId];
    await patchTask({ label_ids: nextIds });
  };

  const handleAddSubtask = async (e) => {
    e.preventDefault();
    const trimmed = newSubtaskTitle.trim();
    if (!trimmed || !task) return;
    setSubtaskBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/tasks/${task.id}/subtasks`, {
        method: "POST",
        body: JSON.stringify({ title: trimmed }),
      });
      setNewSubtaskTitle("");
      applyUpdatedTask(data.task);
    } catch (err) {
      setError(err.message || "Could not add subtask.");
    } finally {
      setSubtaskBusy(false);
    }
  };

  const handleToggleSubtask = async (subtask) => {
    if (!caps.can_subtask || !task) return;
    setSubtaskBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/tasks/${task.id}/subtasks/${subtask.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_completed: !subtask.is_completed }),
      });
      applyUpdatedTask(data.task);
    } catch (err) {
      setError(err.message || "Could not update subtask.");
    } finally {
      setSubtaskBusy(false);
    }
  };

  const handleDeleteSubtask = async (subtaskId) => {
    if (!caps.can_subtask || !task) return;
    setSubtaskBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/tasks/${task.id}/subtasks/${subtaskId}`, {
        method: "DELETE",
      });
      applyUpdatedTask(data.task);
    } catch (err) {
      setError(err.message || "Could not delete subtask.");
    } finally {
      setSubtaskBusy(false);
    }
  };

  const handleUploadAttachment = async (e) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file || !task) return;

    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError("File exceeds the 10 MB maximum attachment size.");
      return;
    }

    setAttachmentBusy(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const data = await apiFetch(`/api/v1/tasks/${task.id}/attachments`, {
        method: "POST",
        body: formData,
      });
      applyUpdatedTask(data.task);
    } catch (err) {
      setError(err.message || "Could not upload attachment.");
    } finally {
      setAttachmentBusy(false);
    }
  };

  const handleDeleteAttachment = async (attachmentId) => {
    if (!task) return;
    setAttachmentBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/attachments/${attachmentId}`, {
        method: "DELETE",
      });
      applyUpdatedTask(data.task);
    } catch (err) {
      setError(err.message || "Could not delete attachment.");
    } finally {
      setAttachmentBusy(false);
    }
  };

  const handlePostComment = async (e) => {
    e.preventDefault();
    const trimmed = commentDraft.trim();
    if (!trimmed || !task) return;
    setCommentSubmitting(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/tasks/${task.id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body_md: trimmed }),
      });
      setCommentDraft("");
      applyUpdatedTask(data.task);
    } catch (err) {
      setError(err.message || "Could not post comment.");
    } finally {
      setCommentSubmitting(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!caps.can_delete || !task) return;
    setSaving(true);
    setError("");
    try {
      await apiFetch(`/api/v1/tasks/${task.id}`, {
        method: "DELETE",
      });
      if (onTaskDeleted) {
        onTaskDeleted(task.id);
      }
      onClose();
    } catch (err) {
      setError(err.message || "Could not delete task.");
      setSaving(false);
    }
  };

  const subtasksTotal = task?.subtasks?.length || 0;
  const subtasksDone = (task?.subtasks || []).filter((s) => s.is_completed).length;
  const subtaskPct = subtasksTotal > 0 ? Math.round((subtasksDone / subtasksTotal) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-near-black/40"
      role="dialog"
      aria-modal="true"
      aria-label="Task details drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-surface border-l border-border-subtle shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-6 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {task && (
              <span className="inline-flex items-center rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-on-surface">
                {task.task_key}
              </span>
            )}
            {task && (
              <span className="truncate text-body-sm text-muted-text">
                {task.project_name}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {caps.can_delete && !confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1 rounded border border-border-subtle px-2.5 py-1.5 text-label-sm text-status-red hover:bg-status-red-tint hover:border-status-red/30"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  delete
                </span>
                Delete
              </button>
            )}
            {caps.can_delete && confirmDelete && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeleteTask}
                  className="rounded bg-status-red px-2.5 py-1 text-label-sm text-on-dark hover:opacity-90 disabled:opacity-50"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmDelete(false)}
                  className="rounded border border-border-subtle px-2 py-1 text-label-sm text-muted-text hover:text-on-surface"
                >
                  Cancel
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close task detail drawer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-muted-text hover:bg-page-bg hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {error && (
            <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-7 w-2/3 rounded bg-skeleton-base" />
              <div className="h-24 w-full rounded bg-skeleton-base" />
              <div className="h-32 w-full rounded bg-skeleton-base" />
            </div>
          ) : task ? (
            <>
              {/* Title */}
              <div>
                {editingTitle && caps.can_edit ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      maxLength={200}
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleTitleSave();
                        if (e.key === "Escape") {
                          setTitleDraft(task.title);
                          setEditingTitle(false);
                        }
                      }}
                      autoFocus
                      className="w-full rounded border border-foss-green bg-surface px-3 py-2 font-headline text-headline-md text-on-surface focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleTitleSave}
                        className="rounded bg-foss-green px-3 py-1 text-label-sm text-on-dark hover:bg-foss-green-hover"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTitleDraft(task.title);
                          setEditingTitle(false);
                        }}
                        className="rounded border border-border-subtle px-3 py-1 text-label-sm text-muted-text hover:text-on-surface"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-headline text-headline-lg text-on-surface">
                      {task.title}
                    </h2>
                    {caps.can_edit && (
                      <button
                        type="button"
                        onClick={() => setEditingTitle(true)}
                        className="shrink-0 rounded-sm border border-border-subtle px-2 py-1 text-label-sm text-muted-text hover:bg-page-bg hover:text-on-surface"
                      >
                        Edit title
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 gap-4 rounded-md border border-border-subtle bg-page-bg p-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="drawer-status-select" className="block font-label text-label-sm text-muted-text mb-1">
                    Status
                  </label>
                  <select
                    id="drawer-status-select"
                    disabled={!caps.can_edit || saving}
                    value={task.status}
                    onChange={(e) => patchTask({ status: e.target.value })}
                    className="w-full rounded border border-border-subtle bg-surface px-2.5 py-1.5 text-body-sm text-on-surface disabled:bg-page-bg disabled:text-muted-text focus:border-foss-green focus:outline-none"
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="drawer-assignee-select" className="block font-label text-label-sm text-muted-text mb-1">
                    Assignee
                  </label>
                  <select
                    id="drawer-assignee-select"
                    disabled={!caps.can_edit || saving}
                    value={task.assignee_id || ""}
                    onChange={(e) => patchTask({ assignee_id: e.target.value ? Number(e.target.value) : null })}
                    className="w-full rounded border border-border-subtle bg-surface px-2.5 py-1.5 text-body-sm text-on-surface disabled:bg-page-bg disabled:text-muted-text focus:border-foss-green focus:outline-none"
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="drawer-priority-select" className="block font-label text-label-sm text-muted-text mb-1">
                    Priority
                  </label>
                  <select
                    id="drawer-priority-select"
                    disabled={!caps.can_edit || saving}
                    value={task.priority}
                    onChange={(e) => patchTask({ priority: e.target.value })}
                    className="w-full rounded border border-border-subtle bg-surface px-2.5 py-1.5 text-body-sm text-on-surface disabled:bg-page-bg disabled:text-muted-text focus:border-foss-green focus:outline-none"
                  >
                    {PRIORITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="drawer-due-date" className="block font-label text-label-sm text-muted-text mb-1">
                    Due Date
                  </label>
                  <input
                    id="drawer-due-date"
                    type="date"
                    disabled={!caps.can_edit || saving}
                    value={task.due_date || ""}
                    onChange={(e) => patchTask({ due_date: e.target.value || null })}
                    className="w-full rounded border border-border-subtle bg-surface px-2.5 py-1.5 text-body-sm text-on-surface disabled:bg-page-bg disabled:text-muted-text focus:border-foss-green focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="drawer-points-select" className="block font-label text-label-sm text-muted-text mb-1">
                    Story Points
                  </label>
                  <select
                    id="drawer-points-select"
                    disabled={!caps.can_edit || saving}
                    value={task.story_points ?? ""}
                    onChange={(e) =>
                      patchTask({ story_points: e.target.value ? Number(e.target.value) : null })
                    }
                    className="w-full rounded border border-border-subtle bg-surface px-2.5 py-1.5 text-body-sm text-on-surface disabled:bg-page-bg disabled:text-muted-text focus:border-foss-green focus:outline-none"
                  >
                    <option value="">Unset</option>
                    {STORY_POINT_OPTIONS.map((pt) => (
                      <option key={pt} value={pt}>
                        {pt} pt
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="block font-label text-label-sm text-muted-text mb-1">Reporter</span>
                  <div className="px-1 py-1.5 text-body-sm text-on-surface truncate">
                    {task.reporter?.full_name || "Unknown"}
                  </div>
                </div>
              </div>

              {/* Labels */}
              {projectLabels.length > 0 && (
                <div>
                  <span className="block font-label text-label-lg text-on-surface mb-2">Labels</span>
                  <div className="flex flex-wrap gap-2">
                    {projectLabels.map((label) => {
                      const active = (task.labels || []).some((l) => l.id === label.id);
                      if (!caps.can_edit && !active) return null;
                      return (
                        <button
                          key={label.id}
                          type="button"
                          disabled={!caps.can_edit || saving}
                          onClick={() => handleLabelToggle(label.id)}
                          className={`rounded-full border px-3 py-1 text-label-sm transition ${
                            active
                              ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                              : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                          } disabled:cursor-default`}
                        >
                          {label.name}
                        </button>
                      );
                    })}
                    {!caps.can_edit && (task.labels || []).length === 0 && (
                      <span className="text-body-sm text-muted-text italic">No labels</span>
                    )}
                  </div>
                </div>
              )}

              {/* Description */}
              <div className="border-t border-border-subtle pt-5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-title text-title-md text-on-surface">Description</h3>
                  {caps.can_edit && !editingDescription && (
                    <button
                      type="button"
                      onClick={() => {
                        setDescriptionDraft(task.description_md || "");
                        setEditingDescription(true);
                      }}
                      className="rounded-sm border border-border-subtle px-2.5 py-1 text-label-sm text-muted-text hover:bg-page-bg hover:text-on-surface"
                    >
                      Edit
                    </button>
                  )}
                </div>

                {editingDescription && caps.can_edit ? (
                  <div className="space-y-2.5">
                    <textarea
                      rows={5}
                      value={descriptionDraft}
                      onChange={(e) => setDescriptionDraft(e.target.value)}
                      placeholder="Write a clear description..."
                      className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleDescriptionSave}
                        className="rounded bg-foss-green px-3 py-1.5 text-label-sm text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                      >
                        Save Description
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setDescriptionDraft(task.description_md || "");
                          setEditingDescription(false);
                        }}
                        className="rounded border border-border-subtle px-3 py-1.5 text-label-sm text-muted-text hover:text-on-surface"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-border-subtle bg-page-bg p-3.5">
                    <SafeFormattedText
                      text={task.description_md}
                      emptyLabel="No description added."
                    />
                  </div>
                )}
              </div>

              {/* Subtasks */}
              <div className="border-t border-border-subtle pt-5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-title text-title-md text-on-surface">
                    Subtasks ({subtasksDone}/{subtasksTotal})
                  </h3>
                  {subtasksTotal > 0 && (
                    <span className="text-label-sm text-muted-text">{subtaskPct}% complete</span>
                  )}
                </div>

                {subtasksTotal > 0 && (
                  <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-border-subtle">
                    <div
                      className="h-full bg-foss-green transition-all duration-state-change"
                      style={{ width: `${subtaskPct}%` }}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  {(task.subtasks || []).map((subtask) => (
                    <div
                      key={subtask.id}
                      className="flex items-center justify-between gap-2 rounded border border-border-subtle bg-surface px-3 py-2"
                    >
                      <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={subtask.is_completed}
                          disabled={!caps.can_subtask || subtaskBusy}
                          onChange={() => handleToggleSubtask(subtask)}
                          className="h-4 w-4 rounded border-border-subtle text-foss-green focus:ring-foss-green"
                        />
                        <span
                          className={`text-body-md truncate ${
                            subtask.is_completed ? "line-through text-muted-text" : "text-on-surface"
                          }`}
                        >
                          {subtask.title}
                        </span>
                      </label>
                      {caps.can_subtask && (
                        <button
                          type="button"
                          disabled={subtaskBusy}
                          onClick={() => handleDeleteSubtask(subtask.id)}
                          aria-label={`Delete subtask ${subtask.title}`}
                          className="text-muted-text hover:text-status-red px-1"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            close
                          </span>
                        </button>
                      )}
                    </div>
                  ))}

                  {subtasksTotal === 0 && (
                    <p className="text-body-sm text-muted-text italic">No subtasks yet.</p>
                  )}
                </div>

                {caps.can_subtask && (
                  <form onSubmit={handleAddSubtask} className="mt-3 flex gap-2">
                    <input
                      type="text"
                      maxLength={200}
                      value={newSubtaskTitle}
                      onChange={(e) => setNewSubtaskTitle(e.target.value)}
                      placeholder="Add a subtask..."
                      className="flex-1 rounded border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={subtaskBusy || !newSubtaskTitle.trim()}
                      className="rounded bg-charcoal px-3 py-1.5 text-label-sm text-on-dark hover:opacity-90 disabled:opacity-50"
                    >
                      Add
                    </button>
                  </form>
                )}
              </div>

              {/* Attachments */}
              <div className="border-t border-border-subtle pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div>
                    <h3 className="font-title text-title-md text-on-surface">
                      Attachments ({(task.attachments || []).length})
                    </h3>
                    <p className="text-[11px] text-muted-text">
                      Max 10 MB · PNG, JPEG, GIF, WebP, PDF, plain text, or ZIP
                    </p>
                  </div>

                  {caps.can_upload && (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.log,.md,.csv,.json,.zip"
                        onChange={handleUploadAttachment}
                        className="hidden"
                        aria-label="Upload attachment file"
                      />
                      <button
                        type="button"
                        disabled={attachmentBusy}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded border border-border-subtle bg-surface px-3 py-1.5 font-label text-label-sm text-on-surface hover:border-foss-green hover:bg-page-bg disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          attach_file
                        </span>
                        {attachmentBusy ? "Uploading..." : "Add file"}
                      </button>
                    </>
                  )}
                </div>

                {(task.attachments || []).length === 0 ? (
                  <p className="text-body-sm text-muted-text italic">No attachments yet.</p>
                ) : (
                  <div className="space-y-2">
                    {task.attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-3 rounded border border-border-subtle bg-page-bg px-3 py-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="material-symbols-outlined text-[20px] text-muted-text shrink-0"
                            aria-hidden="true"
                          >
                            {getAttachmentIcon(att.mime_type)}
                          </span>
                          <div className="min-w-0">
                            <a
                              href={att.download_url}
                              className="block truncate font-label text-label-sm text-on-surface hover:text-foss-green-hover hover:underline"
                            >
                              {att.original_filename}
                            </a>
                            <span className="text-[11px] text-muted-text">
                              {formatBytes(att.size_bytes)} · Uploaded by {att.uploader_name}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={att.download_url}
                            aria-label={`Download ${att.original_filename}`}
                            title="Download"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted-text hover:bg-surface hover:text-on-surface"
                          >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                              download
                            </span>
                          </a>
                          {att.can_delete && (
                            <button
                              type="button"
                              disabled={attachmentBusy}
                              onClick={() => handleDeleteAttachment(att.id)}
                              aria-label={`Delete attachment ${att.original_filename}`}
                              title="Delete attachment"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted-text hover:bg-status-red-tint hover:text-status-red disabled:opacity-50"
                            >
                              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                                delete
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Comments & Activity Tabs */}
              <div className="border-t border-border-subtle pt-5">
                <div className="flex items-center gap-6 border-b border-border-subtle mb-4">
                  <button
                    type="button"
                    onClick={() => setActiveTab("comments")}
                    className={`py-2 border-b-2 font-label text-label-lg ${
                      activeTab === "comments"
                        ? "border-foss-green text-on-surface"
                        : "border-transparent text-muted-text hover:text-on-surface"
                    }`}
                  >
                    Comments ({(task.comments || []).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("activity")}
                    className={`py-2 border-b-2 font-label text-label-lg ${
                      activeTab === "activity"
                        ? "border-foss-green text-on-surface"
                        : "border-transparent text-muted-text hover:text-on-surface"
                    }`}
                  >
                    Activity ({(task.activities || []).length})
                  </button>
                </div>

                {activeTab === "comments" ? (
                  <div className="space-y-4">
                    {(task.comments || []).length === 0 ? (
                      <p className="text-body-sm text-muted-text italic">No comments yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {task.comments.map((comment) => (
                          <div
                            key={comment.id}
                            className="rounded-md border border-border-subtle bg-page-bg p-3.5"
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <div className="flex items-center gap-2">
                                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-foss-green-tint text-label-sm font-semibold text-foss-green-hover">
                                  {getInitials(comment.author_name)}
                                </span>
                                <span className="font-label text-label-sm text-on-surface">
                                  {comment.author_name}
                                </span>
                              </div>
                              <span className="text-label-sm text-muted-text">
                                {formatTimestamp(comment.created_at)}
                              </span>
                            </div>
                            <SafeFormattedText text={comment.body_md} />
                          </div>
                        ))}
                      </div>
                    )}

                    {caps.can_comment && (
                      <form onSubmit={handlePostComment} className="space-y-2 pt-2">
                        <textarea
                          rows={3}
                          value={commentDraft}
                          onChange={(e) => setCommentDraft(e.target.value)}
                          placeholder="Write a comment..."
                          className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={commentSubmitting || !commentDraft.trim()}
                            className="rounded bg-foss-green px-4 py-1.5 text-label-lg text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                          >
                            {commentSubmitting ? "Posting..." : "Post Comment"}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {(task.activities || []).length === 0 ? (
                      <p className="text-body-sm text-muted-text italic">No activity recorded.</p>
                    ) : (
                      task.activities.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-start justify-between gap-3 rounded border border-border-subtle bg-page-bg px-3 py-2.5 text-body-sm"
                        >
                          <div className="text-body-text">
                            <span className="font-semibold text-on-surface">{entry.actor_label}</span>{" "}
                            <span>{entry.summary}</span>
                          </div>
                          <span className="shrink-0 text-label-sm text-muted-text">
                            {formatTimestamp(entry.created_at)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-border-subtle pt-4 text-label-sm text-muted-text flex items-center justify-between">
                <span>Created {formatTimestamp(task.created_at)}</span>
                <span>Updated {formatTimestamp(task.updated_at)}</span>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
