import { useMemo, useState } from "react";
import { apiFetch } from "../utils/api.js";

function getInitials(name = "") {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0].toUpperCase())
      .join("") || "?"
  );
}

const PRIORITY_BADGE = {
  high: "bg-status-red-tint text-status-red border-status-red/30",
  medium: "bg-status-amber-tint text-status-amber border-status-amber/30",
  low: "bg-page-bg text-muted-text border-border-subtle",
};

function BurndownChart({ burndown }) {
  if (!burndown || !burndown.series || burndown.series.length === 0) {
    return null;
  }

  const series = burndown.series;
  const maxY = Math.max(
    1,
    burndown.total_scope || 0,
    burndown.capacity_points || 0,
    ...series.map((d) => Math.max(d.ideal ?? 0, d.remaining ?? 0))
  );

  const width = 760;
  const height = 220;
  const padL = 42;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xFor = (idx) =>
    series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const yFor = (val) => padT + plotH - (val / maxY) * plotH;

  const idealPoints = series.map((pt, i) => `${xFor(i)},${yFor(pt.ideal)}`).join(" ");
  const actualPts = series
    .map((pt, i) => (pt.remaining !== null && pt.remaining !== undefined ? { x: xFor(i), y: yFor(pt.remaining), pt } : null))
    .filter(Boolean);
  const actualPolyline = actualPts.map((p) => `${p.x},${p.y}`).join(" ");

  const yTicks = [0, Math.round(maxY / 2), maxY];
  const xLabelIndexes =
    series.length <= 7
      ? series.map((_, i) => i)
      : [0, Math.floor((series.length - 1) / 3), Math.floor(((series.length - 1) * 2) / 3), series.length - 1];

  return (
    <div className="rounded-md border border-border-subtle bg-surface p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-title text-title-md text-on-surface">Burn-down</h2>
          <span className="rounded-full border border-border-subtle bg-page-bg px-2.5 py-0.5 font-mono text-mono-sm text-muted-text">
            {burndown.total_scope} {burndown.unit} committed · {burndown.remaining_scope} remaining
          </span>
        </div>

        <div className="flex items-center gap-4 text-label-sm text-muted-text">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-muted-text" />
            Ideal
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-foss-green" />
            Remaining
          </span>
        </div>
      </div>

      <div className="w-full overflow-x-auto overscroll-x-contain">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[460px] h-52"
          role="img"
          aria-label="Sprint burn-down chart"
        >
          {yTicks.map((tick) => {
            const y = yFor(tick);
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="#E4E7E5"
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="#6B726E"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {series.length > 1 && (
            <polyline
              fill="none"
              stroke="#8E9490"
              strokeWidth="2"
              strokeDasharray="6 4"
              points={idealPoints}
            />
          )}

          {actualPts.length > 1 && (
            <polyline
              fill="none"
              stroke="#1DB954"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={actualPolyline}
            />
          )}

          {actualPts.map((item, idx) => (
            <circle key={idx} cx={item.x} cy={item.y} r="4" fill="#1DB954">
              <title>{`${item.pt.label}: ${item.pt.remaining} ${burndown.unit} remaining`}</title>
            </circle>
          ))}

          {Array.from(new Set(xLabelIndexes)).map((idx) => (
            <text
              key={idx}
              x={xFor(idx)}
              y={height - 8}
              textAnchor="middle"
              fontSize="11"
              fill="#6B726E"
            >
              {series[idx].label}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}

export default function SprintPlanningPanel({
  sprint,
  sprintTasks = [],
  backlogTasks = [],
  burndown = null,
  capabilities = {},
  onUpdated,
  showBurndown = true,
  onSelectTask = null,
}) {
  const [searchBacklog, setSearchBacklog] = useState("");
  const [draggedTask, setDraggedTask] = useState(null);
  const [dragTarget, setDragTarget] = useState(null);
  const [busyTaskId, setBusyTaskId] = useState(null);
  const [error, setError] = useState("");

  const canAssign = Boolean(capabilities.can_assign_tasks) && sprint && sprint.status !== "completed" && sprint.status !== "archived";

  const filteredBacklog = useMemo(() => {
    const q = searchBacklog.trim().toLowerCase();
    if (!q) return backlogTasks;
    return backlogTasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.task_key.toLowerCase().includes(q)
    );
  }, [backlogTasks, searchBacklog]);

  const backlogPoints = useMemo(
    () => backlogTasks.reduce((sum, t) => sum + (t.story_points || 0), 0),
    [backlogTasks]
  );

  const sprintPoints = useMemo(
    () => sprintTasks.reduce((sum, t) => sum + (t.story_points || 0), 0),
    [sprintTasks]
  );

  const capacityPct =
    sprint && sprint.capacity_points > 0
      ? Math.min(100, Math.round((sprintPoints / sprint.capacity_points) * 100))
      : 0;

  const moveToSprint = async (taskId) => {
    if (!canAssign || !sprint) return;
    setBusyTaskId(taskId);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/sprints/${sprint.id}/tasks/${taskId}`, {
        method: "POST",
      });
      if (onUpdated) onUpdated(data);
    } catch (err) {
      setError(err.message || "Could not add task to sprint.");
    } finally {
      setBusyTaskId(null);
    }
  };

  const moveToBacklog = async (taskId) => {
    if (!canAssign || !sprint) return;
    setBusyTaskId(taskId);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/sprints/${sprint.id}/tasks/${taskId}`, {
        method: "DELETE",
      });
      if (onUpdated) onUpdated(data);
    } catch (err) {
      setError(err.message || "Could not move task to backlog.");
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <div className="space-y-5">
      {showBurndown && burndown && <BurndownChart burndown={burndown} />}

      {error && (
        <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left: Project Backlog */}
        <section
          aria-label="Backlog tasks"
          onDragOver={(e) => {
            if (!canAssign || !draggedTask || draggedTask.source !== "sprint") return;
            e.preventDefault();
            setDragTarget("backlog");
          }}
          onDragLeave={() => setDragTarget(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragTarget(null);
            if (!canAssign || !draggedTask || draggedTask.source !== "sprint") return;
            const id = draggedTask.id;
            setDraggedTask(null);
            moveToBacklog(id);
          }}
          className={`flex flex-col rounded-md border p-4 space-y-3 transition-colors ${
            dragTarget === "backlog"
              ? "border-foss-green bg-foss-green-tint/30"
              : "border-border-subtle bg-surface"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-title text-title-md text-on-surface">Backlog</h2>
              <span className="rounded-full border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                {backlogTasks.length}
              </span>
              <span className="text-label-sm text-muted-text">{backlogPoints} pts</span>
            </div>

            <div className="relative min-w-[180px] flex-1 max-w-xs">
              <span
                className="material-symbols-outlined text-[16px] text-muted-text absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="search"
                value={searchBacklog}
                onChange={(e) => setSearchBacklog(e.target.value)}
                placeholder="Search backlog..."
                aria-label="Search backlog tasks"
                className="w-full rounded-sm border border-border-subtle bg-page-bg pl-8 pr-2.5 py-1 text-body-sm text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
            {filteredBacklog.length === 0 ? (
              <div className="rounded border border-dashed border-border-subtle px-4 py-8 text-center text-body-sm text-muted-text">
                {searchBacklog ? "No backlog tasks match your search." : "No unassigned tasks in Backlog."}
              </div>
            ) : (
              filteredBacklog.map((task) => (
                <div
                  key={task.id}
                  draggable={Boolean(canAssign)}
                  onDragStart={() => setDraggedTask({ id: task.id, source: "backlog" })}
                  onDragEnd={() => {
                    setDraggedTask(null);
                    setDragTarget(null);
                  }}
                  className="flex items-center justify-between gap-2.5 rounded border border-border-subtle bg-page-bg px-3 py-2.5 hover:border-foss-green transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {canAssign && (
                      <span
                        className="material-symbols-outlined text-[16px] text-muted-text cursor-grab shrink-0"
                        aria-hidden="true"
                      >
                        drag_indicator
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectTask && onSelectTask(task.id)}
                      className="flex items-center gap-2 min-w-0 text-left flex-1"
                    >
                      <span className="shrink-0 font-mono text-mono-sm text-muted-text">
                        {task.task_key}
                      </span>
                      <span className="truncate font-body text-body-sm font-medium text-on-surface">
                        {task.title}
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${
                        PRIORITY_BADGE[task.priority] || PRIORITY_BADGE.medium
                      }`}
                    >
                      {task.priority}
                    </span>
                    {task.story_points != null && (
                      <span className="rounded bg-surface border border-border-subtle px-1.5 py-0.5 font-mono text-[11px] text-muted-text">
                        {task.story_points} pt
                      </span>
                    )}
                    {task.assignee && (
                      <span
                        title={task.assignee.full_name}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-foss-green-tint text-[10px] font-semibold text-foss-green-hover"
                      >
                        {getInitials(task.assignee.full_name)}
                      </span>
                    )}
                    {canAssign && sprint && (
                      <button
                        type="button"
                        disabled={busyTaskId === task.id}
                        onClick={() => moveToSprint(task.id)}
                        title={`Move to ${sprint.name}`}
                        className="rounded border border-border-subtle bg-surface px-2 py-1 font-label text-label-sm text-on-surface hover:border-foss-green disabled:opacity-50"
                      >
                        Add →
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Right: Target Sprint Panel */}
        <section
          aria-label="Sprint tasks"
          onDragOver={(e) => {
            if (!canAssign || !draggedTask || draggedTask.source !== "backlog") return;
            e.preventDefault();
            setDragTarget("sprint");
          }}
          onDragLeave={() => setDragTarget(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragTarget(null);
            if (!canAssign || !draggedTask || draggedTask.source !== "backlog") return;
            const id = draggedTask.id;
            setDraggedTask(null);
            moveToSprint(id);
          }}
          className={`flex flex-col rounded-md border p-4 space-y-3 transition-colors ${
            dragTarget === "sprint"
              ? "border-foss-green bg-foss-green-tint/30"
              : "border-border-subtle bg-surface"
          }`}
        >
          {sprint ? (
            <>
              <div className="space-y-2 border-b border-border-subtle pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="font-title text-title-md text-on-surface">{sprint.name}</h2>
                    <span className="rounded-full border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-muted-text capitalize">
                      {sprint.status}
                    </span>
                  </div>
                  {(sprint.start_date || sprint.end_date) && (
                    <span className="text-label-sm text-muted-text">
                      {sprint.start_date || "?"} – {sprint.end_date || "?"}
                    </span>
                  )}
                </div>

                {sprint.goal && (
                  <p className="text-body-sm text-body-text">{sprint.goal}</p>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-label-sm text-muted-text">
                    <span>Capacity</span>
                    <span className="font-mono">
                      {sprintPoints} / {sprint.capacity_points} pts ({capacityPct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-border-subtle">
                    <div
                      className={`h-full transition-all ${
                        sprint.capacity_points > 0 && sprintPoints > sprint.capacity_points
                          ? "bg-status-amber"
                          : "bg-foss-green"
                      }`}
                      style={{ width: `${capacityPct}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                {sprintTasks.length === 0 ? (
                  <div className="rounded border border-dashed border-border-subtle px-4 py-8 text-center text-body-sm text-muted-text">
                    {canAssign
                      ? `Drag tasks here or click "Add →" to add them to ${sprint.name}.`
                      : `No tasks assigned to ${sprint.name} yet.`}
                  </div>
                ) : (
                  sprintTasks.map((task) => (
                    <div
                      key={task.id}
                      draggable={Boolean(canAssign)}
                      onDragStart={() => setDraggedTask({ id: task.id, source: "sprint" })}
                      onDragEnd={() => {
                        setDraggedTask(null);
                        setDragTarget(null);
                      }}
                      className="flex items-center justify-between gap-2.5 rounded border border-border-subtle bg-page-bg px-3 py-2.5 hover:border-foss-green transition"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {canAssign && (
                          <span
                            className="material-symbols-outlined text-[16px] text-muted-text cursor-grab shrink-0"
                            aria-hidden="true"
                          >
                            drag_indicator
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectTask && onSelectTask(task.id)}
                          className="flex items-center gap-2 min-w-0 text-left flex-1"
                        >
                          <span className="shrink-0 font-mono text-mono-sm text-muted-text">
                            {task.task_key}
                          </span>
                          <span className="truncate font-body text-body-sm font-medium text-on-surface">
                            {task.title}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {task.status === "done" && (
                          <span className="rounded-full border border-foss-green/30 bg-foss-green-tint px-2 py-0.5 text-[10px] font-medium text-foss-green-hover">
                            Done
                          </span>
                        )}
                        {task.story_points != null && (
                          <span className="rounded bg-surface border border-border-subtle px-1.5 py-0.5 font-mono text-[11px] text-muted-text">
                            {task.story_points} pt
                          </span>
                        )}
                        {task.assignee && (
                          <span
                            title={task.assignee.full_name}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-foss-green-tint text-[10px] font-semibold text-foss-green-hover"
                          >
                            {getInitials(task.assignee.full_name)}
                          </span>
                        )}
                        {canAssign && (
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() => moveToBacklog(task.id)}
                            title="Move back to Backlog"
                            className="rounded border border-border-subtle bg-surface px-2 py-1 font-label text-label-sm text-muted-text hover:text-on-surface disabled:opacity-50"
                          >
                            ← Backlog
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="rounded border border-dashed border-border-subtle px-4 py-12 text-center text-body-sm text-muted-text">
              No sprint selected yet. A Project Lead or Club Admin can create a sprint to plan work here.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
