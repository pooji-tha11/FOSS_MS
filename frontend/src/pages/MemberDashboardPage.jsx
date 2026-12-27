import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import DashboardSkeleton from "../components/DashboardSkeleton.jsx";
import StatCard from "../components/StatCard.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";

function ticketStatusVariant(statusValue) {
  switch (statusValue) {
    case "in_progress":
      return "blue";
    case "pending":
      return "amber";
    case "resolved":
    case "approved":
      return "green";
    case "rejected":
      return "red";
    default:
      return "neutral";
  }
}

function formatDueDate(isoDate) {
  if (!isoDate) return "No due date";
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

function buildBurndownPoints(series, key, maxVal) {
  if (!Array.isArray(series) || series.length === 0) return "";
  const safeMax = Math.max(1, maxVal || 1);
  const count = series.length;
  const pts = [];
  for (let i = 0; i < count; i += 1) {
    const val = series[i][key];
    if (val == null) continue;
    const x = count === 1 ? 200 : 12 + (376 * i) / (count - 1);
    const y = 80 - (68 * Math.min(safeMax, Math.max(0, val))) / safeMax;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(" ");
}

export default function MemberDashboardPage() {
  const { user } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [loadingDash, setLoadingDash] = useState(true);
  const [error, setError] = useState("");
  const [togglingId, setTogglingId] = useState(null);

  const firstName = user?.full_name?.split(" ")[0] || "Member";
  const todayLabel = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const loadDashboard = useCallback(async () => {
    setError("");
    try {
      const data = await apiFetch("/api/v1/dashboard/member");
      setDashboard(data);
    } catch (err) {
      setError(err.message || "Could not load dashboard.");
    } finally {
      setLoadingDash(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const refresh = () => loadDashboard();
    window.addEventListener("foss:task-created", refresh);
    return () => window.removeEventListener("foss:task-created", refresh);
  }, [loadDashboard]);

  async function toggleTask(task) {
    if (!task.can_toggle || togglingId === task.id) return;
    setTogglingId(task.id);
    setError("");
    const nextStatus = task.status === "done" ? "todo" : "done";
    try {
      await apiFetch(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadDashboard();
    } catch (err) {
      setError(err.message || "Could not update task status.");
    } finally {
      setTogglingId(null);
    }
  }

  if (loadingDash) {
    return (
      <AppShell breadcrumb="Dashboard">
        <DashboardSkeleton />
      </AppShell>
    );
  }

  const kpis = dashboard?.kpis || {
    tasks_due_this_week: 0,
    active_projects: 0,
    open_tickets: 0,
    current_sprint_day: "No active sprint",
  };
  const tasks = dashboard?.tasks_due_soon || [];
  const projects = dashboard?.my_projects || [];
  const openTickets = dashboard?.open_tickets || [];
  const currentSprint = dashboard?.current_sprint || null;
  const announcements = dashboard?.announcements || [];

  const series = currentSprint?.burndown?.series || [];
  const maxScope = currentSprint?.burndown?.total_scope || 1;
  const idealPolyline = buildBurndownPoints(series, "ideal", maxScope);
  const actualPolyline = buildBurndownPoints(series, "remaining", maxScope);

  return (
    <AppShell breadcrumb="Dashboard">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div className="flex flex-col gap-1">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Good day, {firstName}
            </h1>
            <p className="font-body text-body-md text-muted-text">{todayLabel}</p>
          </div>
          {user?.role === "club_admin" && (
            <Link
              to="/admin"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-border-subtle bg-surface text-label-sm font-label text-on-surface hover:bg-page-bg self-start sm:self-auto"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                monitoring
              </span>
              Open Admin Dashboard
            </Link>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-sm bg-status-red-tint border border-status-red/30 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {/* Four Real-Data Stat Cards */}
        <section
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch"
          aria-label="Workspace summary"
        >
          <StatCard label="Tasks Due This Week" value={String(kpis.tasks_due_this_week)} icon="task_alt" />
          <StatCard label="Active Projects" value={String(kpis.active_projects)} icon="folder_open" />
          <StatCard label="Open Tickets" value={String(kpis.open_tickets)} icon="confirmation_number" />
          <StatCard label="Current Sprint Day" value={kpis.current_sprint_day} icon="sprint" />
        </section>

        {/* Two-Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 min-w-0 flex flex-col gap-6">
            {/* My Tasks Due Soon */}
            <section className="bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-border-subtle">
                <h2 className="font-headline text-headline-md text-on-surface">My Tasks Due Soon</h2>
                <Link
                  to="/my-tasks"
                  className="font-label text-label-sm text-foss-green-hover hover:underline shrink-0"
                >
                  View all →
                </Link>
              </div>
              {tasks.length === 0 ? (
                <div className="py-6 text-center text-body-sm text-muted-text">
                  No open tasks assigned to you right now.
                </div>
              ) : (
                <ul className="divide-y divide-border-subtle">
                  {tasks.map((task) => (
                    <li key={task.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={task.status === "done"}
                          disabled={!task.can_toggle || togglingId === task.id}
                          onChange={() => toggleTask(task)}
                          aria-label={`Mark ${task.task_key} complete`}
                          className="rounded-sm border-border-subtle text-foss-green focus:ring-foss-green disabled:opacity-50 shrink-0"
                        />
                        <Link
                          to={`/projects/${task.project_id}/board?task=${task.id}`}
                          className="font-body text-body-md text-on-surface hover:text-foss-green-hover truncate min-w-0"
                        >
                          <span className="font-mono text-[12px] text-muted-text mr-2">
                            {task.task_key}
                          </span>
                          {task.title}
                        </Link>
                      </div>
                      <div className="flex items-center gap-3 pl-7 sm:pl-0 shrink-0">
                        <span className="font-mono text-mono-sm px-2 py-0.5 rounded bg-page-bg text-muted-text">
                          {task.project_key}
                        </span>
                        <span
                          className={`font-body text-body-sm tabular-nums ${
                            task.is_overdue ? "text-status-red font-medium" : "text-muted-text"
                          }`}
                        >
                          {formatDueDate(task.due_date)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Current Sprint */}
            <section className="bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col gap-4">
              {currentSprint ? (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-border-subtle gap-2 sm:gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/sprints/${currentSprint.id}`}
                        className="font-headline text-headline-md text-on-surface hover:text-foss-green-hover break-words"
                      >
                        Current Sprint · {currentSprint.name}
                      </Link>
                      <p className="font-body text-body-sm text-muted-text">
                        {currentSprint.project_name} ({currentSprint.start_date} – {currentSprint.end_date})
                      </p>
                    </div>
                    <span className="font-mono text-mono-sm text-near-black bg-foss-green-tint px-2.5 py-1 rounded-full shrink-0 self-start sm:self-auto">
                      {currentSprint.tasks_done} / {currentSprint.tasks_total} tasks · {currentSprint.completion_pct}%
                    </span>
                  </div>
                  <div className="w-full h-2 bg-page-bg rounded-full overflow-hidden">
                    <div
                      className="h-full bg-foss-green rounded-full transition-all"
                      style={{ width: `${currentSprint.completion_pct}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm text-muted-text pt-1">
                    <span>
                      Burn-down (remaining {currentSprint.burndown?.unit || "tasks"})
                    </span>
                    <div className="flex items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-0.5 bg-muted-text inline-block" /> Ideal
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-0.5 bg-foss-green inline-block" /> Actual
                      </span>
                    </div>
                  </div>
                  {series.length > 0 ? (
                    <svg viewBox="0 0 400 90" className="w-full h-24" aria-label="Sprint burn-down chart">
                      {idealPolyline && (
                        <polyline
                          fill="none"
                          stroke="#8E9490"
                          strokeDasharray="4 4"
                          strokeWidth="1.5"
                          points={idealPolyline}
                        />
                      )}
                      {actualPolyline && (
                        <polyline
                          fill="none"
                          stroke="#1DB954"
                          strokeWidth="2.5"
                          points={actualPolyline}
                        />
                      )}
                    </svg>
                  ) : (
                    <p className="font-body text-body-sm text-muted-text py-4 text-center">
                      No sprint scope points scheduled yet.
                    </p>
                  )}
                </>
              ) : (
                <div className="py-6 text-center space-y-2">
                  <h2 className="font-headline text-headline-md text-on-surface">Current Sprint</h2>
                  <p className="font-body text-body-sm text-muted-text">
                    No active sprint in your accessible projects right now.
                  </p>
                  <Link
                    to="/sprints"
                    className="inline-block font-label text-label-sm text-foss-green-hover hover:underline"
                  >
                    Browse Sprints →
                  </Link>
                </div>
              )}
            </section>
          </div>

          {/* Right Column */}
          <div className="lg:col-span-4 min-w-0 flex flex-col gap-6">
            {/* My Projects */}
            <section className="bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
                <h2 className="font-headline text-headline-md text-on-surface">My Projects</h2>
                <Link
                  to="/projects"
                  className="font-label text-label-sm text-foss-green-hover hover:underline"
                >
                  All →
                </Link>
              </div>
              {projects.length === 0 ? (
                <p className="font-body text-body-sm text-muted-text py-4 text-center">
                  No active accessible projects yet.
                </p>
              ) : (
                <div className="flex flex-col gap-3.5">
                  {projects.map((proj) => (
                    <Link
                      key={proj.id}
                      to={`/projects/${proj.id}`}
                      className="flex flex-col gap-1.5 group"
                    >
                      <div className="flex items-center justify-between text-body-sm">
                        <span className="font-medium text-on-surface group-hover:text-foss-green-hover truncate">
                          {proj.key} · {proj.name}
                        </span>
                        <span className="font-mono text-mono-sm text-muted-text shrink-0">
                          {proj.progress_pct}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-page-bg rounded-full overflow-hidden">
                        <div
                          className="h-full bg-foss-green rounded-full"
                          style={{ width: `${proj.progress_pct}%` }}
                        />
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* Open Tickets */}
            <section className="bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
                <h2 className="font-headline text-headline-md text-on-surface">Open Tickets</h2>
                <Link
                  to="/tickets"
                  className="font-label text-label-sm text-foss-green-hover hover:underline"
                >
                  All →
                </Link>
              </div>
              {openTickets.length === 0 ? (
                <p className="font-body text-body-sm text-muted-text py-4 text-center">
                  No open visible tickets.
                </p>
              ) : (
                <ul className="divide-y divide-border-subtle">
                  {openTickets.map((t) => (
                    <li key={t.id} className="py-2.5 flex items-start justify-between gap-3">
                      <Link to={`/tickets/${t.id}`} className="min-w-0 group flex-1">
                        <p className="font-body text-body-sm font-medium text-on-surface group-hover:text-foss-green-hover truncate">
                          {t.subject}
                        </p>
                        <p className="font-mono text-[11px] text-muted-text">{t.ticket_key}</p>
                      </Link>
                      <StatusBadge
                        label={t.is_overdue ? "Overdue" : t.status.replace("_", " ")}
                        variant={t.is_overdue ? "red" : ticketStatusVariant(t.status)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Announcements */}
            <section className="bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col gap-4">
              <h2 className="font-headline text-headline-md text-on-surface pb-3 border-b border-border-subtle">
                Announcements
              </h2>
              {announcements.length === 0 ? (
                <p className="font-body text-body-sm text-muted-text py-4 text-center">
                  No announcements yet.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {announcements.map((a) => (
                    <div
                      key={a.id}
                      className="p-3 rounded bg-page-bg border border-border-subtle flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px] text-muted-text">
                        <span className="font-medium text-on-surface truncate">
                          {a.author_name} · {a.author_role}
                        </span>
                        {a.is_pinned && (
                          <span className="px-1.5 py-0.5 rounded bg-foss-green-tint text-foss-green-hover font-label text-[10px]">
                            Pinned
                          </span>
                        )}
                      </div>
                      {a.title && (
                        <p className="font-label text-label-sm text-on-surface">{a.title}</p>
                      )}
                      <p className="font-body text-body-sm text-body-text whitespace-pre-line">
                        {a.body}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
