import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import StatCard from "../components/StatCard.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

const ROLE_LABELS = {
  project_lead: "Project Lead",
  maintainer: "Maintainer",
  contributor: "Contributor",
};

function getInitials(name = "") {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("") || "FC";
}

export default function ProjectOverviewPage() {
  const { projectId } = useParams();
  const [project, setProject] = useState(null);
  const [tab, setTab] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");

  const loadProject = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/projects/${projectId}`);
      setProject(data.project);
    } catch (err) {
      if (err.status === 404) {
        setNotFound(true);
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadProject();
  }, [loadProject]);

  if (notFound) {
    return <NotFoundPage />;
  }

  return (
    <AppShell breadcrumb={project ? `Projects / ${project.name}` : "Projects"}>
      {error && (
        <div role="alert" className="px-4 py-3 rounded-sm bg-status-red-tint border border-status-red text-body-md text-status-red">
          {error}
        </div>
      )}

      {loading || !project ? (
        <div className="bg-surface border border-border-subtle rounded p-8 text-center text-muted-text">
          Loading project...
        </div>
      ) : (
        <>
          {/* Project Header + Tabs */}
          <div className="bg-surface border border-border-subtle rounded px-6 pt-6 flex flex-col gap-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="font-mono text-mono-sm px-2 py-0.5 rounded-sm bg-foss-green-tint text-near-black">
                    {project.key}
                  </span>
                  <h1 className="font-headline text-headline-lg text-on-surface">
                    {project.name}
                  </h1>
                  <StatusBadge
                    label={project.status}
                    variant={project.status === "active" ? "green" : "neutral"}
                  />
                  <StatusBadge
                    label={project.visibility === "invite_only" ? "Invite only" : "Club-wide"}
                    variant={project.visibility === "invite_only" ? "amber" : "blue"}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-near-black text-on-dark font-label text-[11px] flex items-center justify-center">
                    {getInitials(project.lead_name)}
                  </span>
                  <span className="font-body text-body-sm text-muted-text">
                    Lead: <strong className="font-medium text-on-surface">{project.lead_name}</strong>
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {project.repo_url && (
                  <a
                    href={project.repo_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-sm bg-surface text-on-surface border border-on-surface hover:bg-page-bg font-label text-label-sm"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      code
                    </span>
                    Repository
                  </a>
                )}
                {project.can_manage_settings && (
                  <Link
                    to={`/projects/${project.id}/settings`}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-sm bg-foss-green text-on-dark hover:bg-foss-green-hover font-label text-label-sm"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      settings
                    </span>
                    Project Settings
                  </Link>
                )}
              </div>
            </div>

            <nav aria-label="Project sections" className="flex items-center gap-6 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => setTab("overview")}
                className={`py-3 border-b-2 font-label text-label-lg ${
                  tab === "overview"
                    ? "border-foss-green text-on-surface"
                    : "border-transparent text-muted-text hover:text-on-surface"
                }`}
              >
                Overview
              </button>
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
              <button
                type="button"
                onClick={() => setTab("members")}
                className={`py-3 border-b-2 font-label text-label-lg ${
                  tab === "members"
                    ? "border-foss-green text-on-surface"
                    : "border-transparent text-muted-text hover:text-on-surface"
                }`}
              >
                Members ({project.members_count})
              </button>
              {project.can_manage_settings && (
                <Link
                  to={`/projects/${project.id}/settings`}
                  className="py-3 border-b-2 border-transparent font-label text-label-lg text-muted-text hover:text-on-surface"
                >
                  Settings
                </Link>
              )}
            </nav>
          </div>

          {tab === "overview" && (
            <>
              <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                <StatCard label="Members" value={String(project.members_count)} icon="group" />
                <StatCard
                  label="Sprint Length"
                  value={`${project.default_sprint_weeks} wk${project.default_sprint_weeks === 1 ? "" : "s"}`}
                  icon="sprint"
                />
                <StatCard
                  label="Visibility"
                  value={project.visibility === "invite_only" ? "Invite only" : "Club-wide"}
                  icon="visibility"
                />
                <StatCard label="Board Columns" value={String(project.board_columns.length)} icon="view_kanban" />
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-8 flex flex-col gap-6">
                  <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
                    <h2 className="font-headline text-headline-md text-on-surface">Description</h2>
                    <p className="font-body text-body-md text-body-text">
                      {project.description || "No project description added yet."}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-2">
                      {project.license_spdx && (
                        <span className="font-mono text-mono-sm px-2.5 py-1 rounded bg-status-blue-tint text-near-black">
                          {project.license_spdx}
                        </span>
                      )}
                      {(project.tech_stack || []).map((t) => (
                        <span
                          key={t}
                          className="font-mono text-mono-sm px-2.5 py-1 rounded bg-page-bg border border-border-subtle text-body-text"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </section>

                  <section className="bg-surface border border-border-subtle rounded p-6 flex flex-col gap-3">
                    <h2 className="font-headline text-headline-md text-on-surface">Workflow Columns</h2>
                    <div className="flex flex-wrap gap-2">
                      {(project.board_columns || []).map((col) => (
                        <span
                          key={col}
                          className="px-3 py-1 rounded-sm bg-page-bg border border-border-subtle font-label text-label-sm text-on-surface"
                        >
                          {col}
                        </span>
                      ))}
                    </div>
                  </section>
                </div>

                <section className="lg:col-span-4 bg-surface border border-border-subtle rounded p-6 flex flex-col gap-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-headline text-headline-md text-on-surface">Members</h2>
                    <button
                      type="button"
                      onClick={() => setTab("members")}
                      className="font-label text-label-sm text-foss-green-hover hover:underline"
                    >
                      View all ({project.members_count})
                    </button>
                  </div>
                  <ul className="divide-y divide-border-subtle">
                    {(project.members || []).slice(0, 6).map((m) => (
                      <li key={m.user_id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-full bg-near-black text-on-dark font-label text-[11px] flex items-center justify-center shrink-0">
                            {getInitials(m.full_name)}
                          </span>
                          <span className="font-body text-body-sm text-on-surface truncate">
                            {m.full_name}
                          </span>
                        </div>
                        <span className="font-label text-[11px] text-muted-text shrink-0">
                          {ROLE_LABELS[m.project_role] || m.project_role}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </>
          )}

          {tab === "members" && (
            <section className="bg-surface border border-border-subtle rounded overflow-hidden">
              <div className="px-6 py-4 border-b border-border-subtle flex items-center justify-between">
                <h2 className="font-title text-title-md text-on-surface">Project Members</h2>
                {project.can_manage_settings && (
                  <Link
                    to={`/projects/${project.id}/settings`}
                    className="font-label text-label-sm text-foss-green-hover hover:underline"
                  >
                    Manage in Project Settings →
                  </Link>
                )}
              </div>
              <div className="w-full overflow-x-auto overscroll-x-contain">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-page-bg font-label text-label-sm text-muted-text">
                      <th className="px-6 py-3">Member</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-6 py-3">Project Role</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle font-body text-body-md">
                    {(project.members || []).map((m) => (
                      <tr key={m.user_id}>
                        <td className="px-6 py-3 flex items-center gap-3">
                          <span className="w-8 h-8 rounded-full bg-near-black text-on-dark font-label text-label-sm flex items-center justify-center shrink-0">
                            {getInitials(m.full_name)}
                          </span>
                          <div>
                            <span className="font-medium text-on-surface block">{m.full_name}</span>
                            <span className="font-mono text-[11px] text-muted-text">{m.public_id}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-text">{m.email}</td>
                        <td className="px-6 py-3">
                          <StatusBadge
                            label={ROLE_LABELS[m.project_role] || m.project_role}
                            variant={m.project_role === "project_lead" ? "green" : "neutral"}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </AppShell>
  );
}
