import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import SprintFormModal from "../components/SprintFormModal.jsx";
import SprintPlanningPanel from "../components/SprintPlanningPanel.jsx";
import TaskDetailDrawer from "../components/TaskDetailDrawer.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

export default function SprintDetailPage() {
  const { sprintId } = useParams();

  const [bundle, setBundle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState(null);

  const loadSprint = useCallback(async () => {
    setError("");
    try {
      const data = await apiFetch(`/api/v1/sprints/${sprintId}`);
      setBundle(data);
      setNotFound(false);
    } catch (err) {
      if (err.status === 404) {
        setNotFound(true);
      } else {
        setError(err.message || "Could not load sprint details.");
      }
    } finally {
      setLoading(false);
    }
  }, [sprintId]);

  useEffect(() => {
    setLoading(true);
    loadSprint();
  }, [loadSprint]);

  const handleLifecycleAction = async (action) => {
    if (!bundle?.sprint || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch(`/api/v1/sprints/${bundle.sprint.id}/${action}`, {
        method: "POST",
        body: action === "complete" ? JSON.stringify({ move_unfinished_to_backlog: true }) : undefined,
      });
      setBundle(res);
    } catch (err) {
      setError(err.message || `Could not ${action} sprint.`);
    } finally {
      setBusy(false);
    }
  };

  if (notFound) return <NotFoundPage />;

  const sprint = bundle?.sprint;
  const project = bundle?.project;
  const caps = bundle?.capabilities || {};

  return (
    <AppShell
      breadcrumb={
        sprint ? `Sprints / ${sprint.project_key} · ${sprint.name}` : "Sprints / Detail"
      }
    >
      <div className="p-6 max-w-[1400px] mx-auto space-y-5">
        {loading && !sprint ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-24 rounded bg-skeleton-base" />
            <div className="h-60 rounded bg-skeleton-base" />
          </div>
        ) : sprint ? (
          <>
            <div className="rounded-md border border-border-subtle bg-surface p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link
                      to="/sprints"
                      className="inline-flex items-center gap-1 font-label text-label-sm text-muted-text hover:text-on-surface"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        arrow_back
                      </span>
                      Sprints
                    </Link>
                    <span className="text-border-subtle">/</span>
                    <span className="rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                      {sprint.public_id}
                    </span>
                    <span className="rounded-full border border-border-subtle bg-page-bg px-2.5 py-0.5 text-[11px] font-medium capitalize text-on-surface">
                      {sprint.status}
                    </span>
                    <Link
                      to={`/projects/${project.id}/board`}
                      className="text-body-sm text-foss-green-hover hover:underline"
                    >
                      {project.name} Board →
                    </Link>
                  </div>
                  <h1 className="font-headline text-headline-lg text-on-surface">{sprint.name}</h1>
                  {sprint.goal && <p className="text-body-sm text-muted-text">{sprint.goal}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    to={`/sprints/${sprint.id}/retro`}
                    className="rounded border border-border-subtle bg-surface px-3.5 py-2 font-label text-label-sm text-on-surface hover:border-foss-green"
                  >
                    Retrospective
                  </Link>

                  {caps.can_manage_sprint && sprint.status !== "completed" && sprint.status !== "archived" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setEditOpen(true)}
                      className="rounded border border-border-subtle bg-surface px-3.5 py-2 font-label text-label-sm text-on-surface hover:bg-page-bg disabled:opacity-50"
                    >
                      Edit sprint
                    </button>
                  )}

                  {caps.can_manage_sprint && sprint.status === "planned" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleLifecycleAction("start")}
                      className="rounded bg-foss-green px-4 py-2 font-label text-label-sm font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                    >
                      Start sprint
                    </button>
                  )}

                  {caps.can_manage_sprint && sprint.status === "active" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleLifecycleAction("complete")}
                      className="rounded bg-charcoal px-4 py-2 font-label text-label-sm font-semibold text-on-dark hover:opacity-90 disabled:opacity-50"
                    >
                      Complete sprint
                    </button>
                  )}
                </div>
              </div>
            </div>

            {error && (
              <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
                {error}
              </div>
            )}

            <SprintPlanningPanel
              sprint={sprint}
              sprintTasks={bundle.sprint_tasks || []}
              backlogTasks={bundle.backlog_tasks || []}
              burndown={bundle.burndown}
              capabilities={caps}
              onUpdated={(nextBundle) => setBundle(nextBundle)}
              onSelectTask={(tid) => setSelectedTaskId(tid)}
            />
          </>
        ) : null}
      </div>

      <SprintFormModal
        isOpen={editOpen}
        mode="edit"
        sprint={sprint}
        onClose={() => setEditOpen(false)}
        onSaved={(nextBundle) => setBundle(nextBundle)}
      />

      <TaskDetailDrawer
        taskId={selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        onTaskUpdated={() => loadSprint()}
        onTaskDeleted={() => {
          setSelectedTaskId(null);
          loadSprint();
        }}
      />
    </AppShell>
  );
}
