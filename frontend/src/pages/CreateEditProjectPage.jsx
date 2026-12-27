import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const DEFAULT_COLUMNS = ["Backlog", "To Do", "In Progress", "In Review", "Done"];

export default function CreateEditProjectPage() {
  const { projectId } = useParams();
  const isEdit = Boolean(projectId);
  const navigate = useNavigate();

  const [eligibleUsers, setEligibleUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [licenseSpdx, setLicenseSpdx] = useState("MIT");
  const [techStackText, setTechStackText] = useState("");
  const [visibility, setVisibility] = useState("club_wide");
  const [leadId, setLeadId] = useState("");
  const [members, setMembers] = useState([]);
  const [addMemberId, setAddMemberId] = useState("");
  const [addMemberRole, setAddMemberRole] = useState("contributor");
  const [columns, setColumns] = useState(DEFAULT_COLUMNS);
  const [sprintWeeks, setSprintWeeks] = useState(2);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError("");
      try {
        const listData = await apiFetch("/api/v1/admin/projects?archive_status=all");
        const users = listData.eligible_users || [];
        setEligibleUsers(users);

        if (isEdit) {
          const detail = await apiFetch(`/api/v1/admin/projects/${projectId}`);
          const p = detail.project;
          setName(p.name || "");
          setKey(p.key || "");
          setDescription(p.description || "");
          setRepoUrl(p.repo_url || "");
          setLicenseSpdx(p.license_spdx || "");
          setTechStackText((p.tech_stack || []).join(", "));
          setVisibility(p.visibility || "club_wide");
          setLeadId(p.lead_id ? String(p.lead_id) : "");
          setMembers(
            (p.members || []).map((m) => ({
              user_id: m.user_id,
              full_name: m.full_name,
              email: m.email,
              project_role: m.project_role,
            }))
          );
          setColumns(p.board_columns?.length ? p.board_columns : DEFAULT_COLUMNS);
          setSprintWeeks(p.default_sprint_weeks || 2);
        } else if (users.length > 0) {
          setLeadId(String(users[0].id));
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [isEdit, projectId]);

  function handleAddMember() {
    if (!addMemberId) return;
    const uid = Number(addMemberId);
    if (members.some((m) => m.user_id === uid) || Number(leadId) === uid) return;
    const u = eligibleUsers.find((x) => x.id === uid);
    if (!u) return;
    setMembers((prev) => [
      ...prev,
      { user_id: u.id, full_name: u.full_name, email: u.email, project_role: addMemberRole },
    ]);
    setAddMemberId("");
  }

  function handleColumnChange(idx, val) {
    setColumns((prev) => prev.map((c, i) => (i === idx ? val : c)));
  }

  async function handleSubmit(statusChoice) {
    setError("");
    setSubmitting(true);
    const techStack = techStackText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (isEdit) {
        const finalMembers = [...members];
        const leadUid = Number(leadId);
        if (leadUid && !finalMembers.some((m) => m.user_id === leadUid)) {
          finalMembers.unshift({ user_id: leadUid, project_role: "project_lead" });
        } else {
          finalMembers.forEach((m) => {
            if (m.user_id === leadUid) m.project_role = "project_lead";
          });
        }
        await apiFetch(`/api/v1/admin/projects/${projectId}`, {
          method: "PATCH",
          body: JSON.stringify({
            name,
            description,
            repo_url: repoUrl || null,
            license_spdx: licenseSpdx || null,
            tech_stack: techStack,
            visibility,
            board_columns: columns,
            default_sprint_weeks: sprintWeeks,
            lead_id: leadUid || null,
            members: finalMembers.map((m) => ({
              user_id: m.user_id,
              project_role: m.project_role,
            })),
          }),
        });
      } else {
        await apiFetch("/api/v1/admin/projects", {
          method: "POST",
          body: JSON.stringify({
            key,
            name,
            description,
            repo_url: repoUrl || null,
            license_spdx: licenseSpdx || null,
            tech_stack: techStack,
            visibility,
            board_columns: columns,
            default_sprint_weeks: sprintWeeks,
            status: statusChoice,
            lead_id: Number(leadId),
            members: members.map((m) => ({
              user_id: m.user_id,
              project_role: m.project_role,
            })),
          }),
        });
      }
      navigate("/admin/projects");
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  // A suspended lead is not an eligible user, but must still show as the current selection
  const inactiveLead = members.find(
    (m) => m.user_id === Number(leadId) && !eligibleUsers.some((u) => u.id === m.user_id)
  );

  const unaddedUsers = eligibleUsers.filter(
    (u) => u.id !== Number(leadId) && !members.some((m) => m.user_id === u.id)
  );

  return (
    <AppShell breadcrumb={`Admin / ${isEdit ? "Edit Project" : "Create Project"}`}>
      <div className="flex flex-col gap-2">
        <Link
          to="/admin/projects"
          className="inline-flex items-center gap-1.5 font-label text-label-sm text-muted-text hover:text-on-surface w-fit"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            arrow_back
          </span>
          All Projects
        </Link>
        <h1 className="font-headline text-headline-lg text-on-surface">
          {isEdit ? `Edit ${key}` : "Create project"}
        </h1>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-sm bg-status-red-tint border border-status-red text-body-md text-status-red">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-surface border border-border-subtle rounded p-8 text-center text-muted-text">
          Loading...
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit("active");
          }}
          className="flex flex-col gap-6 max-w-3xl"
        >
          {/* 1. Basics */}
          <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
            <h2 className="font-headline text-headline-md text-on-surface border-b border-border-subtle pb-3">
              1. Basics
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="proj-name" className="font-label text-label-lg text-on-surface">
                  Project name
                </label>
                <input
                  id="proj-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Campus Timetable API"
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="proj-key" className="font-label text-label-lg text-on-surface">
                  Project key {isEdit && <span className="text-body-sm text-muted-text">(immutable)</span>}
                </label>
                <input
                  id="proj-key"
                  type="text"
                  required
                  disabled={isEdit}
                  value={key}
                  onChange={(e) => setKey(e.target.value.toUpperCase())}
                  placeholder="FOSS"
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle font-mono text-body-md uppercase focus:outline-none focus:border-foss-green disabled:bg-page-bg disabled:text-muted-text"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="proj-desc" className="font-label text-label-lg text-on-surface">
                Description
              </label>
              <textarea
                id="proj-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What does this project build and who maintains it?"
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="proj-repo" className="font-label text-label-lg text-on-surface">
                  Repository URL
                </label>
                <input
                  id="proj-repo"
                  type="url"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/fossclub/..."
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="proj-visibility" className="font-label text-label-lg text-on-surface">
                  Visibility
                </label>
                <select
                  id="proj-visibility"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value)}
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                >
                  <option value="club_wide">Club-wide (all members can view)</option>
                  <option value="invite_only">Invite only (project members only)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="proj-license" className="font-label text-label-lg text-on-surface">
                  License
                </label>
                <input
                  id="proj-license"
                  type="text"
                  value={licenseSpdx}
                  onChange={(e) => setLicenseSpdx(e.target.value)}
                  placeholder="MIT, GPL-3.0, Apache-2.0"
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="proj-stack" className="font-label text-label-lg text-on-surface">
                  Tech stack (comma-separated)
                </label>
                <input
                  id="proj-stack"
                  type="text"
                  value={techStackText}
                  onChange={(e) => setTechStackText(e.target.value)}
                  placeholder="Python, FastAPI, React"
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
                />
              </div>
            </div>
          </section>

          {/* 2. Team */}
          <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
            <h2 className="font-headline text-headline-md text-on-surface border-b border-border-subtle pb-3">
              2. Team
            </h2>
            <div className="flex flex-col gap-1.5 max-w-sm">
              <label htmlFor="proj-lead" className="font-label text-label-lg text-on-surface">
                Project lead
              </label>
              <select
                id="proj-lead"
                required
                value={leadId}
                onChange={(e) => setLeadId(e.target.value)}
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
              >
                {inactiveLead && (
                  <option value={inactiveLead.user_id}>
                    {inactiveLead.full_name} ({inactiveLead.email}) - not active
                  </option>
                )}
                {eligibleUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({u.email})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <span className="font-label text-label-lg text-on-surface">Project members</span>
              {members.filter((m) => m.user_id !== Number(leadId)).length > 0 && (
                <ul className="divide-y divide-border-subtle border border-border-subtle rounded-sm">
                  {members
                    .filter((m) => m.user_id !== Number(leadId))
                    .map((m) => (
                      <li key={m.user_id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <span className="font-body text-body-md text-on-surface">
                          {m.full_name} <span className="text-muted-text text-body-sm">({m.email})</span>
                        </span>
                        <div className="flex items-center gap-2">
                          <select
                            value={m.project_role}
                            onChange={(e) =>
                              setMembers((prev) =>
                                prev.map((x) =>
                                  x.user_id === m.user_id ? { ...x, project_role: e.target.value } : x
                                )
                              )
                            }
                            className="px-2 py-1 rounded-sm border border-border-subtle text-body-sm"
                          >
                            <option value="maintainer">Maintainer</option>
                            <option value="contributor">Contributor</option>
                            <option value="project_lead">Project Lead</option>
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setMembers((prev) => prev.filter((x) => x.user_id !== m.user_id))
                            }
                            className="text-muted-text hover:text-status-red text-body-sm"
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    ))}
                </ul>
              )}

              {unaddedUsers.length > 0 && (
                <div className="flex items-center gap-2 max-w-lg">
                  <select
                    value={addMemberId}
                    onChange={(e) => setAddMemberId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-sm border border-border-subtle text-body-sm"
                  >
                    <option value="">Select a member to add...</option>
                    {unaddedUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.email})
                      </option>
                    ))}
                  </select>
                  <select
                    value={addMemberRole}
                    onChange={(e) => setAddMemberRole(e.target.value)}
                    className="px-3 py-2 rounded-sm border border-border-subtle text-body-sm"
                  >
                    <option value="contributor">Contributor</option>
                    <option value="maintainer">Maintainer</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddMember}
                    className="px-3.5 py-2 rounded-sm border border-near-black font-label text-label-sm hover:bg-page-bg"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* 3. Workflow */}
          <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
            <h2 className="font-headline text-headline-md text-on-surface border-b border-border-subtle pb-3">
              3. Workflow
            </h2>
            <div className="flex flex-col gap-2">
              <span className="font-label text-label-lg text-on-surface">Board columns</span>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                {columns.map((col, idx) => (
                  <input
                    key={idx}
                    type="text"
                    aria-label={`Column ${idx + 1}`}
                    value={col}
                    onChange={(e) => handleColumnChange(idx, e.target.value)}
                    className="px-2.5 py-1.5 rounded-sm bg-surface border border-border-subtle text-body-sm focus:outline-none focus:border-foss-green"
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 max-w-xs">
              <label htmlFor="proj-sprint-len" className="font-label text-label-lg text-on-surface">
                Default sprint length
              </label>
              <select
                id="proj-sprint-len"
                value={sprintWeeks}
                onChange={(e) => setSprintWeeks(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md focus:outline-none focus:border-foss-green"
              >
                <option value={1}>1 week</option>
                <option value={2}>2 weeks</option>
                <option value={3}>3 weeks</option>
                <option value={4}>4 weeks</option>
              </select>
            </div>
          </section>

          <div className="flex items-center justify-end gap-3">
            <Link
              to="/admin/projects"
              className="px-4 py-2 rounded-sm bg-surface text-on-surface border border-border-subtle font-label text-label-lg hover:bg-page-bg"
            >
              Cancel
            </Link>
            {!isEdit && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit("draft")}
                className="px-4 py-2 rounded-sm bg-surface text-on-surface border border-near-black font-label text-label-lg hover:bg-page-bg disabled:opacity-60"
              >
                Save as draft
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
            >
              {submitting ? "Saving..." : isEdit ? "Save changes" : "Create project"}
            </button>
          </div>
        </form>
      )}
    </AppShell>
  );
}
