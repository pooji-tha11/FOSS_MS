import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import SprintFormModal from "../components/SprintFormModal.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

const STATUS_BADGE = {
  active: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
  planned: "bg-status-blue-tint text-status-blue border-status-blue/30",
  completed: "bg-page-bg text-muted-text border-border-subtle",
  archived: "bg-page-bg text-muted-text border-border-subtle",
};

function SprintCard({ sprint }) {
  const pct =
    sprint.tasks_total > 0 ? Math.round((sprint.tasks_done / sprint.tasks_total) * 100) : 0;

  return (
    <div className="rounded-md border border-border-subtle bg-surface p-5 space-y-3 hover:border-foss-green/60 transition">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-muted-text">
              {sprint.public_id}
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                STATUS_BADGE[sprint.status] || STATUS_BADGE.planned
              }`}
            >
              {sprint.status}
            </span>
            <span className="text-body-sm text-muted-text">
              {sprint.project_name} ({sprint.project_key})
            </span>
          </div>
          <Link
            to={`/sprints/${sprint.id}`}
            className="block font-headline text-headline-md text-on-surface hover:text-foss-green-hover"
          >
            {sprint.name}
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/projects/${sprint.project_id}/board`}
            className="rounded border border-border-subtle px-3 py-1.5 font-label text-label-sm text-on-surface hover:bg-page-bg"
          >
            View board
          </Link>
          <Link
            to={`/sprints/${sprint.id}`}
            className="rounded border border-border-subtle px-3 py-1.5 font-label text-label-sm text-on-surface hover:border-foss-green"
          >
            Planning & Burn-down
          </Link>
          <Link
            to={`/sprints/${sprint.id}/retro`}
            className="rounded bg-charcoal px-3 py-1.5 font-label text-label-sm text-on-dark hover:opacity-90"
          >
            Retro
          </Link>
        </div>
      </div>

      {sprint.goal && <p className="text-body-sm text-body-text">{sprint.goal}</p>}

      <div className="flex flex-wrap items-center justify-between gap-4 pt-1 text-body-sm text-muted-text">
        <div className="flex flex-wrap items-center gap-4">
          <span>
            {sprint.start_date || sprint.end_date
              ? `${sprint.start_date || "TBD"} – ${sprint.end_date || "TBD"}`
              : "Dates not scheduled"}
          </span>
          <span className="font-mono text-mono-sm">
            {sprint.tasks_done} / {sprint.tasks_total} tasks
          </span>
          <span className="font-mono text-mono-sm">
            {sprint.points_done} / {sprint.points_total} pts
          </span>
        </div>
        <span className="font-mono text-mono-sm text-on-surface">{pct}% complete</span>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-border-subtle">
        <div className="h-full bg-foss-green transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function SprintsListPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const projectFilter = searchParams.get("project_id") || "all";

  const [data, setData] = useState({
    active: [],
    planned: [],
    completed: [],
    projects: [],
    manageable_projects: [],
  });
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  const loadSprints = useCallback(async () => {
    setError("");
    try {
      const qs = projectFilter !== "all" ? `?project_id=${projectFilter}` : "";
      const res = await apiFetch(`/api/v1/sprints${qs}`);
      setData(res);
      setNotFound(false);
    } catch (err) {
      if (err.status === 404) {
        setNotFound(true);
      } else {
        setError(err.message || "Could not load sprints.");
      }
    } finally {
      setLoading(false);
    }
  }, [projectFilter]);

  useEffect(() => {
    setLoading(true);
    loadSprints();
  }, [loadSprints]);

  const handleProjectFilterChange = (val) => {
    const next = new URLSearchParams(searchParams);
    if (val === "all") {
      next.delete("project_id");
    } else {
      next.set("project_id", val);
    }
    setSearchParams(next, { replace: true });
  };

  if (notFound) return <NotFoundPage />;

  const manageableProjects = data.manageable_projects || [];

  return (
    <AppShell breadcrumb="Sprints">
      <div className="p-6 max-w-[1360px] mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-headline-lg text-on-surface">Sprints</h1>
            <p className="mt-1 text-body-sm text-muted-text">
              Track active iterations, plan upcoming backlogs, and run sprint retrospectives.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Filter sprints by project"
              value={projectFilter}
              onChange={(e) => handleProjectFilterChange(e.target.value)}
              className="rounded-sm border border-border-subtle bg-surface px-3 py-2 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
            >
              <option value="all">All projects</option>
              {(data.projects || []).map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name} ({p.key})
                </option>
              ))}
            </select>

            {manageableProjects.length > 0 && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 rounded bg-foss-green px-4 py-2 font-label text-label-lg text-on-dark hover:bg-foss-green-hover"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  add
                </span>
                New sprint
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {loading && !data.items ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-32 rounded bg-skeleton-base" />
            <div className="h-32 rounded bg-skeleton-base" />
          </div>
        ) : (
          <div className="space-y-8">
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="font-title text-title-md text-on-surface">Active sprint</h2>
                <span className="rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                  {(data.active || []).length}
                </span>
              </div>
              {(data.active || []).length === 0 ? (
                <div className="rounded-md border border-dashed border-border-subtle bg-surface px-5 py-6 text-body-sm text-muted-text">
                  No active sprint right now. Start a planned sprint from Sprint Planning.
                </div>
              ) : (
                <div className="space-y-3">
                  {data.active.map((s) => (
                    <SprintCard key={s.id} sprint={s} />
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="font-title text-title-md text-on-surface">Upcoming sprints</h2>
                <span className="rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                  {(data.planned || []).length}
                </span>
              </div>
              {(data.planned || []).length === 0 ? (
                <div className="rounded-md border border-dashed border-border-subtle bg-surface px-5 py-6 text-body-sm text-muted-text">
                  No upcoming planned sprints.
                </div>
              ) : (
                <div className="space-y-3">
                  {data.planned.map((s) => (
                    <SprintCard key={s.id} sprint={s} />
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="font-title text-title-md text-on-surface">Completed sprints</h2>
                <span className="rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                  {(data.completed || []).length}
                </span>
              </div>
              {(data.completed || []).length === 0 ? (
                <div className="rounded-md border border-dashed border-border-subtle bg-surface px-5 py-6 text-body-sm text-muted-text">
                  No completed sprints yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {data.completed.map((s) => (
                    <SprintCard key={s.id} sprint={s} />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <SprintFormModal
        isOpen={createOpen}
        mode="create"
        projects={manageableProjects}
        defaultProjectId={projectFilter !== "all" ? projectFilter : ""}
        onClose={() => setCreateOpen(false)}
        onSaved={(res) => {
          loadSprints();
          if (res?.sprint?.id) {
            navigate(`/sprints/${res.sprint.id}`);
          }
        }}
      />
    </AppShell>
  );
}
