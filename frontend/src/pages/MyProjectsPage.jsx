import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { apiFetch } from "../utils/api.js";

const STATUS_BADGE = {
  active: { label: "Active", variant: "green" },
  on_hold: { label: "On hold", variant: "amber" },
  completed: { label: "Completed", variant: "blue" },
  archived: { label: "Archived", variant: "neutral" },
};

export default function MyProjectsPage() {
  const [scope, setScope] = useState("mine");
  const [projects, setProjects] = useState([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewMode, setViewMode] = useState("grid");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [joiningId, setJoiningId] = useState(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("scope", scope);
      if (search.trim()) params.set("q", search.trim());
      if (statusFilter !== "all") params.set("status", statusFilter);
      const data = await apiFetch(`/api/v1/projects?${params.toString()}`);
      setProjects(data.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [scope, search, statusFilter]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  async function handleJoin(projectId) {
    setJoiningId(projectId);
    setError("");
    try {
      await apiFetch(`/api/v1/projects/${projectId}/join`, { method: "POST" });
      setScope("mine");
    } catch (err) {
      setError(err.message);
    } finally {
      setJoiningId(null);
    }
  }

  const isEmptyMine = !loading && scope === "mine" && projects.length === 0 && !search.trim() && statusFilter === "all";

  return (
    <AppShell breadcrumb="Projects">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <h1 className="font-headline text-headline-lg text-on-surface">Projects</h1>
          <div className="inline-flex rounded-sm border border-border-subtle bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setScope("mine")}
              className={`px-3 py-1 rounded-sm font-label text-label-sm ${
                scope === "mine" ? "bg-near-black text-on-dark" : "text-muted-text hover:text-on-surface"
              }`}
            >
              My Projects
            </button>
            <button
              type="button"
              onClick={() => setScope("open")}
              className={`px-3 py-1 rounded-sm font-label text-label-sm ${
                scope === "open" ? "bg-near-black text-on-dark" : "text-muted-text hover:text-on-surface"
              }`}
            >
              Open Club Projects
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-60">
            <span
              className="material-symbols-outlined text-[18px] text-muted-text absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search projects"
              placeholder="Search projects..."
              className="w-full pl-9 pr-3 py-1.5 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="on_hold">On hold</option>
            <option value="completed">Completed</option>
          </select>

          <div className="inline-flex items-center rounded-sm bg-surface border border-border-subtle p-0.5" role="group">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
              className={`inline-flex items-center justify-center w-8 h-8 rounded-sm ${
                viewMode === "grid" ? "bg-near-black text-on-dark" : "text-muted-text hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                grid_view
              </span>
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center justify-center w-8 h-8 rounded-sm ${
                viewMode === "list" ? "bg-near-black text-on-dark" : "text-muted-text hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                view_list
              </span>
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-sm bg-status-red-tint border border-status-red text-body-md text-status-red">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-surface border border-border-subtle rounded p-8 text-center text-muted-text">
          Loading projects...
        </div>
      ) : isEmptyMine ? (
        /* Empty State imported from Stitch */
        <section className="bg-surface border border-border-subtle rounded p-12 flex flex-col items-center text-center gap-4">
          <div className="w-12 h-12 rounded-sm bg-foss-green-tint border border-foss-green flex items-center justify-center">
            <span className="material-symbols-outlined text-[24px] text-near-black" aria-hidden="true">
              folder_open
            </span>
          </div>
          <div className="flex flex-col gap-1 max-w-md">
            <h2 className="font-headline text-headline-md text-on-surface">
              You are not on any project yet
            </h2>
            <p className="font-body text-body-md text-muted-text">
              Explore open club repositories and join a team to get started.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setScope("open")}
            className="px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover"
          >
            Browse open projects
          </button>
        </section>
      ) : projects.length === 0 ? (
        <div className="bg-surface border border-border-subtle rounded p-8 text-center text-muted-text">
          No projects match your current filter.
        </div>
      ) : viewMode === "grid" ? (
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
          {projects.map((p) => {
            const badge = STATUS_BADGE[p.status] || { label: p.status, variant: "neutral" };
            const isMember = Boolean(p.current_user_project_role);
            return (
              <article
                key={p.id}
                className="h-full bg-surface border border-border-subtle rounded p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <Link to={`/projects/${p.id}`} className="font-title text-title-md text-on-surface hover:text-foss-green-hover">
                      {p.name}
                    </Link>
                    <StatusBadge label={badge.label} variant={badge.variant} />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-mono-sm px-2 py-0.5 rounded-sm bg-page-bg text-muted-text">
                      {p.key}
                    </span>
                    {p.visibility === "invite_only" && (
                      <span className="font-label text-[11px] px-2 py-0.5 rounded-full bg-status-amber-tint text-near-black">
                        Invite only
                      </span>
                    )}
                  </div>
                  <p className="font-body text-body-sm text-muted-text line-clamp-2">
                    {p.description || "No description provided."}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-border-subtle">
                  <span className="font-body text-body-sm text-muted-text">
                    Lead: <strong className="text-on-surface font-medium">{p.lead_name}</strong> · {p.members_count} members
                  </span>
                  {scope === "open" && !isMember ? (
                    <button
                      type="button"
                      disabled={joiningId === p.id}
                      onClick={() => handleJoin(p.id)}
                      className="px-3 py-1 rounded-sm bg-foss-green text-on-dark font-label text-label-sm hover:bg-foss-green-hover disabled:opacity-60"
                    >
                      {joiningId === p.id ? "Joining..." : "Join"}
                    </button>
                  ) : (
                    <Link
                      to={`/projects/${p.id}`}
                      className="font-label text-label-sm text-foss-green-hover hover:underline"
                    >
                      Open →
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        <div className="bg-surface border border-border-subtle rounded divide-y divide-border-subtle">
          {projects.map((p) => {
            const badge = STATUS_BADGE[p.status] || { label: p.status, variant: "neutral" };
            const isMember = Boolean(p.current_user_project_role);
            return (
              <div key={p.id} className="p-4 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-mono-sm px-2 py-0.5 rounded-sm bg-page-bg text-muted-text">
                      {p.key}
                    </span>
                    <Link to={`/projects/${p.id}`} className="font-title text-title-md text-on-surface hover:underline truncate">
                      {p.name}
                    </Link>
                    <StatusBadge label={badge.label} variant={badge.variant} />
                  </div>
                  <p className="font-body text-body-sm text-muted-text truncate mt-1">
                    Lead: {p.lead_name} · {p.members_count} members
                  </p>
                </div>
                {scope === "open" && !isMember ? (
                  <button
                    type="button"
                    disabled={joiningId === p.id}
                    onClick={() => handleJoin(p.id)}
                    className="px-3.5 py-1.5 rounded-sm bg-foss-green text-on-dark font-label text-label-sm hover:bg-foss-green-hover shrink-0"
                  >
                    Join
                  </button>
                ) : (
                  <Link
                    to={`/projects/${p.id}`}
                    className="px-3.5 py-1.5 rounded-sm border border-border-subtle font-label text-label-sm hover:bg-page-bg shrink-0"
                  >
                    Open
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
