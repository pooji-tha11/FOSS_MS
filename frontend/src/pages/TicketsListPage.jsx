import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const TABS = [
  { key: "assigned", label: "Assigned to me" },
  { key: "raised", label: "Raised by me" },
  { key: "all", label: "All visible" },
];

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

function formatShortDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

export default function TicketsListPage() {
  const navigate = useNavigate();
  const [scope, setScope] = useState("assigned");
  const [ticketType, setTicketType] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priority, setPriority] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ assigned: 0, raised: 0, all: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadTickets = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({ scope });
      if (ticketType !== "all") params.set("ticket_type", ticketType);
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (priority !== "all") params.set("priority", priority);
      if (searchQuery.trim()) params.set("q", searchQuery.trim());

      const data = await apiFetch(`/api/v1/tickets?${params.toString()}`);
      setItems(data.items || []);
      setCounts(data.counts || { assigned: 0, raised: 0, all: 0 });
    } catch (err) {
      setError(err.message || "Could not load tickets.");
    } finally {
      setLoading(false);
    }
  }, [scope, ticketType, statusFilter, priority, searchQuery]);

  useEffect(() => {
    setLoading(true);
    loadTickets();
  }, [loadTickets]);

  const hasFilters =
    ticketType !== "all" || statusFilter !== "all" || priority !== "all" || Boolean(searchQuery.trim());

  return (
    <AppShell breadcrumb="Tickets">
      <div className="p-6 max-w-[1360px] mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-headline-lg text-on-surface">Tickets</h1>
            <p className="mt-1 text-body-sm text-muted-text">
              Help requests, resource/access requests, reviews, leave notices, and bug reports.
            </p>
          </div>
          <Link
            to="/tickets/new"
            className="inline-flex items-center gap-1.5 rounded bg-foss-green px-4 py-2 font-label text-label-lg text-on-dark hover:bg-foss-green-hover transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add
            </span>
            New ticket
          </Link>
        </div>

        {/* Scope Tabs & Filters */}
        <div className="rounded-md border border-border-subtle bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border-subtle px-4">
            <nav aria-label="Ticket views" className="flex items-center gap-6">
              {TABS.map((tab) => {
                const active = scope === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setScope(tab.key)}
                    className={`py-3 border-b-2 font-label text-label-lg flex items-center gap-2 ${
                      active
                        ? "border-foss-green text-on-surface"
                        : "border-transparent text-muted-text hover:text-on-surface"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="rounded-full bg-page-bg border border-border-subtle px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                      {counts[tab.key] ?? 0}
                    </span>
                  </button>
                );
              })}
            </nav>
            <span className="text-body-sm text-muted-text py-2">
              {items.length} {items.length === 1 ? "ticket" : "tickets"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 p-4">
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
                aria-label="Search tickets"
                className="w-full rounded-sm border border-border-subtle bg-page-bg pl-9 pr-3 py-1.5 text-body-sm text-on-surface placeholder:text-muted-text focus:border-foss-green focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by ticket type"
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
              aria-label="Filter by ticket status"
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
              aria-label="Filter by ticket priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="rounded-sm border border-border-subtle bg-surface px-3 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
            >
              <option value="all">All priorities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setTicketType("all");
                  setStatusFilter("all");
                  setPriority("all");
                  setSearchQuery("");
                }}
                className="rounded-sm border border-border-subtle px-2.5 py-1.5 font-label text-label-sm text-muted-text hover:text-on-surface"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {/* Tickets Table */}
        <div className="overflow-hidden rounded-md border border-border-subtle bg-surface">
          {loading && items.length === 0 ? (
            <div className="p-6 space-y-3 animate-pulse">
              <div className="h-10 rounded bg-skeleton-base" />
              <div className="h-44 rounded bg-skeleton-base" />
            </div>
          ) : items.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-3">
              <p className="font-title text-title-md text-on-surface">
                {hasFilters ? "No tickets match your filters" : "No tickets in this view"}
              </p>
              <p className="text-body-sm text-muted-text">
                {hasFilters
                  ? "Adjust or clear the filters above to see visible tickets."
                  : "Create a ticket to request help, project review, access, or report a bug."}
              </p>
              <div>
                <Link
                  to="/tickets/new"
                  className="inline-flex items-center gap-1.5 rounded bg-foss-green px-4 py-2 font-label text-label-lg text-on-dark hover:bg-foss-green-hover"
                >
                  New ticket
                </Link>
              </div>
            </div>
          ) : (
            <div className="w-full overflow-x-auto overscroll-x-contain">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-page-bg font-label text-label-sm text-muted-text uppercase tracking-wider">
                    <th className="py-3 px-4">Ticket</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">From</th>
                    <th className="py-3 px-4">To</th>
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Last updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {items.map((ticket) => (
                    <tr
                      key={ticket.id}
                      onClick={() => navigate(`/tickets/${ticket.id}`)}
                      className="cursor-pointer hover:bg-page-bg transition-colors duration-state-change"
                    >
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-on-surface">
                          {ticket.ticket_key}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-title text-body-md font-medium text-on-surface">
                          {ticket.subject}
                        </div>
                        {ticket.project_key && (
                          <span className="mt-0.5 inline-block text-[11px] text-muted-text">
                            {ticket.project_name}
                            {ticket.task_key ? ` · ${ticket.task_key}` : ""}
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
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                            STATUS_BADGE[ticket.status] || STATUS_BADGE.open
                          }`}
                        >
                          {ticket.status_label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-body-sm text-muted-text whitespace-nowrap">
                        {formatShortDate(ticket.last_activity_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
