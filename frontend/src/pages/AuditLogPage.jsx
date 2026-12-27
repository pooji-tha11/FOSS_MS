import { useCallback, useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const ACTION_TYPE_LABELS = {
  role_access: "Role & Access",
  auth_2fa: "Auth & 2FA",
  project_sprint: "Project & Sprint",
  tickets: "Tickets",
  club_settings: "Club Settings",
};

function formatTimestamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export default function AuditLogPage() {
  const [items, setItems] = useState([]);
  const [actors, setActors] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const pageSize = 15;

  const [q, setQ] = useState("");
  const [dateRange, setDateRange] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [actor, setActor] = useState("all");
  const [actionType, setActionType] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const buildParams = useCallback(
    (includePage = true) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (dateRange !== "all") params.set("date_range", dateRange);
      if (startDate) params.set("start_date", startDate);
      if (endDate) params.set("end_date", endDate);
      if (actor !== "all") params.set("actor", actor);
      if (actionType !== "all") params.set("action_type", actionType);
      if (includePage) {
        params.set("page", String(page));
        params.set("page_size", String(pageSize));
      }
      return params;
    },
    [q, dateRange, startDate, endDate, actor, actionType, page]
  );

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = buildParams(true);
      const data = await apiFetch(`/api/v1/admin/audit-logs?${params.toString()}`);
      setItems(data.items || []);
      setTotal(data.total || 0);
      setTotalPages(data.total_pages || 1);
      setActors(data.actors || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [buildParams]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  function handleExportCsv() {
    const params = buildParams(false);
    window.location.href = `/api/v1/admin/audit-logs/export?${params.toString()}`;
  }

  const startIdx = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = Math.min(total, page * pageSize);

  return (
    <AppShell breadcrumb="Admin / Audit Log">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">Audit Log</h1>
          <p className="font-body text-body-md text-muted-text">
            Immutable record of administrative actions, role updates, and system changes.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-sm bg-surface text-on-surface border border-near-black hover:bg-page-bg transition-colors duration-state-change shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            download
          </span>
          <span className="font-label text-label-lg">Export CSV</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-sm bg-status-red-tint border border-status-red text-body-md text-status-red">
          {error}
        </div>
      )}

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-xs">
          <span
            className="material-symbols-outlined text-[18px] text-muted-text absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          >
            filter_list
          </span>
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            aria-label="Filter by target or keyword"
            placeholder="Search target or event..."
            className="w-full pl-9 pr-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface placeholder:text-muted-text focus:outline-none focus:ring-1 focus:ring-foss-green focus:border-foss-green"
          />
        </div>

        <select
          aria-label="Filter by date range"
          value={dateRange}
          onChange={(e) => {
            setPage(1);
            setDateRange(e.target.value);
          }}
          className="px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
        >
          <option value="all">All dates</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="semester">This semester</option>
        </select>

        <input
          type="date"
          aria-label="Start date"
          value={startDate}
          onChange={(e) => {
            setPage(1);
            setStartDate(e.target.value);
          }}
          className="px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
        />
        <input
          type="date"
          aria-label="End date"
          value={endDate}
          onChange={(e) => {
            setPage(1);
            setEndDate(e.target.value);
          }}
          className="px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
        />

        <select
          aria-label="Filter by actor"
          value={actor}
          onChange={(e) => {
            setPage(1);
            setActor(e.target.value);
          }}
          className="px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
        >
          <option value="all">All actors</option>
          {actors.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by action type"
          value={actionType}
          onChange={(e) => {
            setPage(1);
            setActionType(e.target.value);
          }}
          className="px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
        >
          <option value="all">All action types</option>
          {Object.entries(ACTION_TYPE_LABELS).map(([k, lbl]) => (
            <option key={k} value={k}>
              {lbl}
            </option>
          ))}
        </select>
      </div>

      {/* Audit Log Table */}
      <section className="bg-surface border border-border-subtle rounded overflow-hidden">
        <div className="w-full overflow-x-auto overscroll-x-contain">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border-subtle bg-page-bg">
                <th className="px-6 py-3 font-label text-label-sm text-muted-text">Timestamp</th>
                <th className="px-4 py-3 font-label text-label-sm text-muted-text">Actor</th>
                <th className="px-4 py-3 font-label text-label-sm text-muted-text">Action</th>
                <th className="px-4 py-3 font-label text-label-sm text-muted-text">Target</th>
                <th className="px-6 py-3 font-label text-label-sm text-muted-text">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-muted-text">
                    Loading audit events...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-muted-text">
                    No audit events match the current filters.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.id} className="hover:bg-page-bg">
                    <td className="px-6 py-3.5 font-mono text-mono-sm text-muted-text tabular-nums whitespace-nowrap">
                      {formatTimestamp(row.created_at)}
                    </td>
                    <td className="px-4 py-3.5 font-label text-label-lg text-on-surface whitespace-nowrap">
                      {row.actor_label}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className="font-label text-label-sm px-2.5 py-0.5 rounded-full bg-foss-green-tint text-near-black">
                        {row.action_name}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-mono-sm text-on-surface whitespace-nowrap">
                      {row.target_ref}
                    </td>
                    <td className="px-6 py-3.5 font-body text-body-sm text-body-text">
                      {row.summary}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-6 py-3.5 border-t border-border-subtle bg-page-bg flex items-center justify-between gap-4">
          <span className="font-body text-body-sm text-muted-text tabular-nums">
            Showing {startIdx}–{endIdx} of {total} event{total === 1 ? "" : "s"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-sm bg-surface border border-border-subtle font-label text-label-sm text-on-surface hover:bg-page-bg disabled:opacity-40"
            >
              Previous
            </button>
            <span className="font-mono text-mono-sm text-muted-text px-2">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-sm bg-surface border border-border-subtle font-label text-label-sm text-on-surface hover:bg-page-bg disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </AppShell>
  );
}
