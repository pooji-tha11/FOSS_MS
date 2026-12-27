import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";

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

function statusPill(status) {
  if (status === "invited") {
    return "bg-status-amber-tint text-status-amber border-status-amber/30";
  }
  if (status === "suspended") {
    return "bg-status-red-tint text-status-red border-status-red/30";
  }
  return "bg-foss-green-tint text-foss-green-hover border-foss-green/30";
}

export default function TeamDirectoryPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === "club_admin";

  const [members, setMembers] = useState([]);
  const [skillOptions, setSkillOptions] = useState([]);
  const [projectOptions, setProjectOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [skillFilter, setSkillFilter] = useState("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");
  const [viewMode, setViewMode] = useState("grid");

  const loadDirectory = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      if (roleFilter !== "all") params.set("role", roleFilter);
      if (skillFilter !== "all") params.set("skill", skillFilter);
      if (projectFilter !== "all") params.set("project_id", projectFilter);
      if (isAdmin) params.set("status", statusFilter);

      const data = await apiFetch(`/api/v1/team?${params.toString()}`);
      setMembers(data.items || []);
      setSkillOptions(data.skills || []);
      setProjectOptions(data.projects || []);
    } catch (err) {
      setError(err.message || "Could not load team directory.");
    } finally {
      setLoading(false);
    }
  }, [searchQuery, roleFilter, skillFilter, projectFilter, statusFilter, isAdmin]);

  useEffect(() => {
    setLoading(true);
    loadDirectory();
  }, [loadDirectory]);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    roleFilter !== "all" ||
    skillFilter !== "all" ||
    projectFilter !== "all" ||
    (isAdmin && statusFilter !== "active");

  const resetFilters = () => {
    setSearchQuery("");
    setRoleFilter("all");
    setSkillFilter("all");
    setProjectFilter("all");
    setStatusFilter("active");
  };

  return (
    <AppShell breadcrumb="Team Directory">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-headline text-headline-lg text-on-surface">
                Team Directory
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-surface border border-border-subtle font-mono text-[11px] text-muted-text">
                {members.length}
              </span>
            </div>
            <p className="font-body text-body-sm text-muted-text mt-1">
              Browse FOSS Club members, inspect skills and contributions, or start a ticket directly.
            </p>
          </div>

          <div className="inline-flex items-center rounded-sm border border-border-subtle bg-surface p-0.5 self-start">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-sm text-label-sm font-label transition-colors duration-state-change ${
                viewMode === "grid"
                  ? "bg-near-black text-on-dark"
                  : "text-muted-text hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                grid_view
              </span>
              Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="List view"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-sm text-label-sm font-label transition-colors duration-state-change ${
                viewMode === "list"
                  ? "bg-near-black text-on-dark"
                  : "text-muted-text hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                view_list
              </span>
              List
            </button>
          </div>
        </div>

        <div className="bg-surface border border-border-subtle rounded-md p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-4 relative">
            <span
              className="material-symbols-outlined text-[18px] text-muted-text absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, skill, role title..."
              className="w-full h-9 pl-9 pr-3 rounded-sm border border-border-subtle bg-page-bg text-body-sm text-on-surface placeholder:text-muted-text focus:outline-none focus:border-foss-green"
            />
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full h-9 px-2.5 rounded-sm border border-border-subtle bg-surface text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
            >
              <option value="all">All roles</option>
              <option value="club_admin">Club Admin</option>
              <option value="member">Member</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filter by skill"
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value)}
              className="w-full h-9 px-2.5 rounded-sm border border-border-subtle bg-surface text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
            >
              <option value="all">All skills</option>
              {skillOptions.map((skill) => (
                <option key={skill} value={skill}>
                  {skill}
                </option>
              ))}
            </select>
          </div>

          <div className={isAdmin ? "lg:col-span-2" : "lg:col-span-3"}>
            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="w-full h-9 px-2.5 rounded-sm border border-border-subtle bg-surface text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
            >
              <option value="all">All projects</option>
              {projectOptions.map((proj) => (
                <option key={proj.id} value={String(proj.id)}>
                  {proj.key} · {proj.name}
                </option>
              ))}
            </select>
          </div>

          {isAdmin && (
            <div className="lg:col-span-2">
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full h-9 px-2.5 rounded-sm border border-border-subtle bg-surface text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
              >
                <option value="active">Active only</option>
                <option value="invited">Invited</option>
                <option value="suspended">Suspended</option>
                <option value="all">All statuses</option>
              </select>
            </div>
          )}

          {!isAdmin && hasActiveFilters && (
            <div className="lg:col-span-1 flex justify-end">
              <button
                type="button"
                onClick={resetFilters}
                className="text-label-sm font-label text-foss-green-hover hover:underline"
              >
                Reset
              </button>
            </div>
          )}
        </div>

        {isAdmin && hasActiveFilters && (
          <div className="flex justify-end -mt-3">
            <button
              type="button"
              onClick={resetFilters}
              className="text-label-sm font-label text-foss-green-hover hover:underline"
            >
              Reset filters
            </button>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-sm bg-status-red-tint border border-status-red/30 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <div
                key={idx}
                className="bg-surface border border-border-subtle rounded-md p-5 space-y-3 animate-pulse"
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full bg-skeleton-base" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-4 w-2/3 bg-skeleton-base rounded-sm" />
                    <div className="h-3 w-1/2 bg-skeleton-shimmer rounded-sm" />
                  </div>
                </div>
                <div className="h-3 w-full bg-skeleton-shimmer rounded-sm" />
              </div>
            ))}
          </div>
        ) : members.length === 0 ? (
          <div className="bg-surface border border-border-subtle rounded-md py-16 px-6 text-center">
            <span
              className="material-symbols-outlined text-[36px] text-muted-text"
              aria-hidden="true"
            >
              group_off
            </span>
            <h2 className="font-headline text-title-md text-on-surface mt-2">
              No matching members
            </h2>
            <p className="font-body text-body-sm text-muted-text mt-1">
              Try adjusting your search or clearing one of the directory filters.
            </p>
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {members.map((member) => (
              <div
                key={member.id}
                onClick={() => navigate(`/team/${member.id}`)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    navigate(`/team/${member.id}`);
                  }
                }}
                className="bg-surface border border-border-subtle rounded-md p-5 flex flex-col justify-between gap-4 hover:border-foss-green/60 hover:shadow-sm cursor-pointer transition-all duration-state-change"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-full bg-near-black text-on-dark flex items-center justify-center font-label text-label-sm shrink-0">
                        {getInitials(member.full_name)}
                      </div>
                      <div className="min-w-0">
                        <h2 className="font-title text-title-md text-on-surface truncate">
                          {member.full_name}
                        </h2>
                        <p className="font-body text-body-sm text-muted-text truncate">
                          {member.club_title || member.role_display_name}
                        </p>
                      </div>
                    </div>

                    <a
                      href={`mailto:${member.email}`}
                      onClick={(e) => e.stopPropagation()}
                      title={`Email ${member.full_name}`}
                      className="p-1.5 rounded-sm text-muted-text hover:text-on-surface hover:bg-page-bg shrink-0"
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        mail
                      </span>
                    </a>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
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
                      <span
                        className={`px-2 py-0.5 rounded-full font-label text-[11px] border capitalize ${statusPill(
                          member.status
                        )}`}
                      >
                        {member.status}
                      </span>
                    )}
                  </div>

                  {member.bio && (
                    <p className="font-body text-body-sm text-body-text line-clamp-2">
                      {member.bio}
                    </p>
                  )}

                  {(member.skills || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {member.skills.slice(0, 4).map((skill) => (
                        <span
                          key={skill}
                          className="px-2 py-0.5 rounded-sm bg-page-bg border border-border-subtle font-mono text-[11px] text-body-text"
                        >
                          {skill}
                        </span>
                      ))}
                      {member.skills.length > 4 && (
                        <span className="px-2 py-0.5 rounded-sm bg-page-bg font-mono text-[11px] text-muted-text">
                          +{member.skills.length - 4}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-border-subtle flex items-center justify-between text-label-sm font-label">
                  <span className="text-muted-text font-mono text-[11px]">
                    {member.public_id}
                  </span>
                  <div className="flex items-center gap-3">
                    {member.status === "active" && (
                      <Link
                        to={`/tickets/new?to=${member.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-foss-green-hover hover:underline"
                      >
                        Send ticket
                      </Link>
                    )}
                    <span className="text-on-surface">Profile →</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="bg-surface border border-border-subtle rounded-md overflow-hidden">
            <div className="w-full overflow-x-auto overscroll-x-contain">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-page-bg text-[12px] font-label text-muted-text">
                    <th className="py-2.5 px-4 font-medium">Member</th>
                    <th className="py-2.5 px-4 font-medium">Role</th>
                    <th className="py-2.5 px-4 font-medium">Skills</th>
                    {isAdmin && <th className="py-2.5 px-4 font-medium">Status</th>}
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-body-sm">
                  {members.map((member) => (
                    <tr
                      key={member.id}
                      onClick={() => navigate(`/team/${member.id}`)}
                      className="hover:bg-page-bg cursor-pointer transition-colors duration-state-change"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-near-black text-on-dark flex items-center justify-center font-label text-[11px] shrink-0">
                            {getInitials(member.full_name)}
                          </div>
                          <div>
                            <div className="font-label text-on-surface">{member.full_name}</div>
                            <div className="text-[12px] text-muted-text">{member.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-on-surface">{member.role_display_name}</div>
                        {member.club_title && (
                          <div className="text-[12px] text-muted-text">{member.club_title}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1">
                          {(member.skills || []).slice(0, 3).map((skill) => (
                            <span
                              key={skill}
                              className="px-1.5 py-0.5 rounded-sm bg-page-bg border border-border-subtle font-mono text-[11px] text-body-text"
                            >
                              {skill}
                            </span>
                          ))}
                          {(member.skills || []).length > 3 && (
                            <span className="text-[11px] font-mono text-muted-text">
                              +{member.skills.length - 3}
                            </span>
                          )}
                        </div>
                      </td>
                      {isAdmin && (
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-full font-label text-[11px] border capitalize ${statusPill(
                              member.status
                            )}`}
                          >
                            {member.status}
                          </span>
                        </td>
                      )}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {member.status === "active" && (
                          <Link
                            to={`/tickets/new?to=${member.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-label-sm font-label text-foss-green-hover hover:underline mr-3"
                          >
                            Send ticket
                          </Link>
                        )}
                        <span className="text-label-sm font-label text-on-surface">
                          View →
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
