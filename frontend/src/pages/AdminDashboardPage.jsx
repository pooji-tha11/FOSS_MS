import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import DashboardSkeleton from "../components/DashboardSkeleton.jsx";
import StatCard from "../components/StatCard.jsx";
import { apiFetch } from "../utils/api.js";

function healthBadge(health) {
  switch (health) {
    case "at_risk":
      return {
        label: "At risk",
        cls: "bg-status-amber-tint text-status-amber border-status-amber/30",
      };
    case "blocked":
      return {
        label: "Blocked",
        cls: "bg-status-red-tint text-status-red border-status-red/30",
      };
    default:
      return {
        label: "On track",
        cls: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
      };
  }
}

export default function AdminDashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Announcement composer
  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annAudience, setAnnAudience] = useState("all");
  const [annPinned, setAnnPinned] = useState(true);
  const [submittingAnn, setSubmittingAnn] = useState(false);
  const [busyAnnId, setBusyAnnId] = useState(null);

  const loadAdminDashboard = useCallback(async () => {
    setError("");
    try {
      const res = await apiFetch("/api/v1/dashboard/admin");
      setData(res);
    } catch (err) {
      setError(err.message || "Could not load Admin Dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAdminDashboard();
  }, [loadAdminDashboard]);

  async function handleCreateAnnouncement(e) {
    e.preventDefault();
    if (!annBody.trim()) return;
    setSubmittingAnn(true);
    setError("");
    try {
      await apiFetch("/api/v1/announcements", {
        method: "POST",
        body: JSON.stringify({
          title: annTitle.trim(),
          body: annBody.trim(),
          audience: annAudience,
          is_pinned: annPinned,
        }),
      });
      setAnnTitle("");
      setAnnBody("");
      setAnnAudience("all");
      setAnnPinned(true);
      await loadAdminDashboard();
    } catch (err) {
      setError(err.message || "Could not publish announcement.");
    } finally {
      setSubmittingAnn(false);
    }
  }

  async function handleTogglePin(ann) {
    setBusyAnnId(ann.id);
    setError("");
    try {
      await apiFetch(`/api/v1/announcements/${ann.id}/pin`, {
        method: "PATCH",
        body: JSON.stringify({ is_pinned: !ann.is_pinned }),
      });
      await loadAdminDashboard();
    } catch (err) {
      setError(err.message || "Could not update pin state.");
    } finally {
      setBusyAnnId(null);
    }
  }

  async function handleDeleteAnnouncement(annId) {
    setBusyAnnId(annId);
    setError("");
    try {
      await apiFetch(`/api/v1/announcements/${annId}`, { method: "DELETE" });
      await loadAdminDashboard();
    } catch (err) {
      setError(err.message || "Could not delete announcement.");
    } finally {
      setBusyAnnId(null);
    }
  }

  if (loading) {
    return (
      <AppShell breadcrumb="Admin Dashboard">
        <DashboardSkeleton />
      </AppShell>
    );
  }

  const kpis = data?.kpis || {
    total_members: 0,
    invited_members: 0,
    active_projects: 0,
    archived_projects: 0,
    open_tickets: 0,
    urgent_open_tickets: 0,
    tasks_completed_this_month: 0,
    pending_invitations: 0,
  };
  const velocity = data?.weekly_velocity || { avg_per_week: 0, weeks: [] };
  const maxWeekVal = Math.max(1, ...(velocity.weeks || []).map((w) => w.completed_count || 0));
  const projects = data?.projects_at_a_glance || [];
  const attention = data?.needs_attention || [];
  const recentActivity = data?.recent_activity || [];
  const announcements = data?.announcements || [];

  return (
    <AppShell breadcrumb="Admin Dashboard">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="font-headline text-headline-lg text-on-surface">Club Overview</h1>
            <p className="font-body text-body-md text-muted-text mt-1">
              Real-time club health, project progress, announcements, and admin action items.
            </p>
          </div>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-border-subtle bg-surface text-label-sm font-label text-on-surface hover:bg-page-bg self-start"
          >
            Member View
          </Link>
        </div>

        {error && (
          <div className="p-3 rounded-sm bg-status-red-tint border border-status-red/30 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {/* Admin KPI Row */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          <StatCard
            label="Total Members"
            value={String(kpis.total_members)}
            subtext={`${kpis.invited_members} invited`}
            icon="group"
          />
          <StatCard
            label="Active Projects"
            value={String(kpis.active_projects)}
            subtext={`${kpis.archived_projects} archived`}
            icon="workspaces"
          />
          <StatCard
            label="Open Tickets"
            value={String(kpis.open_tickets)}
            subtext={`${kpis.urgent_open_tickets} urgent`}
            icon="inbox"
          />
          <StatCard
            label="Done This Month"
            value={String(kpis.tasks_completed_this_month)}
            icon="task_alt"
          />
          <StatCard
            label="Pending Invitations"
            value={String(kpis.pending_invitations)}
            icon="mail"
          />
        </section>

        {/* Chart + Attention */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 min-w-0 bg-surface border border-border-subtle rounded-md p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-border-subtle">
              <div className="min-w-0">
                <h2 className="font-headline text-headline-md text-on-surface">
                  Tasks completed per week
                </h2>
                <p className="font-body text-body-sm text-muted-text">
                  Last 6 weeks across all active club projects
                </p>
              </div>
              <span className="font-mono text-mono-sm px-2.5 py-1 rounded-full bg-foss-green-tint text-foss-green-hover shrink-0">
                Avg {velocity.avg_per_week} / wk
              </span>
            </div>

            <div className="grid grid-cols-6 gap-2 sm:gap-3 pt-4 items-end h-44">
              {(velocity.weeks || []).map((w) => {
                const heightPct = Math.round((w.completed_count / maxWeekVal) * 100);
                return (
                  <div key={w.label} className="flex flex-col items-center justify-end h-full gap-1.5 min-w-0">
                    <span className="font-mono text-[11px] text-on-surface">
                      {w.completed_count}
                    </span>
                    <div className="w-full sm:max-w-12 flex-1 bg-page-bg rounded-sm flex items-end overflow-hidden border border-border-subtle">
                      <div
                        className="w-full bg-foss-green transition-all"
                        style={{ height: `${Math.max(4, heightPct)}%` }}
                      />
                    </div>
                    <span className="font-mono text-[11px] text-muted-text">{w.label}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="lg:col-span-5 min-w-0 bg-surface border border-border-subtle rounded-md p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <h2 className="font-headline text-headline-md text-on-surface">
                Needs your attention
              </h2>
              <span className="font-mono text-[11px] text-muted-text">
                {attention.length} item{attention.length === 1 ? "" : "s"}
              </span>
            </div>
            {attention.length === 0 ? (
              <p className="font-body text-body-sm text-muted-text py-8 text-center">
                All caught up — no urgent admin blockers.
              </p>
            ) : (
              <div className="space-y-2.5">
                {attention.map((item) => (
                  <Link
                    key={item.key}
                    to={item.target_url}
                    className="p-3 rounded-sm border border-border-subtle hover:bg-page-bg flex items-center justify-between gap-3 transition-colors duration-state-change"
                  >
                    <div className="min-w-0">
                      <p className="font-label text-label-sm text-on-surface">{item.title}</p>
                      <p className="font-body text-[12px] text-muted-text">{item.detail}</p>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-muted-text shrink-0" aria-hidden="true">
                      chevron_right
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Projects at a glance + Recent Audit Activity */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 min-w-0 bg-surface border border-border-subtle rounded-md overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-2">
              <h2 className="font-headline text-headline-md text-on-surface">
                Projects at a glance
              </h2>
              <Link
                to="/admin/projects"
                className="font-label text-label-sm text-foss-green-hover hover:underline shrink-0"
              >
                View all
              </Link>
            </div>
            {projects.length === 0 ? (
              <div className="p-8 text-center text-body-sm text-muted-text">
                No active projects found.
              </div>
            ) : (
              <>
                <div className="md:hidden divide-y divide-border-subtle">
                  {projects.map((p) => {
                    const hb = healthBadge(p.health);
                    return (
                      <div key={p.id} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              to={`/projects/${p.id}`}
                              className="font-label text-label-lg text-on-surface hover:text-foss-green-hover block truncate"
                            >
                              {p.name}
                            </Link>
                            <p className="font-body text-[12px] text-muted-text">
                              Lead: {p.lead_name}
                            </p>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full font-label text-[11px] border shrink-0 ${hb.cls}`}
                          >
                            {hb.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-page-bg rounded-full overflow-hidden">
                            <div
                              className="h-full bg-foss-green rounded-full"
                              style={{ width: `${p.progress_pct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[12px] text-muted-text">
                            {p.progress_pct}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block w-full overflow-x-auto overscroll-x-contain">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border-subtle bg-page-bg text-[12px] font-label text-muted-text">
                        <th className="py-2.5 px-4 font-medium">Project</th>
                        <th className="py-2.5 px-4 font-medium">Lead</th>
                        <th className="py-2.5 px-4 font-medium">Progress</th>
                        <th className="py-2.5 px-4 font-medium text-right">Health</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle text-body-sm">
                      {projects.map((p) => {
                        const hb = healthBadge(p.health);
                        return (
                          <tr key={p.id} className="hover:bg-page-bg">
                            <td className="py-3 px-4">
                              <Link
                                to={`/projects/${p.id}`}
                                className="font-label text-on-surface hover:text-foss-green-hover"
                              >
                                {p.name}
                              </Link>
                            </td>
                            <td className="py-3 px-4 text-body-text">{p.lead_name}</td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2">
                                <div className="w-20 h-1.5 bg-page-bg rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-foss-green rounded-full"
                                    style={{ width: `${p.progress_pct}%` }}
                                  />
                                </div>
                                <span className="font-mono text-[12px] text-muted-text">
                                  {p.progress_pct}%
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full font-label text-[11px] border ${hb.cls}`}
                              >
                                {hb.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          <section className="lg:col-span-5 min-w-0 bg-surface border border-border-subtle rounded-md overflow-hidden">
            <div className="px-5 py-4 border-b border-border-subtle flex items-center justify-between">
              <h2 className="font-headline text-headline-md text-on-surface">
                Recent activity
              </h2>
              <Link
                to="/admin/audit-log"
                className="font-label text-label-sm text-foss-green-hover hover:underline"
              >
                Audit log
              </Link>
            </div>
            {recentActivity.length === 0 ? (
              <div className="p-8 text-center text-body-sm text-muted-text">
                No audit events logged yet.
              </div>
            ) : (
              <div className="divide-y divide-border-subtle">
                {recentActivity.map((ev) => (
                  <div key={ev.id} className="px-5 py-3 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label text-label-sm text-on-surface truncate">
                        {ev.summary}
                      </span>
                    </div>
                    <p className="font-body text-[12px] text-muted-text">
                      {ev.action_name} · {ev.actor_label}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Announcements Management (Club Admin Only) */}
        <section className="bg-surface border border-border-subtle rounded-md p-4 sm:p-5 space-y-5">
          <div className="pb-3 border-b border-border-subtle">
            <h2 className="font-headline text-headline-md text-on-surface">
              Club Announcements
            </h2>
            <p className="font-body text-body-sm text-muted-text mt-0.5">
              Post and pin club announcements shown on member and admin dashboards.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form onSubmit={handleCreateAnnouncement} className="lg:col-span-5 min-w-0 space-y-3">
              <div>
                <label className="block font-label text-label-sm text-on-surface mb-1">
                  Title (optional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="e.g., Install Fest schedule update"
                  className="w-full h-9 px-3 rounded-sm border border-border-subtle bg-page-bg text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
                />
              </div>
              <div>
                <label className="block font-label text-label-sm text-on-surface mb-1">
                  Announcement message
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  required
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder="Write a clear announcement for the club..."
                  className="w-full px-3 py-2 rounded-sm border border-border-subtle bg-page-bg text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  aria-label="Audience"
                  value={annAudience}
                  onChange={(e) => setAnnAudience(e.target.value)}
                  className="h-9 px-2.5 rounded-sm border border-border-subtle bg-surface text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
                >
                  <option value="all">Audience: Everyone</option>
                  <option value="admins">Audience: Club Admins only</option>
                </select>
                <label className="inline-flex items-center gap-2 text-body-sm text-body-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annPinned}
                    onChange={(e) => setAnnPinned(e.target.checked)}
                    className="rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                  />
                  Pin to dashboard
                </label>
              </div>
              <button
                type="submit"
                disabled={submittingAnn}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-foss-green hover:bg-foss-green-hover text-on-dark font-label text-label-sm disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  campaign
                </span>
                {submittingAnn ? "Posting..." : "Publish announcement"}
              </button>
            </form>

            <div className="lg:col-span-7 min-w-0 space-y-3">
              {announcements.length === 0 ? (
                <div className="p-8 border border-border-subtle rounded-sm text-center text-body-sm text-muted-text">
                  No announcements posted yet.
                </div>
              ) : (
                announcements.map((a) => (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-sm border border-border-subtle bg-page-bg flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {a.is_pinned && (
                          <span className="px-2 py-0.5 rounded-full bg-foss-green-tint text-foss-green-hover font-label text-[11px]">
                            Pinned
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full bg-surface border border-border-subtle font-label text-[11px] text-muted-text">
                          {a.audience === "admins" ? "Admins only" : "Everyone"}
                        </span>
                        <span className="font-body text-[12px] text-muted-text">
                          by {a.author_name}
                        </span>
                      </div>
                      {a.title && (
                        <p className="font-label text-label-sm text-on-surface">{a.title}</p>
                      )}
                      <p className="font-body text-body-sm text-body-text whitespace-pre-line">
                        {a.body}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyAnnId === a.id}
                        onClick={() => handleTogglePin(a)}
                        className="px-2.5 py-1 rounded-sm border border-border-subtle bg-surface text-[12px] font-label text-on-surface hover:bg-page-bg"
                      >
                        {a.is_pinned ? "Unpin" : "Pin"}
                      </button>
                      <button
                        type="button"
                        disabled={busyAnnId === a.id}
                        onClick={() => handleDeleteAnnouncement(a.id)}
                        aria-label="Delete announcement"
                        className="p-1.5 rounded-sm border border-border-subtle bg-surface text-status-red hover:bg-status-red-tint"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          delete
                        </span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
