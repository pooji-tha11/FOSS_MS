import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import CreateTaskModal from "../components/CreateTaskModal.jsx";
import TaskDetailDrawer from "../components/TaskDetailDrawer.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

const PRIMARY_COLUMNS = [
  { key: "todo", label: "To Do", dotClass: "bg-muted-text" },
  { key: "in_progress", label: "In Progress", dotClass: "bg-status-blue" },
  { key: "in_review", label: "In Review", dotClass: "bg-status-amber" },
  { key: "done", label: "Done", dotClass: "bg-foss-green" },
];

const BACKLOG_COLUMN = { key: "backlog", label: "Backlog", dotClass: "bg-on-dark-muted" };

const PRIORITY_STYLES = {
  high: "bg-status-red-tint text-status-red border-status-red/30",
  medium: "bg-status-amber-tint text-status-amber border-status-amber/30",
  low: "bg-page-bg text-muted-text border-border-subtle",
};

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

export default function ProjectBoardPage() {
  const { projectId } = useParams();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const [project, setProject] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [capabilities, setCapabilities] = useState({});
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [labelFilter, setLabelFilter] = useState("all");
  const [showBacklog, setShowBacklog] = useState(false);

  // Modals / Drawers
  const [createOpen, setCreateOpen] = useState(false);
  const [createInitialStatus, setCreateInitialStatus] = useState("todo");
  const [selectedTaskId, setSelectedTaskId] = useState(null);

  // Drag-and-drop state
  const [draggedTaskId, setDraggedTaskId] = useState(null);
  const [dragOverColumn, setDragOverColumn] = useState(null);

  const loadBoard = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      if (assigneeFilter !== "all") params.set("assignee_id", assigneeFilter);
      if (priorityFilter !== "all") params.set("priority", priorityFilter);
      if (labelFilter !== "all") params.set("label", labelFilter);

      const qs = params.toString();
      const url = `/api/v1/projects/${projectId}/tasks${qs ? `?${qs}` : ""}`;
      const data = await apiFetch(url);
      setProject(data.project);
      setTasks(data.tasks || []);
      setCapabilities(data.user_capabilities || {});
      setNotFound(false);
    } catch (err) {
      if (err.status === 404) {
        setNotFound(true);
      } else {
        setError(err.message || "Could not load project board.");
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, searchQuery, assigneeFilter, priorityFilter, labelFilter]);

  useEffect(() => {
    setLoading(true);
    loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    const taskParam = searchParams.get("task");
    if (taskParam) {
      const parsed = Number(taskParam);
      if (Number.isInteger(parsed) && parsed > 0) {
        setSelectedTaskId(parsed);
      }
    }
  }, [searchParams]);

  useEffect(() => {
    const onTaskCreated = (e) => {
      if (String(e.detail?.project_id) === String(projectId)) {
        loadBoard();
      }
    };
    window.addEventListener("foss:task-created", onTaskCreated);
    return () => window.removeEventListener("foss:task-created", onTaskCreated);
  }, [projectId, loadBoard]);

  const hasBacklogTasks = useMemo(
    () => tasks.some((t) => t.status === "backlog"),
    [tasks]
  );

  const visibleColumns = useMemo(() => {
    if (showBacklog || hasBacklogTasks) {
      return [BACKLOG_COLUMN, ...PRIMARY_COLUMNS];
    }
    return PRIMARY_COLUMNS;
  }, [showBacklog, hasBacklogTasks]);

  const tasksByColumn = useMemo(() => {
    const grouped = {
      backlog: [],
      todo: [],
      in_progress: [],
      in_review: [],
      done: [],
    };
    for (const task of tasks) {
      if (grouped[task.status]) {
        grouped[task.status].push(task);
      }
    }
    for (const key of Object.keys(grouped)) {
      grouped[key].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id);
    }
    return grouped;
  }, [tasks]);

  const canManageSettings = useMemo(() => {
    if (!project || !user) return false;
    if (user.role === "club_admin") return true;
    return (project.members || []).some(
      (m) => m.user_id === user.id && m.project_role === "project_lead"
    );
  }, [project, user]);

  const openCreateModal = (initialStatus = "todo") => {
    setCreateInitialStatus(initialStatus);
    setCreateOpen(true);
  };

  // `placement` names a neighbouring task, since filters can hide part of the column
  const handleMoveTask = async (taskId, targetStatus, targetPosition, placement = {}) => {
    if (!capabilities.can_edit) return;
    const moving = tasks.find((t) => t.id === taskId);
    if (!moving) return;

    const prevTasks = tasks;
    // Optimistic update
    setTasks((current) => {
      const targetSiblings = current
        .filter((t) => t.status === targetStatus && t.id !== taskId)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id);
      const insertAt = Math.max(0, Math.min(targetPosition, targetSiblings.length));
      const updatedMoving = { ...moving, status: targetStatus };
      const reordered = [...targetSiblings];
      reordered.splice(insertAt, 0, updatedMoving);
      const posMap = new Map(reordered.map((t, idx) => [t.id, idx]));

      return current.map((t) => {
        if (t.id === taskId) {
          return { ...t, status: targetStatus, position: posMap.get(t.id) };
        }
        if (posMap.has(t.id)) {
          return { ...t, position: posMap.get(t.id) };
        }
        return t;
      });
    });

    try {
      await apiFetch(`/api/v1/tasks/${taskId}/move`, {
        method: "PATCH",
        body: JSON.stringify({ status: targetStatus, ...placement }),
      });
      await loadBoard();
    } catch (err) {
      setTasks(prevTasks);
      setError(err.message || "Could not move task.");
    }
  };

  const handleColumnDrop = async (e, columnKey) => {
    e.preventDefault();
    setDragOverColumn(null);
    if (!capabilities.can_edit) return;

    const rawId = e.dataTransfer.getData("text/plain");
    const taskId = Number(rawId || draggedTaskId);
    setDraggedTaskId(null);
    if (!taskId) return;

    const siblings = tasksByColumn[columnKey].filter((t) => t.id !== taskId);
    await handleMoveTask(taskId, columnKey, siblings.length);
  };

  const handleCardDrop = async (e, columnKey, targetTaskId) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverColumn(null);
    if (!capabilities.can_edit) return;

    const rawId = e.dataTransfer.getData("text/plain");
    const draggedId = Number(rawId || draggedTaskId);
    setDraggedTaskId(null);
    if (!draggedId || draggedId === targetTaskId) return;

    const siblings = tasksByColumn[columnKey].filter((t) => t.id !== draggedId);
    const targetIdx = siblings.findIndex((t) => t.id === targetTaskId);
    if (targetIdx === -1) {
      await handleMoveTask(draggedId, columnKey, siblings.length);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const dropBelow = e.clientY > rect.top + rect.height / 2;
    const position = dropBelow ? targetIdx + 1 : targetIdx;
    await handleMoveTask(
      draggedId,
      columnKey,
      position,
      dropBelow ? { after_task_id: targetTaskId } : { before_task_id: targetTaskId }
    );
  };

  if (notFound) {
    return <NotFoundPage />;
  }

  return (
    <AppShell breadcrumb={project ? `Projects / ${project.name} / Board` : "Projects / Board"}>
      <div className="p-0 sm:p-2 md:p-6 max-w-[1440px] w-full min-w-0 mx-auto space-y-5">
        {loading && !project ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-24 rounded-md bg-skeleton-base" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-96 rounded-md bg-skeleton-base" />
              ))}
            </div>
          </div>
        ) : project ? (
          <>
            {/* Project Header + Navigation Tabs */}
            <div className="rounded-md border border-border-subtle bg-surface px-6 pt-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center rounded-sm border border-border-subtle bg-page-bg px-2.5 py-0.5 font-mono text-mono-sm text-on-surface">
                      {project.key}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-foss-green-tint px-2.5 py-0.5 font-label text-label-sm text-foss-green-hover">
                      {project.visibility === "invite_only" ? "Invite-Only" : "Club-Wide"}
                    </span>
                    <span className="inline-flex items-center rounded-full border border-border-subtle px-2.5 py-0.5 font-label text-label-sm text-muted-text capitalize">
                      {project.status}
                    </span>
                  </div>
                  <h1 className="mt-2 font-headline text-headline-lg text-on-surface">
                    {project.name}
                  </h1>
                </div>

                <div className="flex items-center gap-2.5">
                  {!capabilities.can_create && (
                    <span className="inline-flex items-center rounded-sm border border-border-subtle bg-page-bg px-3 py-1.5 font-label text-label-sm text-muted-text">
                      View only
                    </span>
                  )}
                  {capabilities.can_create && (
                    <button
                      type="button"
                      onClick={() => openCreateModal("todo")}
                      className="inline-flex items-center gap-1.5 rounded bg-foss-green px-4 py-2 font-label text-label-lg text-on-dark hover:bg-foss-green-hover transition-colors duration-state-change"
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        add
                      </span>
                      Create Task
                    </button>
                  )}
                </div>
              </div>

              <nav aria-label="Project sections" className="flex items-center gap-6 border-t border-border-subtle">
                <Link
                  to={`/projects/${project.id}`}
                  className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
                >
                  Overview
                </Link>
                <span className="py-3 border-b-2 border-foss-green font-label text-label-lg text-on-surface">
                  Board
                </span>
                <Link
                  to={`/projects/${project.id}/backlog`}
                  className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
                >
                  Backlog
                </Link>
                <Link
                  to={`/sprints?project_id=${project.id}`}
                  className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
                >
                  Sprints
                </Link>
                {canManageSettings && (
                  <Link
                    to={`/projects/${project.id}/settings`}
                    className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
                  >
                    Settings
                  </Link>
                )}
              </nav>
            </div>

            {error && (
              <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
                {error}
              </div>
            )}

            {/* Filter Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface px-4 py-3">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="relative w-full sm:min-w-[200px] sm:max-w-xs sm:flex-1">
                  <span
                    className="material-symbols-outlined text-[18px] text-muted-text absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  >
                    search
                  </span>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by key or title..."
                    aria-label="Filter board tasks"
                    className="w-full rounded-sm border border-border-subtle bg-page-bg pl-9 pr-3 py-1.5 text-body-sm text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Filter by assignee"
                  value={assigneeFilter}
                  onChange={(e) => setAssigneeFilter(e.target.value)}
                  className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
                >
                  <option value="all">All assignees</option>
                  {(project.members || []).map((m) => (
                    <option key={m.user_id} value={String(m.user_id)}>
                      {m.full_name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by priority"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
                >
                  <option value="all">All priorities</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>

                {(project.labels || []).length > 0 && (
                  <select
                    aria-label="Filter by label"
                    value={labelFilter}
                    onChange={(e) => setLabelFilter(e.target.value)}
                    className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
                  >
                    <option value="all">All labels</option>
                    {project.labels.map((l) => (
                      <option key={l.id} value={l.name}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!hasBacklogTasks && (
                  <button
                    type="button"
                    onClick={() => setShowBacklog((s) => !s)}
                    className={`rounded-sm border px-3 py-1.5 font-label text-label-sm transition ${
                      showBacklog
                        ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                        : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
                    }`}
                  >
                    {showBacklog ? "Hide Backlog" : "Show Backlog"}
                  </button>
                )}
                {(searchQuery || assigneeFilter !== "all" || priorityFilter !== "all" || labelFilter !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setAssigneeFilter("all");
                      setPriorityFilter("all");
                      setLabelFilter("all");
                    }}
                    className="rounded-sm border border-border-subtle px-2.5 py-1.5 font-label text-label-sm text-muted-text hover:text-on-surface"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            {/* Kanban Columns */}
            <div className="w-full overflow-x-auto overscroll-x-contain pb-2">
              <div className="flex gap-4 min-w-full">
                {visibleColumns.map((col) => {
                  const columnTasks = tasksByColumn[col.key] || [];
                  const isDropTarget = dragOverColumn === col.key;

                  return (
                    <section
                      key={col.key}
                      aria-label={`${col.label} column`}
                      onDragOver={(e) => {
                        if (!capabilities.can_edit) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (dragOverColumn !== col.key) setDragOverColumn(col.key);
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget)) {
                          setDragOverColumn(null);
                        }
                      }}
                      onDrop={(e) => handleColumnDrop(e, col.key)}
                      className={`w-72 sm:w-80 lg:flex-1 lg:min-w-60 shrink-0 flex min-h-[460px] flex-col rounded-md border p-3 transition-colors duration-state-change ${
                        isDropTarget
                          ? "border-foss-green bg-foss-green-tint/40"
                          : "border-border-subtle bg-page-bg"
                      }`}
                    >
                    {/* Column Header */}
                    <div className="mb-3 flex items-center justify-between px-1">
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full ${col.dotClass}`} />
                        <h2 className="font-title text-title-md text-on-surface">{col.label}</h2>
                        <span className="rounded-full bg-surface border border-border-subtle px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                          {columnTasks.length}
                        </span>
                      </div>

                      {capabilities.can_create && (
                        <button
                          type="button"
                          onClick={() => openCreateModal(col.key)}
                          title={`Add task to ${col.label}`}
                          aria-label={`Add task to ${col.label}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted-text hover:bg-surface hover:text-on-surface"
                        >
                          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                            add
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Task Cards */}
                    <div className="flex-1 space-y-2.5">
                      {columnTasks.map((task) => {
                        const priorityClass =
                          PRIORITY_STYLES[task.priority] || PRIORITY_STYLES.medium;
                        const isDragging = draggedTaskId === task.id;

                        return (
                          <article
                            key={task.id}
                            draggable={Boolean(capabilities.can_edit)}
                            onDragStart={(e) => {
                              if (!capabilities.can_edit) return;
                              e.dataTransfer.setData("text/plain", String(task.id));
                              e.dataTransfer.effectAllowed = "move";
                              setDraggedTaskId(task.id);
                            }}
                            onDragEnd={() => {
                              setDraggedTaskId(null);
                              setDragOverColumn(null);
                            }}
                            onDragOver={(e) => {
                              if (!capabilities.can_edit) return;
                              e.preventDefault();
                              if (dragOverColumn !== col.key) setDragOverColumn(col.key);
                            }}
                            onDrop={(e) => handleCardDrop(e, col.key, task.id)}
                            onClick={() => setSelectedTaskId(task.id)}
                            className={`cursor-pointer rounded border border-border-subtle bg-surface p-3.5 shadow-sm transition hover:border-foss-green ${
                              isDragging ? "opacity-50" : "opacity-100"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <span className="font-mono text-mono-sm text-muted-text">
                                {task.task_key}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${priorityClass}`}
                              >
                                {task.priority}
                              </span>
                            </div>

                            <h3 className="font-title text-body-md font-semibold text-on-surface line-clamp-2 mb-2.5">
                              {task.title}
                            </h3>

                            {(task.labels || []).length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mb-3">
                                {task.labels.map((label) => (
                                  <span
                                    key={label.id}
                                    className="rounded-full border border-border-subtle bg-page-bg px-2 py-0.5 text-[11px] font-medium text-body-text"
                                  >
                                    {label.name}
                                  </span>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2.5 text-label-sm text-muted-text">
                              <div className="flex items-center gap-2.5">
                                {task.subtasks_total > 0 && (
                                  <span
                                    className="inline-flex items-center gap-1"
                                    title="Subtasks completed"
                                  >
                                    <span
                                      className="material-symbols-outlined text-[14px]"
                                      aria-hidden="true"
                                    >
                                      check_box
                                    </span>
                                    {task.subtasks_done}/{task.subtasks_total}
                                  </span>
                                )}
                                {task.comments_count > 0 && (
                                  <span className="inline-flex items-center gap-1" title="Comments">
                                    <span
                                      className="material-symbols-outlined text-[14px]"
                                      aria-hidden="true"
                                    >
                                      chat_bubble_outline
                                    </span>
                                    {task.comments_count}
                                  </span>
                                )}
                                {task.attachments_count > 0 && (
                                  <span className="inline-flex items-center gap-1" title="Attachments">
                                    <span
                                      className="material-symbols-outlined text-[14px]"
                                      aria-hidden="true"
                                    >
                                      attach_file
                                    </span>
                                    {task.attachments_count}
                                  </span>
                                )}
                                {task.story_points != null && (
                                  <span className="rounded bg-page-bg px-1.5 py-0.5 font-mono text-[11px] text-on-surface">
                                    {task.story_points}p
                                  </span>
                                )}
                                {task.due_date && (
                                  <span className="text-[11px]">{task.due_date}</span>
                                )}
                              </div>

                              {task.assignee ? (
                                <span
                                  title={task.assignee.full_name}
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foss-green-tint font-label text-[11px] font-semibold text-foss-green-hover"
                                >
                                  {getInitials(task.assignee.full_name)}
                                </span>
                              ) : (
                                <span className="text-[11px] italic">Unassigned</span>
                              )}
                            </div>
                          </article>
                        );
                      })}

                      {columnTasks.length === 0 && (
                        <div className="rounded border border-dashed border-border-subtle px-3 py-6 text-center text-body-sm text-muted-text">
                          No tasks in {col.label}
                        </div>
                      )}
                    </div>

                    {capabilities.can_create && (
                      <button
                        type="button"
                        onClick={() => openCreateModal(col.key)}
                        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded border border-dashed border-border-subtle py-2 font-label text-label-sm text-muted-text hover:border-foss-green hover:bg-surface hover:text-on-surface transition-colors duration-state-change"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          add
                        </span>
                        Add task
                      </button>
                    )}
                  </section>
                );
              })}
              </div>
            </div>
          </>
        ) : null}
      </div>

      <CreateTaskModal
        isOpen={createOpen}
        project={project}
        initialStatus={createInitialStatus}
        onClose={() => setCreateOpen(false)}
        onCreated={() => loadBoard()}
      />

      <TaskDetailDrawer
        taskId={selectedTaskId}
        project={project}
        onClose={() => setSelectedTaskId(null)}
        onTaskUpdated={() => loadBoard()}
        onTaskDeleted={() => {
          setSelectedTaskId(null);
          loadBoard();
        }}
      />
    </AppShell>
  );
}
