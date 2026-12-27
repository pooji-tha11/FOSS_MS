import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const TYPE_OPTIONS = [
  { value: "all", label: "All types" },
  { value: "help_request", label: "Help request" },
  { value: "resource_request", label: "Resource request" },
  { value: "review_request", label: "Review request" },
  { value: "leave_absence", label: "Leave or absence" },
  { value: "access", label: "Access request" },
  { value: "infra", label: "Infra request" },
  { value: "bug_report", label: "Bug report" },
];

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In Progress" },
  { value: "pending", label: "Pending" },
  { value: "overdue", label: "Overdue" },
  { value: "resolved", label: "Resolved" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "closed", label: "Closed" },
];

const PRIORITY_BADGE = {
  high: "bg-status-red-tint text-status-red border-status-red/30",
  medium: "bg-status-amber-tint text-status-amber border-status-amber/30",
  low: "bg-page-bg text-muted-text border-border-subtle",
};

const STATUS_BADGE = {
  open: "bg-status-blue-tint text-status-blue border-status-blue/30",
  in_progress: "bg-status-amber-tint text-status-amber border-status-amber/30",
  pending: "bg-status-amber-tint text-status-amber border-status-amber/30",
  resolved: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
  approved: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
  rejected: "bg-status-red-tint text-status-red border-status-red/30",
  closed: "bg-page-bg text-muted-text border-border-subtle",
};

function formatAge(isoString) {
  if (!isoString) return "—";
  const createdMs = new Date(isoString).getTime();
  if (Number.isNaN(createdMs)) return "—";
  const diffDays = Math.max(0, Math.floor((Date.now() - createdMs) / (1000 * 60 * 60 * 24)));
  if (diffDays === 0) return "Today";
  if (diffDays < 7) return `${diffDays}d`;
  return `${Math.floor(diffDays / 7)}w`;
}

export default function AllTicketsAdminPage() {
  const [ticketType, setTicketType] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priority, setPriority] = useState("all");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [kpis, setKpis] = useState({
    open: 0,
    in_progress: 0,
    resolved_this_week: 0,
    overdue: 0,
  });
  const [items, setItems] = useState([]);
  const [activeUsers, setActiveUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkAssigneeId, setBulkAssigneeId] = useState("");
  const [reassignTarget, setReassignTarget] = useState(null);
  const [modalAssigneeId, setModalAssigneeId] = useState("");

  const loadAdminTickets = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams();
      if (ticketType !== "all") params.set("ticket_type", ticketType);
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (priority !== "all") params.set("priority", priority);
      if (assigneeFilter !== "all") params.set("assignee_id", assigneeFilter);
      if (searchQuery.trim()) params.set("q", searchQuery.trim());

      const qs = params.toString();
      const data = await apiFetch(`/api/v1/admin/tickets${qs ? `?${qs}` : ""}`);
      setKpis(data.kpis || { open: 0, in_progress: 0, resolved_this_week: 0, overdue: 0 });
      setItems(data.items || []);
      const users = data.active_users || [];
      setActiveUsers(users);
      if (users.length > 0 && !bulkAssigneeId) {
        setBulkAssigneeId(String(users[0].id));
      }
      // Keep selection pruned to currently visible items
      const visibleIds = new Set((data.items || []).map((t) => t.id));
      setSelectedIds((prev) => prev.filter((id) => visibleIds.has(id)));
    } catch (err) {
      setError(err.message || "Could not load admin tickets.");
    } finally {
      setLoading(false);
    }
  }, [ticketType, statusFilter, priority, assigneeFilter, searchQuery, bulkAssigneeId]);

  useEffect(() => {
    setLoading(true);
    loadAdminTickets();
  }, [loadAdminTickets]);

  const allSelected = items.length > 0 && items.every((t) => selectedIds.includes(t.id));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((t) => t.id));
    }
  };

  const toggleOne = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const openReassignModal = (ticket) => {
    setReassignTarget(ticket);
    setModalAssigneeId(
      ticket.assignee_id ? String(ticket.assignee_id) : activeUsers[0] ? String(activeUsers[0].id) : ""
    );
    setError("");
  };

  const handleSingleReassign = async (e) => {
    e.preventDefault();
    if (!reassignTarget || !modalAssigneeId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiFetch(`/api/v1/admin/tickets/${reassignTarget.id}/reassign`, {
        method: "PATCH",
        body: JSON.stringify({ assignee_id: Number(modalAssigneeId) }),
      });
      setNotice(`Reassigned ${reassignTarget.ticket_key}.`);
      setReassignTarget(null);
      await loadAdminTickets();
    } catch (err) {
      setError(err.message || "Could not reassign ticket.");
    } finally {
      setBusy(false);
    }
  };

  const handleSingleClose = async (ticket) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiFetch(`/api/v1/admin/tickets/${ticket.id}/close`, {
        method: "POST",
      });
      setNotice(`Closed ${ticket.ticket_key}.`);
      await loadAdminTickets();
    } catch (err) {
      setError(err.message || "Could not close ticket.");
    } finally {
      setBusy(false);
    }
  };

  const handleBulkAction = async (action) => {
    if (selectedIds.length === 0) return;
    if (action === "reassign" && !bulkAssigneeId) {
      setError("Please choose an active assignee first.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        ticket_ids: selectedIds,
        action,
        assignee_id: action === "reassign" ? Number(bulkAssigneeId) : null,
      };
      const res = await apiFetch("/api/v1/admin/tickets/bulk", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setSelectedIds([]);
      setNotice(
        action === "reassign"
          ? `Reassigned ${res.updated_count} ticket(s).`
          : `Closed ${res.updated_count} ticket(s).`
      );
      await loadAdminTickets();
    } catch (err) {
      setError(err.message || "Bulk ticket action failed.");
    } finally {
      setBusy(false);
    }
  };

  const hasFilters =
    ticketType !== "all" ||
    statusFilter !== "all" ||
    priority !== "all" ||
    assigneeFilter !== "all" ||
    Boolean(searchQuery.trim());

  return (
    <AppShell breadcrumb="Admin / All Tickets">
      <div className="p-6 max-w-[1400px] mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-headline-lg text-on-surface">All Tickets</h1>
            <p className="mt-1 text-body-sm text-muted-text">
              Club-wide ticket oversight, SLA tracking, single and bulk triage.
            </p>
          </div>
          <Link
            to="/tickets/new"
            className="inline-flex items-center gap-1.5 rounded bg-foss-green px-4 py-2 font-label text-label-lg text-on-dark hover:bg-foss-green-hover"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add
            </span>
            New ticket
          </Link>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border border-border-subtle bg-surface p-5">
            <span className="font-label text-label-sm text-muted-text uppercase tracking-wider">
              Open
            </span>
            <p className="mt-2 font-display text-display-lg text-on-surface">{kpis.open}</p>
          </div>
          <div className="rounded-md border border-border-subtle bg-surface p-5">
            <span className="font-label text-label-sm text-muted-text uppercase tracking-wider">
              In progress
            </span>
            <p className="mt-2 font-display text-display-lg text-status-blue">{kpis.in_progress}</p>
          </div>
          <div className="rounded-md border border-border-subtle bg-surface p-5">
            <span className="font-label text-label-sm text-muted-text uppercase tracking-wider">
              Resolved this week
            </span>
            <p className="mt-2 font-display text-display-lg text-foss-green-hover">
              {kpis.resolved_this_week}
            </p>
          </div>
          <div className="rounded-md border border-border-subtle bg-surface p-5">
            <span className="font-label text-label-sm text-muted-text uppercase tracking-wider">
              Overdue
            </span>
            <p className="mt-2 font-display text-display-lg text-status-red">{kpis.overdue}</p>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="rounded-md border border-border-subtle bg-surface p-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <span
              className="material-symbols-outlined text-[18px] text-muted-text absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search TKT key or subject..."
              aria-label="Search all tickets"
              className="w-full rounded-sm border border-border-subtle bg-page-bg pl-9 pr-3 py-1.5 text-body-sm text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by type"
            value={ticketType}
            onChange={(e) => setTicketType(e.target.value)}
            className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
          >
            {TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
          >
            <option value="all">All priorities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Filter by assignee"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
          >
            <option value="all">All assignees</option>
            <option value="unassigned">Unassigned</option>
            {activeUsers.map((u) => (
              <option key={u.id} value={String(u.id)}>
                {u.full_name}
              </option>
            ))}
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setTicketType("all");
                setStatusFilter("all");
                setPriority("all");
                setAssigneeFilter("all");
                setSearchQuery("");
              }}
              className="rounded-sm border border-border-subtle px-2.5 py-1.5 font-label text-label-sm text-muted-text hover:text-on-surface"
            >
              Clear filters
            </button>
          )}
        </div>

        {/* Bulk Action Toolbar */}
        {selectedIds.length > 0 && (
          <div className="rounded-md border border-foss-green/40 bg-foss-green-tint px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <span className="font-label text-label-lg text-near-black">
              {selectedIds.length} {selectedIds.length === 1 ? "ticket" : "tickets"} selected
            </span>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Bulk reassign target"
                value={bulkAssigneeId}
                onChange={(e) => setBulkAssigneeId(e.target.value)}
                className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
              >
                {activeUsers.map((u) => (
                  <option key={u.id} value={String(u.id)}>
                    {u.full_name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !bulkAssigneeId}
                onClick={() => handleBulkAction("reassign")}
                className="rounded bg-charcoal px-3.5 py-1.5 font-label text-label-sm text-on-dark hover:opacity-90 disabled:opacity-50"
              >
                Reassign
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleBulkAction("close")}
                className="rounded border border-border-subtle bg-surface px-3.5 py-1.5 font-label text-label-sm text-on-surface hover:bg-page-bg disabled:opacity-50"
              >
                Close tickets
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="px-2 py-1 text-label-sm text-muted-text hover:text-on-surface"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {notice && (
          <div className="rounded-sm border border-foss-green/40 bg-foss-green-tint px-4 py-3 text-body-sm text-foss-green-hover">
            {notice}
          </div>
        )}

        {/* Admin Tickets Table */}
        <div className="overflow-hidden rounded-md border border-border-subtle bg-surface">
          {loading && items.length === 0 ? (
            <div className="p-6 space-y-3 animate-pulse">
              <div className="h-10 rounded bg-skeleton-base" />
              <div className="h-48 rounded bg-skeleton-base" />
            </div>
          ) : items.length === 0 ? (
            <div className="px-6 py-12 text-center text-body-sm text-muted-text">
              No tickets match the selected filters.
            </div>
          ) : (
            <div className="w-full overflow-x-auto overscroll-x-contain">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-page-bg font-label text-label-sm text-muted-text uppercase tracking-wider">
                    <th className="py-3 px-4 w-10">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleAll}
                        aria-label="Select all tickets"
                        className="rounded border-border-subtle text-foss-green focus:ring-foss-green"
                      />
                    </th>
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">From</th>
                    <th className="py-3 px-4">Assigned to</th>
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Age</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {items.map((ticket) => {
                    const isChecked = selectedIds.includes(ticket.id);
                    const isRestrictedPending =
                      (ticket.ticket_type === "leave_absence" || ticket.ticket_type === "access") &&
                      ["open", "in_progress", "pending"].includes(ticket.status);

                    return (
                      <tr
                        key={ticket.id}
                        className="hover:bg-page-bg transition-colors duration-state-change"
                      >
                        <td className="py-3.5 px-4">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleOne(ticket.id)}
                            aria-label={`Select ${ticket.ticket_key}`}
                            className="rounded border-border-subtle text-foss-green focus:ring-foss-green"
                          />
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <Link
                            to={`/tickets/${ticket.id}`}
                            className="rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-on-surface hover:border-foss-green"
                          >
                            {ticket.ticket_key}
                          </Link>
                        </td>
                        <td className="py-3.5 px-4">
                          <Link
                            to={`/tickets/${ticket.id}`}
                            className="font-title text-body-md font-medium text-on-surface hover:text-foss-green-hover"
                          >
                            {ticket.subject}
                          </Link>
                          {ticket.project_name && (
                            <span className="block text-[11px] text-muted-text">
                              {ticket.project_name}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-body-sm text-body-text whitespace-nowrap">
                          {ticket.ticket_type_label}
                        </td>
                        <td className="py-3.5 px-4 text-body-sm text-body-text whitespace-nowrap">
                          {ticket.requester?.full_name || "Former Member"}
                        </td>
                        <td className="py-3.5 px-4 text-body-sm text-body-text whitespace-nowrap">
                          {ticket.assignee?.full_name || "Unassigned"}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                              PRIORITY_BADGE[ticket.priority] || PRIORITY_BADGE.medium
                            }`}
                          >
                            {ticket.priority}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                                STATUS_BADGE[ticket.status] || STATUS_BADGE.open
                              }`}
                            >
                              {ticket.status_label}
                            </span>
                            {ticket.is_overdue && (
                              <span className="inline-flex items-center rounded-full border border-status-red/30 bg-status-red-tint px-2 py-0.5 text-[11px] font-medium text-status-red">
                                Overdue
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-body-sm text-muted-text whitespace-nowrap">
                          {formatAge(ticket.created_at)}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                          {ticket.status !== "closed" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openReassignModal(ticket)}
                              className="rounded-sm border border-border-subtle px-2.5 py-1 font-label text-label-sm text-on-surface hover:border-foss-green disabled:opacity-50"
                            >
                              Reassign
                            </button>
                          )}
                          {isRestrictedPending ? (
                            <Link
                              to={`/tickets/${ticket.id}`}
                              className="inline-block rounded-sm bg-foss-green-tint px-2.5 py-1 font-label text-label-sm text-foss-green-hover hover:opacity-90"
                            >
                              Review
                            </Link>
                          ) : ticket.status !== "closed" ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSingleClose(ticket)}
                              className="rounded-sm border border-border-subtle px-2.5 py-1 font-label text-label-sm text-muted-text hover:text-on-surface disabled:opacity-50"
                            >
                              Close
                            </button>
                          ) : (
                            <Link
                              to={`/tickets/${ticket.id}`}
                              className="inline-block rounded-sm border border-border-subtle px-2.5 py-1 font-label text-label-sm text-muted-text hover:text-on-surface"
                            >
                              View
                            </Link>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Single Ticket Reassign Modal */}
      {reassignTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-near-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reassign-modal-title"
        >
          <div className="w-full max-w-md rounded-md border border-border-subtle bg-surface shadow-xl overflow-hidden">
            <div className="border-b border-border-subtle px-5 py-4 flex items-center justify-between">
              <h2 id="reassign-modal-title" className="font-headline text-headline-md text-on-surface">
                Reassign {reassignTarget.ticket_key}
              </h2>
              <button
                type="button"
                onClick={() => setReassignTarget(null)}
                className="text-muted-text hover:text-on-surface"
                aria-label="Close reassign modal"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
            <form onSubmit={handleSingleReassign} className="p-5 space-y-4">
              <p className="text-body-sm text-muted-text truncate">{reassignTarget.subject}</p>
              <div>
                <label
                  htmlFor="single-reassign-select"
                  className="block font-label text-label-lg text-on-surface mb-1.5"
                >
                  New assignee (active users only)
                </label>
                <select
                  id="single-reassign-select"
                  value={modalAssigneeId}
                  onChange={(e) => setModalAssigneeId(e.target.value)}
                  className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-body-md text-on-surface focus:border-foss-green focus:outline-none"
                >
                  {activeUsers.map((u) => (
                    <option key={u.id} value={String(u.id)}>
                      {u.full_name} ({u.role_display_name})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setReassignTarget(null)}
                  className="rounded border border-border-subtle px-4 py-1.5 font-label text-label-sm text-on-surface hover:bg-page-bg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !modalAssigneeId}
                  className="rounded bg-foss-green px-4 py-1.5 font-label text-label-sm font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                >
                  {busy ? "Saving..." : "Confirm Reassign"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
