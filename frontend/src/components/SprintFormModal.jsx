import { useEffect, useState } from "react";
import { apiFetch } from "../utils/api.js";

export default function SprintFormModal({
  isOpen,
  mode = "create",
  sprint = null,
  projects = [],
  defaultProjectId = "",
  onClose,
  onSaved,
}) {
  const [projectId, setProjectId] = useState(defaultProjectId ? String(defaultProjectId) : "");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [capacityPoints, setCapacityPoints] = useState("20");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setError("");
    if (mode === "edit" && sprint) {
      setProjectId(String(sprint.project_id));
      setName(sprint.name || "");
      setGoal(sprint.goal || "");
      setCapacityPoints(String(sprint.capacity_points ?? 20));
      setStartDate(sprint.start_date || "");
      setEndDate(sprint.end_date || "");
    } else {
      const initialProj =
        (defaultProjectId && projects.find((p) => String(p.id) === String(defaultProjectId))) ||
        projects[0] ||
        null;
      setProjectId(initialProj ? String(initialProj.id) : defaultProjectId ? String(defaultProjectId) : "");
      setName("");
      setGoal("");
      setCapacityPoints("20");
      setStartDate("");
      setEndDate("");
    }
  }, [isOpen, mode, sprint, projects, defaultProjectId]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Sprint name is required.");
      return;
    }
    if (mode === "create" && !projectId) {
      setError("Please choose a project.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const payload = {
        name: name.trim(),
        goal: goal.trim(),
        capacity_points: Number(capacityPoints || 0),
        start_date: startDate || null,
        end_date: endDate || null,
      };
      const data =
        mode === "edit" && sprint
          ? await apiFetch(`/api/v1/sprints/${sprint.id}`, {
              method: "PATCH",
              body: JSON.stringify(payload),
            })
          : await apiFetch(`/api/v1/projects/${projectId}/sprints`, {
              method: "POST",
              body: JSON.stringify(payload),
            });

      if (onSaved) onSaved(data);
      onClose();
    } catch (err) {
      setError(err.message || "Could not save sprint.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-near-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sprint-modal-title"
    >
      <div className="w-full max-w-lg rounded-md border border-border-subtle bg-surface shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-border-subtle px-6 py-4">
          <h2 id="sprint-modal-title" className="font-headline text-headline-md text-on-surface">
            {mode === "edit" ? `Edit ${sprint?.name || "Sprint"}` : "Create Sprint"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-muted-text hover:text-on-surface"
            aria-label="Close sprint modal"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
              {error}
            </div>
          )}

          {mode === "create" && projects.length > 0 && (
            <div>
              <label htmlFor="sprint-project" className="block font-label text-label-lg text-on-surface mb-1">
                Project
              </label>
              <select
                id="sprint-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              >
                {projects.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} ({p.key})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="sprint-name" className="block font-label text-label-lg text-on-surface mb-1">
              Sprint name <span className="text-status-red">*</span>
            </label>
            <input
              id="sprint-name"
              type="text"
              required
              maxLength={150}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Sprint 15 — Room Conflict Detector"
              className="w-full rounded border border-border-subtle bg-surface px-3.5 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sprint-goal" className="block font-label text-label-lg text-on-surface mb-1">
              Sprint goal
            </label>
            <textarea
              id="sprint-goal"
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Key deliverables and focus for this iteration..."
              className="w-full rounded border border-border-subtle bg-surface px-3.5 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="sprint-capacity" className="block font-label text-label-lg text-on-surface mb-1">
                Capacity (pts)
              </label>
              <input
                id="sprint-capacity"
                type="number"
                min={0}
                max={1000}
                value={capacityPoints}
                onChange={(e) => setCapacityPoints(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="sprint-start" className="block font-label text-label-lg text-on-surface mb-1">
                Start date
              </label>
              <input
                id="sprint-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="sprint-end" className="block font-label text-label-lg text-on-surface mb-1">
                End date
              </label>
              <input
                id="sprint-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 border-t border-border-subtle pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded border border-border-subtle px-4 py-2 font-label text-label-sm text-on-surface hover:bg-page-bg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-foss-green px-4 py-2 font-label text-label-sm font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
            >
              {submitting ? "Saving..." : mode === "edit" ? "Save Changes" : "Create Sprint"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
