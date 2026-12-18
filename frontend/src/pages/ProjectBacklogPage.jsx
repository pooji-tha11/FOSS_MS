import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import SprintFormModal from "../components/SprintFormModal.jsx";
import SprintPlanningPanel from "../components/SprintPlanningPanel.jsx";
import TaskDetailDrawer from "../components/TaskDetailDrawer.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

export default function ProjectBacklogPage() {
  const { projectId } = useParams();
  const { user } = useAuth();

  const [planning, setPlanning] = useState(null);
  const [selectedSprintId, setSelectedSprintId] = useState("");
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState(null);

  const loadPlanning = useCallback(
    async (overrideSprintId = selectedSprintId) => {
      setError("");
      try {
        const qs = overrideSprintId ? `?sprint_id=${overrideSprintId}` : "";
        const data = await apiFetch(`/api/v1/projects/${projectId}/planning${qs}`);
        setPlanning(data);
        if (data.selected_sprint && String(data.selected_sprint.id) !== String(overrideSprintId)) {
          setSelectedSprintId(String(data.selected_sprint.id));
        }
        setNotFound(false);
      } catch (err) {
        if (err.status === 404) {
          setNotFound(true);
        } else {
          setError(err.message || "Could not load project backlog.");
        }
      } finally {
        setLoading(false);
      }
    },
    [projectId, selectedSprintId]
  );

  useEffect(() => {
    setLoading(true);
    loadPlanning(selectedSprintId);
  }, [projectId, selectedSprintId]);

  if (notFound) return <NotFoundPage />;

  const project = planning?.project;
  const sprints = planning?.sprints || [];
  const selectedSprint = planning?.selected_sprint || null;
  const caps = planning?.capabilities || {};
  const canManageSettings = user?.role === "club_admin" || caps.can_manage_sprint;

  return (
    <AppShell
      breadcrumb={project ? `Projects / ${project.name} / Backlog` : "Projects / Backlog"}
    >
      <div className="p-6 max-w-[1400px] mx-auto space-y-5">
        {loading && !project ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-24 rounded bg-skeleton-base" />
            <div className="h-80 rounded bg-skeleton-base" />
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
                  </div>
                  <h1 className="mt-2 font-headline text-headline-lg text-on-surface">
                    {project.name}
                  </h1>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {sprints.length > 0 && (
                    <select
                      aria-label="Target sprint for backlog planning"
                      value={selectedSprintId}
                      onChange={(e) => setSelectedSprintId(e.target.value)}
                      className="rounded-sm border border-border-subtle bg-surface px-3 py-2 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
                    >
                      {sprints.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name} ({s.status})
                        </option>
                      ))}
                    </select>
                  )}

                  {selectedSprint && (
                    <Link
                      to={`/sprints/${selectedSprint.id}`}
                      className="rounded border border-border-subtle px-3 py-2 font-label text-label-sm text-on-surface hover:border-foss-green"
                    >
                      Open Sprint View
                    </Link>
                  )}

                  {caps.can_manage_sprint && (
                    <button
                      type="button"
                      onClick={() => setCreateOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded bg-foss-green px-4 py-2 font-label text-label-sm font-semibold text-on-dark hover:bg-foss-green-hover"
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        add
                      </span>
                      New sprint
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
                <Link
                  to={`/projects/${project.id}/board`}
                  className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
                >
                  Board
                </Link>
                <span className="py-3 border-b-2 border-foss-green font-label text-label-lg text-on-surface">
                  Backlog
                </span>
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

            {/* Reuses the exact same SprintPlanningPanel component */}
            <SprintPlanningPanel
              sprint={selectedSprint}
              sprintTasks={planning.sprint_tasks || []}
              backlogTasks={planning.backlog_tasks || []}
              burndown={planning.burndown}
              capabilities={caps}
              showBurndown={false}
              onUpdated={(nextBundle) => {
                setPlanning((prev) => ({
                  ...prev,
                  selected_sprint: nextBundle.sprint,
                  sprint_tasks: nextBundle.sprint_tasks,
                  backlog_tasks: nextBundle.backlog_tasks,
                  burndown: nextBundle.burndown,
                }));
              }}
              onSelectTask={(tid) => setSelectedTaskId(tid)}
            />
          </>
        ) : null}
      </div>

      <SprintFormModal
        isOpen={createOpen}
        mode="create"
        projects={project ? [project] : []}
        defaultProjectId={project?.id || ""}
        onClose={() => setCreateOpen(false)}
        onSaved={(res) => {
          if (res?.sprint?.id) {
            setSelectedSprintId(String(res.sprint.id));
            loadPlanning(String(res.sprint.id));
          } else {
            loadPlanning(selectedSprintId);
          }
        }}
      />

      <TaskDetailDrawer
        taskId={selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        onTaskUpdated={() => loadPlanning(selectedSprintId)}
        onTaskDeleted={() => {
          setSelectedTaskId(null);
          loadPlanning(selectedSprintId);
        }}
      />
    </AppShell>
  );
}
