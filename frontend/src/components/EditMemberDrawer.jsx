import { useEffect, useState } from "react";
import { apiFetch } from "../utils/api.js";
import StatusBadge from "./StatusBadge.jsx";

function getInitials(name = "") {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("") || "FC";
}

export default function EditMemberDrawer({
  member,
  isLastActiveAdmin,
  onClose,
  onUpdated,
  onRemoved,
}) {
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState("member");
  const [statusVal, setStatusVal] = useState("active");
  const [projectMemberships, setProjectMemberships] = useState([]);
  const [availableProjects, setAvailableProjects] = useState([]);
  const [addProjectId, setAddProjectId] = useState("");
  const [addProjectRole, setAddProjectRole] = useState("contributor");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (member) {
      setFullName(member.full_name);
      setRole(member.role);
      setStatusVal(member.status);
      setProjectMemberships(member.projects || []);
      setAddProjectId("");
      setAddProjectRole("contributor");
      setError("");
      setConfirmRemove(false);
      apiFetch("/api/v1/projects/pickable")
        .then((d) => setAvailableProjects(d.items || []))
        .catch(() => setAvailableProjects([]));
    }
  }, [member]);

  if (!member) return null;

  const isInvited = member.status === "invited";
  const isSuspended = member.status === "suspended";

  const unjoinedProjects = availableProjects.filter(
    (p) => !projectMemberships.some((pm) => pm.project_id === p.id)
  );

  function handleAddProjectMembership() {
    if (!addProjectId) return;
    const pid = Number(addProjectId);
    const proj = availableProjects.find((p) => p.id === pid);
    if (!proj) return;
    setProjectMemberships((prev) => [
      ...prev,
      {
        project_id: proj.id,
        key: proj.key,
        name: proj.name,
        project_role: addProjectRole,
      },
    ]);
    setAddProjectId("");
    setAddProjectRole("contributor");
  }

  function handleChangeProjectRole(pid, newRole) {
    setProjectMemberships((prev) =>
      prev.map((pm) => (pm.project_id === pid ? { ...pm, project_role: newRole } : pm))
    );
  }

  function handleRemoveProjectMembership(pid) {
    setProjectMemberships((prev) => prev.filter((pm) => pm.project_id !== pid));
  }

  async function handleSave(e) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const body = {
        full_name: fullName,
        role,
        project_memberships: projectMemberships.map((pm) => ({
          project_id: pm.project_id,
          project_role: pm.project_role,
        })),
      };
      if (!isInvited || statusVal === "suspended") {
        body.status = statusVal;
      }
      await apiFetch(`/api/v1/admin/members/${member.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      onUpdated();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleSuspend() {
    setError("");
    setSaving(true);
    try {
      const nextStatus = isSuspended ? "active" : "suspended";
      await apiFetch(`/api/v1/admin/members/${member.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      onUpdated();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    setError("");
    setRemoving(true);
    try {
      await apiFetch(`/api/v1/admin/members/${member.id}`, {
        method: "DELETE",
      });
      onRemoved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-near-black/40 flex justify-end z-40">
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-member-title"
        className="w-full h-full sm:max-w-md bg-surface sm:border-l border-border-subtle flex flex-col shadow-xl overflow-hidden"
      >
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col">
          <div className="px-4 sm:px-6 py-4 border-b border-border-subtle flex items-center justify-between gap-4 shrink-0">
            <h2 id="edit-member-title" className="font-title text-title-md text-on-surface">
              Edit member
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="inline-flex items-center justify-center w-8 h-8 rounded-sm text-muted-text hover:text-on-surface hover:bg-page-bg"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                close
              </span>
            </button>
          </div>

          <form id="edit-member-form" onSubmit={handleSave} className="p-4 sm:p-6 flex flex-col gap-5">
            {error && (
              <div className="px-3.5 py-2.5 rounded-sm bg-status-red-tint border border-status-red text-body-sm text-status-red">
                {error}
              </div>
            )}

            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-near-black text-on-dark flex items-center justify-center font-label text-label-lg shrink-0">
                {getInitials(member.full_name)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="font-title text-title-md text-on-surface truncate">
                    {member.full_name}
                  </p>
                  <StatusBadge
                    label={member.status}
                    variant={
                      member.status === "active"
                        ? "green"
                        : member.status === "invited"
                          ? "blue"
                          : "red"
                    }
                  />
                </div>
                <p className="font-mono text-mono-sm text-muted-text truncate">
                  {member.public_id} · {member.email}
                </p>
              </div>
            </div>

            {isLastActiveAdmin && (
              <div className="px-3.5 py-2.5 rounded-sm bg-status-amber-tint border border-status-amber text-body-sm text-near-black">
                This is the last active Club Admin. They cannot be demoted, suspended, or removed.
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-name" className="font-label text-label-lg text-on-surface">
                Full name
              </label>
              <input
                id="edit-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-email" className="font-label text-label-lg text-on-surface">
                Email
              </label>
              <input
                id="edit-email"
                type="email"
                disabled
                value={member.email}
                className="w-full px-3 py-2 rounded-sm bg-page-bg border border-border-subtle text-body-md text-muted-text"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-role" className="font-label text-label-lg text-on-surface">
                Portal role
              </label>
              <select
                id="edit-role"
                value={role}
                disabled={isLastActiveAdmin}
                onChange={(e) => setRole(e.target.value)}
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green disabled:bg-page-bg disabled:text-muted-text"
              >
                <option value="member">Member</option>
                <option value="club_admin">Club Admin</option>
              </select>
            </div>

            {!isInvited && (
              <div className="flex items-center justify-between p-3 rounded bg-page-bg border border-border-subtle">
                <div>
                  <p className="font-label text-label-lg text-on-surface">Account active</p>
                  <p className="font-body text-body-sm text-muted-text">
                    Suspending ends all active sessions immediately.
                  </p>
                </div>
                <input
                  type="checkbox"
                  aria-label="Toggle member account status"
                  disabled={isLastActiveAdmin}
                  checked={statusVal === "active"}
                  onChange={(e) => setStatusVal(e.target.checked ? "active" : "suspended")}
                  className="h-5 w-5 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green disabled:opacity-50"
                />
              </div>
            )}

            {/* Project Memberships */}
            <div className="flex flex-col gap-2.5 border-t border-border-subtle pt-4">
              <span className="font-label text-label-lg text-on-surface">Project memberships</span>
              {projectMemberships.length === 0 ? (
                <p className="font-body text-body-sm text-muted-text">Not assigned to any project.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {projectMemberships.map((pm) => (
                    <li
                      key={pm.project_id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-sm bg-page-bg border border-border-subtle"
                    >
                      <span className="font-body text-body-sm text-on-surface truncate min-w-0">
                        <span className="font-mono text-[11px] text-muted-text mr-1.5">
                          {pm.key}
                        </span>
                        {pm.name}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Project role for ${pm.name}`}
                          value={pm.project_role}
                          onChange={(e) => handleChangeProjectRole(pm.project_id, e.target.value)}
                          className="px-2 py-1 rounded-sm bg-surface border border-border-subtle text-[12px]"
                        >
                          <option value="project_lead">Project Lead</option>
                          <option value="maintainer">Maintainer</option>
                          <option value="contributor">Contributor</option>
                        </select>
                        <button
                          type="button"
                          aria-label={`Remove ${pm.name}`}
                          onClick={() => handleRemoveProjectMembership(pm.project_id)}
                          className="text-muted-text hover:text-status-red p-1"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            close
                          </span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {unjoinedProjects.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                  <select
                    aria-label="Select project to add"
                    value={addProjectId}
                    onChange={(e) => setAddProjectId(e.target.value)}
                    className="w-full sm:flex-1 min-w-0 px-2.5 py-1.5 rounded-sm bg-surface border border-border-subtle text-body-sm"
                  >
                    <option value="">Add to project...</option>
                    {unjoinedProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.key} · {p.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="New project role"
                    value={addProjectRole}
                    onChange={(e) => setAddProjectRole(e.target.value)}
                    className="px-2 py-1.5 rounded-sm bg-surface border border-border-subtle text-body-sm"
                  >
                    <option value="contributor">Contributor</option>
                    <option value="maintainer">Maintainer</option>
                    <option value="project_lead">Project Lead</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddProjectMembership}
                    className="px-2.5 py-1.5 rounded-sm bg-surface border border-near-black text-body-sm font-medium hover:bg-page-bg"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            {/* Danger zone */}
            <div className="border-t border-border-subtle pt-5 flex flex-col gap-3">
              <h3 className="font-headline text-title-md text-status-red">Danger zone</h3>
              <p className="font-body text-body-sm text-muted-text">
                These actions are logged in the club audit trail and immediately revoke active sessions.
              </p>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={saving || isLastActiveAdmin}
                  onClick={handleToggleSuspend}
                  className="px-3.5 py-2 rounded-sm bg-surface border border-status-amber text-near-black font-label text-label-sm hover:bg-status-amber-tint disabled:opacity-50"
                >
                  {isSuspended ? "Reactivate account" : "Suspend account"}
                </button>
                {!confirmRemove ? (
                  <button
                    type="button"
                    disabled={removing || isLastActiveAdmin}
                    onClick={() => setConfirmRemove(true)}
                    className="px-3.5 py-2 rounded-sm bg-surface border border-status-red text-status-red font-label text-label-sm hover:bg-status-red-tint disabled:opacity-50"
                  >
                    Remove from club
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={removing || isLastActiveAdmin}
                    onClick={handleRemove}
                    className="px-3.5 py-2 rounded-sm bg-status-red text-on-dark font-label text-label-sm"
                  >
                    {removing ? "Removing..." : "Confirm remove"}
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>

        <div className="px-4 sm:px-6 py-4 border-t border-border-subtle flex flex-wrap items-center justify-end gap-3 bg-surface shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-sm bg-surface text-on-surface border border-border-subtle font-label text-label-lg hover:bg-page-bg"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="edit-member-form"
            disabled={saving}
            className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save changes"}
          </button>
        </div>
      </aside>
    </div>
  );
}
