import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

function getInitials(name = "") {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("") || "?"
  );
}

function safeExternalUrl(url) {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function projectRoleLabel(role) {
  switch (role) {
    case "project_lead":
      return "Project Lead";
    case "maintainer":
      return "Maintainer";
    default:
      return "Contributor";
  }
}

export default function MemberProfilePage() {
  const { memberId } = useParams();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("overview");

  const loadProfile = useCallback(async () => {
    setError("");
    try {
      const data = await apiFetch(`/api/v1/team/${memberId}`);
      setProfile(data);
      setNotFound(false);
    } catch (err) {
      if (err.status === 404) {
        setNotFound(true);
      } else {
        setError(err.message || "Could not load member profile.");
      }
    } finally {
      setLoading(false);
    }
  }, [memberId]);

  useEffect(() => {
    setLoading(true);
    setActiveTab("overview");
    loadProfile();
  }, [loadProfile]);

  if (notFound) {
    return <NotFoundPage />;
  }

  const member = profile?.member;
  const visibleProjects = profile?.projects || [];
  const contributions = profile?.contributions || {
    completed_count: 0,
    completed_points: 0,
    active_assigned_count: 0,
    recent_completed: [],
  };

  const githubHref =
    safeExternalUrl(member?.github_url) ||
    (member?.github_username
      ? `https://github.com/${encodeURIComponent(member.github_username.replace(/^@/, ""))}`
      : null);
  const linkedinHref = safeExternalUrl(member?.linkedin_url);

  return (
    <AppShell breadcrumb={member?.full_name || "Member Profile"}>
      <div className="max-w-5xl mx-auto space-y-6">
        <Link
          to="/team"
          className="inline-flex items-center gap-1.5 text-label-sm font-label text-muted-text hover:text-on-surface"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            arrow_back
          </span>
          Back to Team Directory
        </Link>

        {error && (
          <div className="p-3 rounded-sm bg-status-red-tint border border-status-red/30 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {loading ? (
          <div className="bg-surface border border-border-subtle rounded-md p-6 space-y-4 animate-pulse">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-full bg-skeleton-base" />
              <div className="space-y-2 flex-1">
                <div className="h-5 w-48 bg-skeleton-base rounded-sm" />
                <div className="h-4 w-72 bg-skeleton-shimmer rounded-sm" />
              </div>
            </div>
          </div>
        ) : member ? (
          <>
            <div className="bg-surface border border-border-subtle rounded-md p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-16 h-16 rounded-full bg-near-black text-on-dark flex items-center justify-center font-headline text-headline-md shrink-0">
                  {getInitials(member.full_name)}
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-headline text-headline-lg text-on-surface">
                      {member.full_name}
                    </h1>
                    <span
                      className={`px-2 py-0.5 rounded-full font-label text-[11px] border ${
                        member.role_name === "club_admin"
                          ? "bg-near-black text-on-dark border-near-black"
                          : "bg-page-bg text-body-text border-border-subtle"
                      }`}
                    >
                      {member.role_display_name}
                    </span>
                    {member.status !== "active" && (
                      <span className="px-2 py-0.5 rounded-full font-label text-[11px] border bg-status-amber-tint text-status-amber border-status-amber/30 capitalize">
                        {member.status}
                      </span>
                    )}
                  </div>

                  <p className="font-body text-body-sm text-muted-text">
                    {member.club_title ? `${member.club_title} · ` : ""}
                    <span className="font-mono text-[12px]">{member.public_id}</span>
                  </p>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-body-sm">
                    <a
                      href={`mailto:${member.email}`}
                      className="inline-flex items-center gap-1 text-body-text hover:text-foss-green-hover"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        mail
                      </span>
                      {member.email}
                    </a>
                    {githubHref && (
                      <a
                        href={githubHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-body-text hover:text-foss-green-hover"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          code
                        </span>
                        GitHub
                      </a>
                    )}
                    {linkedinHref && (
                      <a
                        href={linkedinHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-body-text hover:text-foss-green-hover"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          link
                        </span>
                        LinkedIn
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {member.can_send_ticket && (
                <Link
                  to={`/tickets/new?to=${member.id}`}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-sm bg-foss-green hover:bg-foss-green-hover text-on-dark font-label text-label-sm transition-colors duration-state-change shrink-0"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    confirmation_number
                  </span>
                  Send ticket
                </Link>
              )}
            </div>

            <div className="flex items-center gap-2 border-b border-border-subtle">
              {[
                { key: "overview", label: "Overview" },
                { key: "projects", label: `Projects (${visibleProjects.length})` },
                { key: "contributions", label: `Contributions (${contributions.completed_count})` },
              ].map((tab) => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`px-3.5 py-2.5 text-label-sm font-label border-b-2 transition-colors duration-state-change ${
                      isActive
                        ? "border-foss-green text-on-surface"
                        : "border-transparent text-muted-text hover:text-on-surface"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {activeTab === "overview" && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                  <div className="bg-surface border border-border-subtle rounded-md p-5 space-y-3">
                    <h2 className="font-title text-title-md text-on-surface">About</h2>
                    <p className="font-body text-body-md text-body-text whitespace-pre-line">
                      {member.bio || "No bio added yet."}
                    </p>
                  </div>

                  <div className="bg-surface border border-border-subtle rounded-md p-5 space-y-3">
                    <h2 className="font-title text-title-md text-on-surface">Skills & Tags</h2>
                    {(member.skills || []).length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {member.skills.map((skill) => (
                          <span
                            key={skill}
                            className="px-2.5 py-1 rounded-sm bg-page-bg border border-border-subtle font-mono text-[12px] text-on-surface"
                          >
                            {skill}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="font-body text-body-sm text-muted-text">
                        No skills listed yet.
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="bg-surface border border-border-subtle rounded-md p-5 space-y-3">
                    <h2 className="font-title text-title-md text-on-surface">
                      Visible Summary
                    </h2>
                    <div className="space-y-2.5 text-body-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-text">Visible Projects</span>
                        <span className="font-mono text-on-surface">{visibleProjects.length}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-text">Completed Tasks</span>
                        <span className="font-mono text-on-surface">
                          {contributions.completed_count}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-text">Story Points Delivered</span>
                        <span className="font-mono text-on-surface">
                          {contributions.completed_points}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-text">Active Assigned</span>
                        <span className="font-mono text-on-surface">
                          {contributions.active_assigned_count}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "projects" && (
              <div className="bg-surface border border-border-subtle rounded-md overflow-hidden">
                {visibleProjects.length === 0 ? (
                  <div className="p-10 text-center text-body-sm text-muted-text">
                    No visible projects to display.
                  </div>
                ) : (
                  <div className="divide-y divide-border-subtle">
                    {visibleProjects.map((proj) => (
                      <Link
                        key={proj.id}
                        to={`/projects/${proj.id}`}
                        className="p-4 flex items-center justify-between gap-4 hover:bg-page-bg transition-colors duration-state-change"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[12px] px-1.5 py-0.5 rounded-sm bg-page-bg border border-border-subtle text-on-surface">
                              {proj.key}
                            </span>
                            <span className="font-title text-title-md text-on-surface truncate">
                              {proj.name}
                            </span>
                          </div>
                          {proj.specialty_label && (
                            <p className="font-body text-body-sm text-muted-text mt-1">
                              {proj.specialty_label}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="px-2 py-0.5 rounded-full bg-foss-green-tint text-foss-green-hover font-label text-[11px]">
                            {projectRoleLabel(proj.project_role)}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-page-bg border border-border-subtle text-muted-text font-label text-[11px] capitalize">
                            {proj.visibility.replace("_", " ")}
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "contributions" && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-surface border border-border-subtle rounded-md p-4">
                    <div className="font-label text-label-sm text-muted-text">
                      Completed Tasks
                    </div>
                    <div className="font-headline text-headline-lg text-on-surface mt-1">
                      {contributions.completed_count}
                    </div>
                  </div>
                  <div className="bg-surface border border-border-subtle rounded-md p-4">
                    <div className="font-label text-label-sm text-muted-text">
                      Story Points
                    </div>
                    <div className="font-headline text-headline-lg text-on-surface mt-1">
                      {contributions.completed_points}
                    </div>
                  </div>
                  <div className="bg-surface border border-border-subtle rounded-md p-4">
                    <div className="font-label text-label-sm text-muted-text">
                      Active Assigned
                    </div>
                    <div className="font-headline text-headline-lg text-on-surface mt-1">
                      {contributions.active_assigned_count}
                    </div>
                  </div>
                </div>

                <div className="bg-surface border border-border-subtle rounded-md overflow-hidden">
                  <div className="px-4 py-3 border-b border-border-subtle">
                    <h2 className="font-title text-title-md text-on-surface">
                      Completed Tasks (Visible Projects)
                    </h2>
                  </div>
                  {(contributions.recent_completed || []).length === 0 ? (
                    <div className="p-10 text-center text-body-sm text-muted-text">
                      No completed tasks visible to you yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-border-subtle">
                      {contributions.recent_completed.map((task) => (
                        <Link
                          key={task.id}
                          to={`/projects/${task.project_id}/board?task=${task.id}`}
                          className="p-4 flex items-center justify-between gap-4 hover:bg-page-bg transition-colors duration-state-change"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[12px] text-foss-green-hover">
                                {task.task_key}
                              </span>
                              <span className="font-body text-body-md text-on-surface truncate">
                                {task.title}
                              </span>
                            </div>
                            <div className="text-[12px] text-muted-text mt-0.5">
                              {task.project_key} · {task.project_name}
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0 font-mono text-[12px] text-muted-text">
                            {task.story_points != null && <span>{task.story_points} pts</span>}
                            {task.completed_at && (
                              <span>
                                {new Date(task.completed_at).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
