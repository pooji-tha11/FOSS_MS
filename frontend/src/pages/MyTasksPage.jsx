import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import TaskDetailDrawer from "../components/TaskDetailDrawer.jsx";
import { apiFetch } from "../utils/api.js";

const STATUS_PILLS = [
  { key: "all", label: "All" },
  { key: "backlog", label: "Backlog" },
  { key: "todo", label: "To Do" },
  { key: "in_progress", label: "In Progress" },
  { key: "in_review", label: "In Review" },
  { key: "done", label: "Done" },
];

const STATUS_BADGE = {
  backlog: "bg-page-bg text-muted-text border-border-subtle",
  todo: "bg-page-bg text-on-surface border-border-subtle",
  in_progress: "bg-status-blue-tint text-status-blue border-status-blue/30",
  in_review: "bg-status-amber-tint text-status-amber border-status-amber/30",
  done: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
};

const STATUS_LABELS = {
  backlog: "Backlog",
  todo: "To Do",
  in_progress: "In Progress",
  in_review: "In Review",
  done: "Done",
};

const PRIORITY_BADGE = {
  high: "bg-status-red-tint text-status-red border-status-red/30",
  medium: "bg-status-amber-tint text-status-amber border-status-amber/30",
  low: "bg-page-bg text-muted-text border-border-subtle",
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function toIsoDate(year, monthIdx, day) {
  const m = String(monthIdx + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

function buildCalendarCells(year, monthIdx) {
  const firstDay = new Date(year, monthIdx, 1);
  // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const prevMonthDays = new Date(year, monthIdx, 0).getDate();

  const cells = [];
  for (let i = startOffset - 1; i >= 0; i--) {
    const prevDate = new Date(year, monthIdx - 1, prevMonthDays - i);
    cells.push({
      iso: toIsoDate(prevDate.getFullYear(), prevDate.getMonth(), prevDate.getDate()),
      day: prevDate.getDate(),
      inMonth: false,
    });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      iso: toIsoDate(year, monthIdx, d),
      day: d,
      inMonth: true,
    });
  }

  while (cells.length % 7 !== 0) {
    const nextIdx = cells.length - startOffset - daysInMonth + 1;
    const nextDate = new Date(year, monthIdx + 1, nextIdx);
    cells.push({
      iso: toIsoDate(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate()),
      day: nextDate.getDate(),
      inMonth: false,
    });
  }
  return cells;
}

function formatDueDate(iso) {
  if (!iso) return "—";
  try {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

export default function MyTasksPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewMode = searchParams.get("view") === "calendar" ? "calendar" : "table";

  const [tasks, setTasks] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters
  const [statusFilter, setStatusFilter] = useState("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [dueThisWeek, setDueThisWeek] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Calendar cursor
  const now = new Date();
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState(now.getMonth());

  // Drawer
  const [selectedTaskId, setSelectedTaskId] = useState(null);

  const loadTasks = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (projectFilter !== "all") params.set("project_id", projectFilter);
      if (priorityFilter !== "all") params.set("priority", priorityFilter);
      if (dueThisWeek) params.set("due_this_week", "true");
      if (searchQuery.trim()) params.set("q", searchQuery.trim());

      const qs = params.toString();
      const data = await apiFetch(`/api/v1/tasks/my${qs ? `?${qs}` : ""}`);
      setTasks(data.tasks || []);
      setProjects(data.projects || []);
    } catch (err) {
      setError(err.message || "Could not load your tasks.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, projectFilter, priorityFilter, dueThisWeek, searchQuery]);

  useEffect(() => {
    setLoading(true);
    loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    const onTaskCreated = () => loadTasks();
    window.addEventListener("foss:task-created", onTaskCreated);
    return () => window.removeEventListener("foss:task-created", onTaskCreated);
  }, [loadTasks]);

  const setView = (nextView) => {
    const next = new URLSearchParams(searchParams);
    if (nextView === "calendar") {
      next.set("view", "calendar");
    } else {
      next.delete("view");
    }
    setSearchParams(next, { replace: true });
  };

  const hasActiveFilters =
    statusFilter !== "all" ||
    projectFilter !== "all" ||
    priorityFilter !== "all" ||
    dueThisWeek ||
    Boolean(searchQuery.trim());

  const clearFilters = () => {
    setStatusFilter("all");
    setProjectFilter("all");
    setPriorityFilter("all");
    setDueThisWeek(false);
    setSearchQuery("");
  };

  const todayIso = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
  const calendarCells = useMemo(() => buildCalendarCells(calYear, calMonth), [calYear, calMonth]);
  const monthLabel = useMemo(
    () =>
      new Date(calYear, calMonth, 1).toLocaleDateString(undefined, {
        month: "long",
        year: "numeric",
      }),
    [calYear, calMonth]
  );

  const tasksByDueDate = useMemo(() => {
    const map = new Map();
    for (const t of tasks) {
      if (!t.due_date) continue;
      if (!map.has(t.due_date)) map.set(t.due_date, []);
      map.get(t.due_date).push(t);
    }
    return map;
  }, [tasks]);

  const unscheduledTasks = useMemo(() => tasks.filter((t) => !t.due_date), [tasks]);

  const stepMonth = (delta) => {
    const d = new Date(calYear, calMonth + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  };

  const jumpToday = () => {
    const t = new Date();
    setCalYear(t.getFullYear());
    setCalMonth(t.getMonth());
  };

  return (
    <AppShell breadcrumb="My Tasks">
      <div className="p-6 max-w-[1360px] mx-auto space-y-5">
        {/* Header & View Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-headline-lg text-on-surface">My Tasks</h1>
            <p className="mt-1 text-body-sm text-muted-text">
              {tasks.length} {tasks.length === 1 ? "task" : "tasks"} assigned to you across accessible projects
            </p>
          </div>

          <div
            className="inline-flex items-center rounded border border-border-subtle bg-surface p-1"
            role="group"
            aria-label="Task view mode"
          >
            <button
              type="button"
              onClick={() => setView("table")}
              className={`inline-flex items-center gap-1.5 rounded-sm px-3 py-1.5 font-label text-label-sm transition ${
                viewMode === "table"
                  ? "bg-foss-green text-on-dark"
                  : "text-muted-text hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                table_rows
              </span>
              Table
            </button>
            <button
              type="button"
              onClick={() => setView("calendar")}
              className={`inline-flex items-center gap-1.5 rounded-sm px-3 py-1.5 font-label text-label-sm transition ${
                viewMode === "calendar"
                  ? "bg-foss-green text-on-dark"
                  : "text-muted-text hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                calendar_month
              </span>
              Calendar
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="rounded-md border border-border-subtle bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_PILLS.map((pill) => (
              <button
                key={pill.key}
                type="button"
                onClick={() => setStatusFilter(pill.key)}
                className={`rounded-full border px-3 py-1 font-label text-label-sm transition ${
                  statusFilter === pill.key
                    ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                    : "border-border-subtle bg-page-bg text-muted-text hover:text-on-surface"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <div className="relative min-w-[200px] flex-1 max-w-xs">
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
                placeholder="Search by key or title..."
                aria-label="Search my tasks"
                className="w-full rounded-sm border border-border-subtle bg-page-bg pl-9 pr-3 py-1.5 text-body-sm text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
            >
              <option value="all">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name} ({p.key})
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

            <button
              type="button"
              aria-pressed={dueThisWeek}
              onClick={() => setDueThisWeek((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-sm border px-3 py-1.5 font-label text-label-sm transition ${
                dueThisWeek
                  ? "border-foss-green bg-foss-green-tint text-foss-green-hover"
                  : "border-border-subtle bg-surface text-muted-text hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                date_range
              </span>
              Due this week
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-sm border border-border-subtle px-2.5 py-1.5 font-label text-label-sm text-muted-text hover:text-on-surface"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {loading && tasks.length === 0 ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-12 rounded bg-skeleton-base" />
            <div className="h-64 rounded bg-skeleton-base" />
          </div>
        ) : viewMode === "table" ? (
          /* Table View */
          <div className="overflow-hidden rounded-md border border-border-subtle bg-surface">
            {tasks.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="font-title text-title-md text-on-surface">
                  {hasActiveFilters ? "No assigned tasks match your filters" : "No tasks assigned to you yet"}
                </p>
                <p className="text-body-sm text-muted-text">
                  {hasActiveFilters
                    ? "Try clearing one or more filters to view all assigned tasks."
                    : "Tasks assigned to you on accessible projects will appear here."}
                </p>
              </div>
            ) : (
              <div className="w-full overflow-x-auto overscroll-x-contain">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-page-bg font-label text-label-sm text-muted-text uppercase tracking-wider">
                      <th className="py-3 px-4">Task</th>
                      <th className="py-3 px-4">Project</th>
                      <th className="py-3 px-4">Priority</th>
                      <th className="py-3 px-4">Due date</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Board</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {tasks.map((task) => (
                      <tr
                        key={task.id}
                        onClick={() => setSelectedTaskId(task.id)}
                        className="cursor-pointer hover:bg-page-bg transition-colors duration-state-change"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                              {task.task_key}
                            </span>
                            <span className="font-title text-body-md font-medium text-on-surface">
                              {task.title}
                            </span>
                            {task.attachments_count > 0 && (
                              <span
                                className="inline-flex items-center gap-0.5 text-[11px] text-muted-text"
                                title="Attachments"
                              >
                                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                  attach_file
                                </span>
                                {task.attachments_count}
                              </span>
                            )}
                            {task.subtasks_total > 0 && (
                              <span
                                className="inline-flex items-center gap-0.5 text-[11px] text-muted-text"
                                title="Subtasks"
                              >
                                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                  check_box
                                </span>
                                {task.subtasks_done}/{task.subtasks_total}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-body-sm text-body-text">
                          {task.project_name}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                              PRIORITY_BADGE[task.priority] || PRIORITY_BADGE.medium
                            }`}
                          >
                            {task.priority}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-body-sm text-muted-text whitespace-nowrap">
                          {formatDueDate(task.due_date)}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                              STATUS_BADGE[task.status] || STATUS_BADGE.todo
                            }`}
                          >
                            {STATUS_LABELS[task.status] || task.status}
                          </span>
                        </td>
                        <td
                          className="py-3.5 px-4 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Link
                            to={`/projects/${task.project_id}/board`}
                            className="inline-flex items-center gap-1 rounded-sm border border-border-subtle px-2.5 py-1 font-label text-label-sm text-muted-text hover:border-foss-green hover:text-on-surface"
                          >
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* Calendar View */
          <div className="space-y-4">
            <div className="rounded-md border border-border-subtle bg-surface overflow-hidden">
              <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
                <h2 className="font-headline text-headline-md text-on-surface">{monthLabel}</h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stepMonth(-1)}
                    aria-label="Previous month"
                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-border-subtle text-on-surface hover:bg-page-bg"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      chevron_left
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={jumpToday}
                    className="rounded border border-border-subtle px-3 py-1 font-label text-label-sm text-on-surface hover:bg-page-bg"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => stepMonth(1)}
                    aria-label="Next month"
                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-border-subtle text-on-surface hover:bg-page-bg"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      chevron_right
                    </span>
                  </button>
                </div>
              </div>

              <div className="w-full overflow-x-auto overscroll-x-contain">
                <div className="min-w-[680px]">
                  <div className="grid grid-cols-7 border-b border-border-subtle bg-page-bg">
                    {WEEKDAYS.map((day) => (
                      <div
                        key={day}
                        className="py-2 px-3 text-center font-label text-label-sm text-muted-text uppercase tracking-wider"
                      >
                        {day}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 divide-x divide-y divide-border-subtle">
                    {calendarCells.map((cell) => {
                      const dayTasks = tasksByDueDate.get(cell.iso) || [];
                      const isToday = cell.iso === todayIso;

                      return (
                        <div
                          key={cell.iso}
                          className={`min-h-[120px] p-2 space-y-1.5 ${
                            cell.inMonth ? "bg-surface" : "bg-page-bg/60"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className={`inline-flex h-6 w-6 items-center justify-center rounded-full font-label text-label-sm ${
                                isToday
                                  ? "bg-foss-green text-on-dark font-semibold"
                                  : cell.inMonth
                                    ? "text-on-surface"
                                    : "text-muted-text"
                              }`}
                            >
                              {cell.day}
                            </span>
                          </div>

                          <div className="space-y-1">
                            {dayTasks.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => setSelectedTaskId(t.id)}
                                className={`w-full truncate rounded-sm border px-1.5 py-1 text-left text-[11px] font-medium transition hover:border-foss-green ${
                                  STATUS_BADGE[t.status] || STATUS_BADGE.todo
                                }`}
                                title={`${t.task_key} · ${t.title}`}
                              >
                                <span className="font-mono">{t.task_key}</span> {t.title}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {unscheduledTasks.length > 0 && (
              <div className="rounded-md border border-border-subtle bg-surface p-4 space-y-2.5">
                <h3 className="font-title text-title-md text-on-surface">
                  No due date ({unscheduledTasks.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {unscheduledTasks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTaskId(t.id)}
                      className="inline-flex items-center gap-2 rounded border border-border-subtle bg-page-bg px-3 py-1.5 text-body-sm text-on-surface hover:border-foss-green"
                    >
                      <span className="font-mono text-mono-sm text-muted-text">{t.task_key}</span>
                      <span>{t.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <TaskDetailDrawer
        taskId={selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        onTaskUpdated={() => loadTasks()}
        onTaskDeleted={() => {
          setSelectedTaskId(null);
          loadTasks();
        }}
      />
    </AppShell>
  );
}
