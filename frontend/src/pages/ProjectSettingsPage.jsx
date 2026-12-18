import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";
import AccessDeniedPage from "./AccessDeniedPage.jsx";
import NotFoundPage from "./NotFoundPage.jsx";

const SUB_NAVS = [
  { id: "general", label: "General" },
  { id: "members", label: "Members" },
  { id: "workflow", label: "Workflow" },
  { id: "labels", label: "Labels" },
  { id: "notifications", label: "Notifications" },
  { id: "danger", label: "Danger zone" },
];

export default function ProjectSettingsPage() {
  const { projectId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [section, setSection] = useState("general");
  const [project, setProject] = useState(null);
  const [eligibleUsers, setEligibleUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Editable form state
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [visibility, setVisibility] = useState("club_wide");
  const [columns, setColumns] = useState([]);
  const [sprintWeeks, setSprintWeeks] = useState(2);
  const [labels, setLabels] = useState([]);
  const [newLabel, setNewLabel] = useState("");
  const [notifyChannel, setNotifyChannel] = useState(true);

  const [addUserId, setAddUserId] = useState("");
  const [addRole, setAddRole] = useState("contributor");

  const hydrate = useCallback((p) => {
    setProject(p);
    setName(p.name || "");
    setDescription(p.description || "");
    setRepoUrl(p.repo_url || "");
    setVisibility(p.visibility || "club_wide");
    setColumns(p.board_columns || []);
    setSprintWeeks(p.default_sprint_weeks || 2);
    setLabels((p.labels || []).map((l) => l.name));
    setNotifyChannel(Boolean(p.notify_sprint_channel));
  }, []);

  const loadProject = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setForbidden(false);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/projects/${projectId}`);
      if (!data.project.can_manage_settings) {
        setForbidden(true);
        return;
      }
      hydrate(data.project);
      setEligibleUsers(data.eligible_users || []);
    } catch (err) {
      if (err.status === 404) setNotFound(true);
      else if (err.status === 403) setForbidden(true);
      else setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [projectId, hydrate]);

  useEffect(() => {
    loadProject();
  }, [loadProject]);

  if (notFound) return <NotFoundPage />;
  if (forbidden) return <AccessDeniedPage />;

  async function saveSettings(patchBody, msg = "Project settings saved.") {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await apiFetch(`/api/v1/projects/${projectId}/settings`, {
        method: "PATCH",
        body: JSON.stringify(patchBody),
      });
      hydrate(data.project);
      setNotice(msg);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMember(e) {
    e.preventDefault();
    if (!addUserId) return;
    setError("");
    setNotice("");
    try {
      const data = await apiFetch(`/api/v1/projects/${projectId}/members`, {
        method: "POST",
        body: JSON.stringify({ user_id: Number(addUserId), project_role: addRole }),
      });
      hydrate(data.project);
      setAddUserId("");
      setNotice("Member added to project.");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRoleChange(memberUserId, newRole) {
    setError("");
    setNotice("");
    try {
      const data = await apiFetch(`/api/v1/projects/${projectId}/members/${memberUserId}`, {
        method: "PATCH",
        body: JSON.stringify({ project_role: newRole }),
      });
      hydrate(data.project);
      setNotice("Project member role updated.");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRemoveMember(memberUserId) {
    setError("");
    setNotice("");
    try {
      const data = await apiFetch(`/api/v1/projects/${projectId}/members/${memberUserId}`, {
        method: "DELETE",
      });
      hydrate(data.project);
      setNotice("Member removed from project.");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteProject() {
    if (!window.confirm(`Permanently delete ${project.key} (${project.name})?`)) return;
    setError("");
    try {
      await apiFetch(`/api/v1/admin/projects/${projectId}`, { method: "DELETE" });
      navigate("/admin/projects");
    } catch (err) {
      setError(err.message);
    }
  }

  const leadCount = (project?.members || []).filter((m) => m.project_role === "project_lead").length;
  const unaddedUsers = eligibleUsers.filter(
    (u) => !(project?.members || []).some((m) => m.user_id === u.id)
  );

  return (
    <AppShell breadcrumb={project ? `Projects / ${project.name} / Settings` : "Project Settings"}>
      {loading || !project ? (
        <div className="bg-surface border border-border-subtle rounded p-8 text-center text-muted-text">
          Loading project settings...
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 border-b border-border-subtle">
            <div className="flex items-center gap-3">
              <span className="font-mono text-label-sm px-2 py-0.5 rounded-sm bg-foss-green-tint text-near-black">
                {project.key}
              </span>
              <h1 className="font-headline text-headline-lg text-on-surface">{project.name}</h1>
            </div>
            <nav className="flex items-center gap-6">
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
              <Link
                to={`/projects/${project.id}/backlog`}
                className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
              >
                Backlog
              </Link>
              <Link
                to={`/sprints?project_id=${project.id}`}
                className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
              >
                Sprints
              </Link>
              <span className="py-3 border-b-2 border-foss-green font-label text-label-lg text-on-surface">
                Settings
              </span>
            </nav>
          </div>

          {error && (
            <div role="alert" className="px-4 py-3 rounded-sm bg-status-red-tint border border-status-red text-body-md text-status-red">
              {error}
            </div>
          )}
          {notice && (
            <div className="px-4 py-3 rounded-sm bg-foss-green-tint border border-foss-green text-body-md text-near-black">
              {notice}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <nav aria-label="Project settings categories" className="lg:col-span-3 bg-surface border border-border-subtle rounded p-2 flex flex-col gap-1">
              {SUB_NAVS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full px-3 py-2 rounded-sm text-left font-label text-label-lg ${
                    section === item.id
                      ? "bg-foss-green-tint text-near-black"
                      : item.id === "danger"
                        ? "text-status-red hover:bg-status-red-tint"
                        : "text-body-text hover:bg-page-bg"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="lg:col-span-9 flex flex-col gap-6">
              {section === "general" && (
                <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
                  <h2 className="font-headline text-headline-md text-on-surface">General</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="ps-name" className="font-label text-label-lg text-on-surface">
                        Project name
                      </label>
                      <input
                        id="ps-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="px-3 py-2 rounded-sm border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="ps-key" className="font-label text-label-lg text-on-surface">
                        Project key (immutable)
                      </label>
                      <input
                        id="ps-key"
                        type="text"
                        disabled
                        value={project.key}
                        className="px-3 py-2 rounded-sm bg-page-bg border border-border-subtle font-mono text-body-md text-muted-text"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="ps-desc" className="font-label text-label-lg text-on-surface">
                      Description
                    </label>
                    <textarea
                      id="ps-desc"
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="px-3 py-2 rounded-sm border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="ps-repo" className="font-label text-label-lg text-on-surface">
                        Repository URL
                      </label>
                      <input
                        id="ps-repo"
                        type="url"
                        value={repoUrl}
                        onChange={(e) => setRepoUrl(e.target.value)}
                        className="px-3 py-2 rounded-sm border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="ps-vis" className="font-label text-label-lg text-on-surface">
                        Visibility
                      </label>
                      <select
                        id="ps-vis"
                        value={visibility}
                        onChange={(e) => setVisibility(e.target.value)}
                        className="px-3 py-2 rounded-sm border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                      >
                        <option value="club_wide">Club-wide</option>
                        <option value="invite_only">Invite only</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        saveSettings({ name, description, repo_url: repoUrl || null, visibility })
                      }
                      className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
                    >
                      {saving ? "Saving..." : "Save changes"}
                    </button>
                  </div>
                </section>
              )}

              {section === "members" && (
                <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline text-headline-md text-on-surface">
                      Project members ({project.members_count})
                    </h2>
                  </div>

                  {unaddedUsers.length > 0 && (
                    <form onSubmit={handleAddMember} className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Add project member"
                        value={addUserId}
                        onChange={(e) => setAddUserId(e.target.value)}
                        className="flex-1 min-w-[200px] px-3 py-2 rounded-sm border border-border-subtle text-body-sm"
                      >
                        <option value="">Select a club member...</option>
                        {unaddedUsers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name} ({u.email})
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Role for new member"
                        value={addRole}
                        onChange={(e) => setAddRole(e.target.value)}
                        className="px-3 py-2 rounded-sm border border-border-subtle text-body-sm"
                      >
                        <option value="contributor">Contributor</option>
                        <option value="maintainer">Maintainer</option>
                        <option value="project_lead">Project Lead</option>
                      </select>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-sm hover:bg-foss-green-hover"
                      >
                        Add member
                      </button>
                    </form>
                  )}

                  <ul className="divide-y divide-border-subtle border border-border-subtle rounded-sm">
                    {(project.members || []).map((m) => {
                      const isLastLead = m.project_role === "project_lead" && leadCount <= 1;
                      return (
                        <li key={m.user_id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="font-label text-label-lg text-on-surface">{m.full_name}</p>
                            <p className="font-body text-body-sm text-muted-text">{m.email}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Role for ${m.full_name}`}
                              value={m.project_role}
                              disabled={isLastLead}
                              onChange={(e) => handleRoleChange(m.user_id, e.target.value)}
                              className="px-2.5 py-1.5 rounded-sm border border-border-subtle text-body-sm disabled:bg-page-bg disabled:text-muted-text"
                            >
                              <option value="project_lead">Project Lead</option>
                              <option value="maintainer">Maintainer</option>
                              <option value="contributor">Contributor</option>
                            </select>
                            <button
                              type="button"
                              disabled={isLastLead}
                              onClick={() => handleRemoveMember(m.user_id)}
                              className="px-2.5 py-1.5 rounded-sm border border-border-subtle text-status-red text-body-sm hover:bg-status-red-tint disabled:opacity-40"
                            >
                              Remove
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {section === "workflow" && (
                <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
                  <h2 className="font-headline text-headline-md text-on-surface">Workflow</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                    {columns.map((col, idx) => (
                      <input
                        key={idx}
                        type="text"
                        value={col}
                        onChange={(e) =>
                          setColumns((prev) => prev.map((c, i) => (i === idx ? e.target.value : c)))
                        }
                        className="px-2.5 py-1.5 rounded-sm border border-border-subtle text-body-sm"
                      />
                    ))}
                  </div>
                  <div className="flex flex-col gap-1.5 max-w-xs">
                    <label htmlFor="ps-sprint" className="font-label text-label-lg text-on-surface">
                      Default sprint length
                    </label>
                    <select
                      id="ps-sprint"
                      value={sprintWeeks}
                      onChange={(e) => setSprintWeeks(Number(e.target.value))}
                      className="px-3 py-2 rounded-sm border border-border-subtle text-body-md"
                    >
                      <option value={1}>1 week</option>
                      <option value={2}>2 weeks</option>
                      <option value={3}>3 weeks</option>
                      <option value={4}>4 weeks</option>
                    </select>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        saveSettings({ board_columns: columns, default_sprint_weeks: sprintWeeks })
                      }
                      className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover"
                    >
                      Save workflow
                    </button>
                  </div>
                </section>
              )}

              {section === "labels" && (
                <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
                  <h2 className="font-headline text-headline-md text-on-surface">Labels</h2>
                  <div className="flex flex-wrap gap-2">
                    {labels.map((lbl) => (
                      <span
                        key={lbl}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-foss-green-tint text-near-black font-label text-label-sm"
                      >
                        {lbl}
                        <button
                          type="button"
                          onClick={() => setLabels((prev) => prev.filter((x) => x !== lbl))}
                          className="hover:text-status-red"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 max-w-sm">
                    <input
                      type="text"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="Add label..."
                      className="flex-1 px-3 py-2 rounded-sm border border-border-subtle text-body-md"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const c = newLabel.trim();
                        if (c && !labels.includes(c)) setLabels((prev) => [...prev, c]);
                        setNewLabel("");
                      }}
                      className="px-3.5 py-2 rounded-sm border border-near-black font-label text-label-sm"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => saveSettings({ labels })}
                      className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover"
                    >
                      Save labels
                    </button>
                  </div>
                </section>
              )}

              {section === "notifications" && (
                <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
                  <h2 className="font-headline text-headline-md text-on-surface">
                    Project notifications
                  </h2>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={notifyChannel}
                      onChange={(e) => setNotifyChannel(e.target.checked)}
                      className="rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                    />
                    <span className="font-body text-body-md text-on-surface">
                      Notify project members when a sprint starts or closes
                    </span>
                  </label>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => saveSettings({ notify_sprint_channel: notifyChannel })}
                      className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover"
                    >
                      Save preferences
                    </button>
                  </div>
                </section>
              )}

              {section === "danger" && (
                <section className="bg-surface border border-status-red rounded p-6 flex flex-col gap-4">
                  <h2 className="font-headline text-headline-md text-status-red">Danger zone</h2>
                  <p className="font-body text-body-md text-muted-text">
                    Archiving hides the project from active work. Deleting permanently removes the project and is restricted to Club Admins.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {project.status !== "archived" && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => saveSettings({ status: "archived" }, "Project archived.")}
                        className="px-4 py-2 rounded-sm border border-status-amber text-near-black font-label text-label-sm hover:bg-status-amber-tint"
                      >
                        Archive project
                      </button>
                    )}
                    {user?.role === "club_admin" && (
                      <button
                        type="button"
                        onClick={handleDeleteProject}
                        className="px-4 py-2 rounded-sm bg-status-red text-on-dark font-label text-label-sm"
                      >
                        Delete project
                      </button>
                    )}
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
