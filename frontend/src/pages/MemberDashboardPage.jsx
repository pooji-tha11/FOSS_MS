import { useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import DashboardSkeleton from "../components/DashboardSkeleton.jsx";
import StatCard from "../components/StatCard.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";

const INITIAL_TASKS = [
  { id: 1, title: "Fix iCal timezone offset in semester endpoint", project: "Timetable API", due: "Dec 5", done: false },
  { id: 2, title: "Add Nginx rate-limit config for PyPI mirror", project: "LAN Mirror", due: "Dec 6", done: false },
  { id: 3, title: "Review speaker CFP validation PR #118", project: "FOSSMeet Portal", due: "Dec 7", done: true },
  { id: 4, title: "Update Debian ISO checksums for Install Fest", project: "LAN Mirror", due: "Dec 7", done: false },
  { id: 5, title: "Write OpenAPI schema docs for auth routes", project: "Timetable API", due: "Dec 9", done: false },
];

const MY_PROJECTS = [
  { key: "CT", name: "Timetable API", progress: 80 },
  { key: "LM", name: "LAN Mirror", progress: 62 },
  { key: "FM", name: "FOSSMeet Portal", progress: 45 },
];

const OPEN_TICKETS = [
  { id: "#TKT-142", title: "SSL cert renewal for git.fossclub", status: "In Progress", variant: "blue" },
  { id: "#TKT-139", title: "SSH key access for new lab VM", status: "Pending", variant: "amber" },
  { id: "#TKT-131", title: "Broken webhook on Matrix bridge", status: "Overdue", variant: "red" },
];

const ANNOUNCEMENTS = [
  {
    author: "Rohan Mehta · Admin",
    time: "2h ago",
    body: "Install Fest volunteer shift signups close tonight at 9 PM.",
  },
  {
    author: "Priya Nair · Admin",
    time: "Yesterday",
    body: "Sprint 14 demo slots are open on the Sprints page.",
  },
];

export default function MemberDashboardPage() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState(INITIAL_TASKS);
  const [loadingDash, setLoadingDash] = useState(true);
  const firstName = user?.full_name?.split(" ")[0] || "Member";

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/status", { credentials: "include" })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setLoadingDash(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function toggleTask(id) {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  }

  if (loadingDash) {
    return (
      <AppShell breadcrumb="Dashboard">
        <DashboardSkeleton />
      </AppShell>
    );
  }

  return (
    <AppShell breadcrumb="Dashboard">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Good morning, {firstName}
          </h1>
          <p className="font-body text-body-md text-muted-text">Friday, December 4, 2026</p>
        </div>
      </div>

      {/* Four Stat Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch" aria-label="Workspace summary">
        <StatCard label="Tasks Due This Week" value="5" icon="task_alt" />
        <StatCard label="Active Projects" value="3" icon="folder_open" />
        <StatCard label="Open Tickets" value="4" icon="confirmation_number" />
        <StatCard label="Current Sprint Day" value="Day 4 of 10" icon="sprint" />
      </section>

      {/* Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 flex flex-col gap-6">
          {/* My Tasks Due Soon */}
          <section className="bg-surface border border-border-subtle rounded p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <h2 className="font-headline text-headline-md text-on-surface">My Tasks Due Soon</h2>
              <span className="font-label text-label-sm text-muted-text">Sample data</span>
            </div>
            <ul className="divide-y divide-border-subtle">
              {tasks.map((task) => (
                <li key={task.id} className="py-3 flex items-center justify-between gap-4">
                  <label className="flex items-center gap-3 min-w-0 cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      checked={task.done}
                      onChange={() => toggleTask(task.id)}
                      className="rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                    />
                    <span
                      className={`font-body text-body-md truncate ${
                        task.done ? "line-through text-muted-text" : "text-on-surface"
                      }`}
                    >
                      {task.title}
                    </span>
                  </label>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-mono-sm px-2 py-0.5 rounded bg-page-bg text-muted-text">
                      {task.project}
                    </span>
                    <span className="font-body text-body-sm text-muted-text tabular-nums">
                      {task.due}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {/* Current Sprint */}
          <section className="bg-surface border border-border-subtle rounded p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <div>
                <h2 className="font-headline text-headline-md text-on-surface">Current Sprint</h2>
                <p className="font-body text-body-sm text-muted-text">
                  Sprint 14 · Winter Release (Dec 1 – Dec 12)
                </p>
              </div>
              <span className="font-mono text-mono-sm text-near-black bg-foss-green-tint px-2.5 py-1 rounded-full">
                18 / 24 tasks · 75%
              </span>
            </div>
            <div className="w-full h-2 bg-page-bg rounded-full overflow-hidden">
              <div className="h-full w-3/4 bg-foss-green rounded-full" />
            </div>
            <div className="flex items-center justify-between text-body-sm text-muted-text pt-1">
              <span>Burn-down (remaining story points)</span>
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-0.5 bg-muted-text inline-block" /> Ideal
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-0.5 bg-foss-green inline-block" /> Actual
                </span>
              </div>
            </div>
            <svg viewBox="0 0 400 90" className="w-full h-24" aria-hidden="true">
              <line x1="10" y1="10" x2="390" y2="80" stroke="#8E9490" strokeDasharray="4 4" strokeWidth="1.5" />
              <polyline
                fill="none"
                stroke="#1DB954"
                strokeWidth="2.5"
                points="10,10 85,20 160,26 235,44 310,55"
              />
            </svg>
          </section>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          {/* My Projects */}
          <section className="bg-surface border border-border-subtle rounded p-5 flex flex-col gap-4">
            <h2 className="font-headline text-headline-md text-on-surface pb-3 border-b border-border-subtle">
              My Projects
            </h2>
            <div className="flex flex-col gap-3.5">
              {MY_PROJECTS.map((proj) => (
                <div key={proj.key} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-body-sm">
                    <span className="font-medium text-on-surface">{proj.name}</span>
                    <span className="font-mono text-mono-sm text-muted-text">{proj.progress}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-page-bg rounded-full overflow-hidden">
                    <div
                      className="h-full bg-foss-green rounded-full"
                      style={{ width: `${proj.progress}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Open Tickets */}
          <section className="bg-surface border border-border-subtle rounded p-5 flex flex-col gap-4">
            <h2 className="font-headline text-headline-md text-on-surface pb-3 border-b border-border-subtle">
              Open Tickets
            </h2>
            <ul className="divide-y divide-border-subtle">
              {OPEN_TICKETS.map((t) => (
                <li key={t.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-body text-body-sm font-medium text-on-surface truncate">
                      {t.title}
                    </p>
                    <p className="font-mono text-[11px] text-muted-text">{t.id}</p>
                  </div>
                  <StatusBadge label={t.status} variant={t.variant} />
                </li>
              ))}
            </ul>
          </section>

          {/* Announcements */}
          <section className="bg-surface border border-border-subtle rounded p-5 flex flex-col gap-4">
            <h2 className="font-headline text-headline-md text-on-surface pb-3 border-b border-border-subtle">
              Announcements
            </h2>
            <div className="flex flex-col gap-3">
              {ANNOUNCEMENTS.map((a, idx) => (
                <div key={idx} className="p-3 rounded bg-page-bg border border-border-subtle flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[12px] text-muted-text">
                    <span className="font-medium text-on-surface">{a.author}</span>
                    <span>{a.time}</span>
                  </div>
                  <p className="font-body text-body-sm text-body-text">{a.body}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
