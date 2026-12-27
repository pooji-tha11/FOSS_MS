import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { apiFetch } from "../utils/api.js";

const STATUS_BADGE = {
  active: { label: "Active", variant: "green" },
  draft: { label: "Draft", variant: "neutral" },
  on_hold: { label: "On hold", variant: "amber" },
  completed: { label: "Completed", variant: "blue" },
  archived: { label: "Archived", variant: "neutral" },
};

export default function AllProjectsAdminPage() {
  const [items, setItems] = useState([]);
  const [q, setQ] = useState("");
  const [archiveStatus, setArchiveStatus] = useState("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      params.set("archive_status", archiveStatus);
      const data = await apiFetch(`/api/v1/admin/projects?${params.toString()}`);
      setItems(data.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [q, archiveStatus]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  async function handleArchive(proj) {
    setError("");
    setNotice("");
    try {
      await apiFetch(`/api/v1/admin/projects/${proj.id}/archive`, { method: "POST" });
      setNotice(`Archived ${proj.key} · ${proj.name}.`);
      await loadProjects();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(proj) {
    if (!window.confirm(`Permanently delete project ${proj.key} (${proj.name})?`)) return;
    setError("");
    setNotice("");
    try {
      await apiFetch(`/api/v1/admin/projects/${proj.id}`, { method: "DELETE" });
      setNotice(`Deleted ${proj.key} · ${proj.name}.`);
      await loadProjects();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <AppShell breadcrumb="Admin / All Projects">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">All Projects</h1>
          <p className="font-body text-body-md text-muted-text">
            Directory of all active, draft, and archived FOSS Club initiatives.
          </p>
        </div>
        <Link
          to="/admin/projects/new"
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            add
          </span>
          New project
        </Link>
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

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <span
            className="material-symbols-outlined text-[18px] text-muted-text absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search projects"
            placeholder="Search project name or key..."
            className="w-full pl-9 pr-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
          />
        </div>

        <select
          aria-label="Filter projects by archive status"
          value={archiveStatus}
          onChange={(e) => setArchiveStatus(e.target.value)}
          className="px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
        >
          <option value="active">Active projects</option>
          <option value="archived">Archived projects</option>
          <option value="all">All projects</option>
        </select>
      </div>

      <div className="bg-surface border border-border-subtle rounded overflow-hidden">
        <div className="w-full overflow-x-auto overscroll-x-contain">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border-subtle bg-page-bg font-label text-label-sm text-muted-text">
                <th className="px-6 py-3">Project</th>
                <th className="px-4 py-3">Visibility</th>
                <th className="px-4 py-3">Lead</th>
                <th className="px-4 py-3">Members</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-6 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle font-body text-body-md">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-muted-text">
                    Loading projects...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-muted-text">
                    No projects found.
                  </td>
                </tr>
              ) : (
                items.map((p) => {
                  const badge = STATUS_BADGE[p.status] || { label: p.status, variant: "neutral" };
                  return (
                    <tr key={p.id} className="hover:bg-page-bg/60">
                      <td className="px-6 py-3.5">
                        <Link
                          to={`/projects/${p.id}`}
                          className="inline-flex items-center gap-2.5 hover:underline"
                        >
                          <span className="font-mono text-mono-sm px-2 py-0.5 rounded-sm bg-foss-green-tint text-near-black">
                            {p.key}
                          </span>
                          <span className="font-medium text-on-surface">{p.name}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-3.5 text-body-sm text-muted-text">
                        {p.visibility === "invite_only" ? "Invite only" : "Club-wide"}
                      </td>
                      <td className="px-4 py-3.5 text-on-surface">{p.lead_name}</td>
                      <td className="px-4 py-3.5 tabular-nums text-muted-text">{p.members_count}</td>
                      <td className="px-4 py-3.5">
                        <StatusBadge label={badge.label} variant={badge.variant} />
                      </td>
                      <td className="px-4 py-3.5 text-body-sm text-muted-text whitespace-nowrap">
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : ""}
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admin/projects/${p.id}/edit`}
                            className="px-2.5 py-1 rounded-sm border border-border-subtle text-body-sm hover:bg-page-bg"
                          >
                            Edit
                          </Link>
                          {p.status !== "archived" && (
                            <button
                              type="button"
                              onClick={() => handleArchive(p)}
                              className="px-2.5 py-1 rounded-sm border border-border-subtle text-body-sm hover:bg-page-bg"
                            >
                              Archive
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDelete(p)}
                            className="px-2.5 py-1 rounded-sm border border-status-red text-status-red text-body-sm hover:bg-status-red-tint"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
