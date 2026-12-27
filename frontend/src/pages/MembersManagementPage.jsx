import { useCallback, useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import EditMemberDrawer from "../components/EditMemberDrawer.jsx";
import InviteMemberModal from "../components/InviteMemberModal.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";

const STATUS_BADGE = {
  active: { label: "Active", variant: "green" },
  invited: { label: "Invited", variant: "blue" },
  suspended: { label: "Suspended", variant: "red" },
};

function getInitials(name = "") {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("") || "FC";
}

function formatLastActive(iso) {
  if (!iso) return "Never";
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function MembersManagementPage() {
  const { user: currentUser, refreshUser } = useAuth();
  const [members, setMembers] = useState([]);
  const [activeAdminCount, setActiveAdminCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState([]);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [bulkRoleOpen, setBulkRoleOpen] = useState(false);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("q", search.trim());
      if (roleFilter !== "all") params.set("role", roleFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);
      const data = await apiFetch(`/api/v1/admin/members?${params.toString()}`);
      setMembers(data.items || []);
      setActiveAdminCount(data.active_admin_count || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, statusFilter]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  function toggleOne(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    if (selectedIds.length === members.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(members.map((m) => m.id));
    }
  }

  async function handleQuickStatus(member) {
    setOpenMenuId(null);
    setError("");
    setNotice("");
    try {
      const nextStatus = member.status === "suspended" ? "active" : "suspended";
      const data = await apiFetch(`/api/v1/admin/members/${member.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      setNotice(
        nextStatus === "suspended"
          ? `Suspended ${member.email} and ended active sessions.`
          : data.member.status === "invited"
            ? `Lifted the suspension on ${member.email}. They still need to accept their invitation.`
            : `Reactivated ${member.email}.`
      );
      await loadMembers();
      if (currentUser?.email === member.email) await refreshUser();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleQuickRemove(member) {
    setOpenMenuId(null);
    setError("");
    setNotice("");
    if (!window.confirm(`Remove ${member.email} from the club? Their active sessions will end immediately.`)) {
      return;
    }
    try {
      await apiFetch(`/api/v1/admin/members/${member.id}`, { method: "DELETE" });
      setSelectedIds((prev) => prev.filter((id) => id !== member.id));
      setNotice(`Removed ${member.email} from the club.`);
      await loadMembers();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleBulkAction(action, role) {
    setError("");
    setNotice("");
    setBulkRoleOpen(false);
    try {
      await apiFetch("/api/v1/admin/members/bulk", {
        method: "POST",
        body: JSON.stringify({ user_ids: selectedIds, action, role }),
      });
      setSelectedIds([]);
      setNotice("Updated selected members.");
      await loadMembers();
      await refreshUser();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <AppShell breadcrumb="Admin / Members Management">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">Members</h1>
          <p className="font-body text-body-md text-muted-text">
            Manage club invitations, roles, and account statuses across {members.length} shown member{members.length === 1 ? "" : "s"}.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setInviteOpen(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-sm bg-foss-green text-on-dark hover:bg-foss-green-hover transition-colors duration-state-change shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            person_add
          </span>
          <span className="font-label text-label-lg">Invite member</span>
        </button>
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

      {/* Search & Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 w-full md:max-w-sm min-w-0">
          <span
            className="material-symbols-outlined text-[18px] text-muted-text absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search members"
            placeholder="Search by name or email..."
            className="w-full pl-9 pr-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface placeholder:text-muted-text focus:outline-none focus:border-foss-green focus:ring-1 focus:ring-foss-green"
          />
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3">
          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="w-full sm:w-auto px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
          >
            <option value="all">All roles</option>
            <option value="club_admin">Club Admin</option>
            <option value="member">Member</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="invited">Invited</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="bg-foss-green-tint border border-foss-green rounded px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 relative">
          <span className="font-label text-label-lg text-near-black tabular-nums">
            {selectedIds.length} member{selectedIds.length === 1 ? "" : "s"} selected
          </span>
          <div className="flex items-center gap-2.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => setBulkRoleOpen((o) => !o)}
                className="px-3.5 py-1.5 rounded-sm bg-surface text-on-surface border border-near-black font-label text-label-sm hover:bg-page-bg"
              >
                Change role
              </button>
              {bulkRoleOpen && (
                <div className="absolute left-0 sm:left-auto sm:right-0 mt-1 w-40 bg-surface border border-border-subtle rounded shadow-md py-1 z-20">
                  <button
                    type="button"
                    onClick={() => handleBulkAction("change_role", "club_admin")}
                    className="w-full px-3 py-2 text-left text-body-sm hover:bg-page-bg"
                  >
                    Set Club Admin
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkAction("change_role", "member")}
                    className="w-full px-3 py-2 text-left text-body-sm hover:bg-page-bg"
                  >
                    Set Member
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleBulkAction("suspend")}
              className="px-3.5 py-1.5 rounded-sm bg-surface text-status-red border border-status-red font-label text-label-sm hover:bg-status-red-tint"
            >
              Suspend
            </button>
          </div>
        </div>
      )}

      {/* Mobile Cards (< md) */}
      <div className="md:hidden bg-surface border border-border-subtle rounded divide-y divide-border-subtle">
        {loading ? (
          <div className="py-8 px-4 text-center text-muted-text">Loading members...</div>
        ) : members.length === 0 ? (
          <div className="py-8 px-4 text-center text-muted-text">
            No members match the current filters.
          </div>
        ) : (
          members.map((m) => {
            const badge = STATUS_BADGE[m.status] || { label: m.status, variant: "neutral" };
            const isLastActiveAdmin =
              m.status === "active" && m.role === "club_admin" && activeAdminCount <= 1;
            return (
              <div key={m.id} className="p-4 flex flex-col gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      aria-label={`Select ${m.full_name} card`}
                      checked={selectedIds.includes(m.id)}
                      onChange={() => toggleOne(m.id)}
                      className="mt-1 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setEditingMember(m)}
                      className="flex items-center gap-3 text-left min-w-0 flex-1"
                    >
                      <div className="w-9 h-9 rounded-full bg-near-black text-on-dark flex items-center justify-center font-label text-label-sm shrink-0">
                        {getInitials(m.full_name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-on-surface block truncate">
                          {m.full_name}
                        </span>
                        <span className="font-body text-body-sm text-muted-text block truncate">
                          {m.email}
                        </span>
                      </div>
                    </button>
                  </div>
                  <StatusBadge label={badge.label} variant={badge.variant} />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pl-7 text-[12px] text-muted-text">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-label text-on-surface">{m.role_display_name}</span>
                    <span>·</span>
                    <span>{m.projects_count} projects</span>
                    <span>·</span>
                    <span>{formatLastActive(m.last_active_at)}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setEditingMember(m)}
                      className="font-label text-label-sm text-foss-green-hover hover:underline"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={isLastActiveAdmin}
                      onClick={() => handleQuickStatus(m)}
                      className="font-label text-label-sm text-body-text hover:underline disabled:opacity-40"
                    >
                      {m.status === "suspended" ? "Reactivate" : "Suspend"}
                    </button>
                    <button
                      type="button"
                      disabled={isLastActiveAdmin}
                      onClick={() => handleQuickRemove(m)}
                      className="font-label text-label-sm text-status-red hover:underline disabled:opacity-40"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Tablet & Desktop Table (>= md) */}
      <div className="hidden md:block bg-surface border border-border-subtle rounded overflow-x-auto overscroll-x-contain">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border-subtle text-muted-text font-label text-label-sm">
              <th className="py-3 px-3 lg:px-4 w-10">
                <input
                  type="checkbox"
                  aria-label="Select all members"
                  checked={members.length > 0 && selectedIds.length === members.length}
                  onChange={toggleAll}
                  className="rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                />
              </th>
              <th className="py-3 px-3 lg:px-4">Member</th>
              <th className="hidden lg:table-cell py-3 px-4">Email</th>
              <th className="py-3 px-3 lg:px-4">Role</th>
              <th className="hidden xl:table-cell py-3 px-4">Projects</th>
              <th className="hidden xl:table-cell py-3 px-4">Last active</th>
              <th className="py-3 px-3 lg:px-4">Status</th>
              <th className="py-3 px-3 lg:px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle font-body text-body-md">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-muted-text">
                  Loading members...
                </td>
              </tr>
            ) : members.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-muted-text">
                  No members match the current filters.
                </td>
              </tr>
            ) : (
              members.map((m) => {
                const badge = STATUS_BADGE[m.status] || { label: m.status, variant: "neutral" };
                const isLastActiveAdmin =
                  m.status === "active" && m.role === "club_admin" && activeAdminCount <= 1;
                return (
                  <tr key={m.id} className="hover:bg-page-bg/60">
                    <td className="py-3 px-3 lg:px-4">
                      <input
                        type="checkbox"
                        aria-label={`Select ${m.full_name}`}
                        checked={selectedIds.includes(m.id)}
                        onChange={() => toggleOne(m.id)}
                        className="rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                      />
                    </td>
                    <td className="py-3 px-3 lg:px-4">
                      <button
                        type="button"
                        onClick={() => setEditingMember(m)}
                        className="flex items-center gap-3 text-left hover:underline"
                      >
                        <div className="w-8 h-8 rounded-full bg-near-black text-on-dark flex items-center justify-center font-label text-label-sm shrink-0">
                          {getInitials(m.full_name)}
                        </div>
                        <div className="min-w-0">
                          <span className="font-medium text-on-surface block">{m.full_name}</span>
                          <span className="font-mono text-[11px] text-muted-text block">
                            {m.public_id}
                            <span className="lg:hidden font-body"> · {m.email}</span>
                          </span>
                        </div>
                      </button>
                    </td>
                    <td className="hidden lg:table-cell py-3 px-4 text-muted-text">{m.email}</td>
                    <td className="py-3 px-3 lg:px-4 text-on-surface whitespace-nowrap">
                      {m.role_display_name}
                    </td>
                    <td className="hidden xl:table-cell py-3 px-4 tabular-nums text-muted-text">
                      {m.projects_count}
                    </td>
                    <td className="hidden xl:table-cell py-3 px-4 text-muted-text whitespace-nowrap">
                      {formatLastActive(m.last_active_at)}
                    </td>
                    <td className="py-3 px-3 lg:px-4">
                      <StatusBadge label={badge.label} variant={badge.variant} />
                    </td>
                    <td className="py-3 px-3 lg:px-4 text-right relative">
                      <button
                        type="button"
                        aria-label={`Actions for ${m.full_name}`}
                        onClick={() => setOpenMenuId((cur) => (cur === m.id ? null : m.id))}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-sm text-muted-text hover:text-on-surface hover:bg-page-bg"
                      >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                          more_vert
                        </span>
                      </button>
                      {openMenuId === m.id && (
                        <div className="absolute right-4 mt-1 w-44 bg-surface border border-border-subtle rounded shadow-md py-1 z-20 text-left">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setEditingMember(m);
                            }}
                            className="w-full px-3 py-2 text-body-sm text-on-surface hover:bg-page-bg flex items-center gap-2"
                          >
                            <span className="material-symbols-outlined text-[16px]">edit</span>
                            Edit member
                          </button>
                          <button
                            type="button"
                            disabled={isLastActiveAdmin}
                            onClick={() => handleQuickStatus(m)}
                            className="w-full px-3 py-2 text-body-sm text-on-surface hover:bg-page-bg flex items-center gap-2 disabled:opacity-40"
                          >
                            <span className="material-symbols-outlined text-[16px]">
                              {m.status === "suspended" ? "check_circle" : "pause_circle"}
                            </span>
                            {m.status === "suspended" ? "Reactivate" : "Suspend"}
                          </button>
                          <button
                            type="button"
                            disabled={isLastActiveAdmin}
                            onClick={() => handleQuickRemove(m)}
                            className="w-full px-3 py-2 text-body-sm text-status-red hover:bg-status-red-tint flex items-center gap-2 disabled:opacity-40"
                          >
                            <span className="material-symbols-outlined text-[16px]">delete</span>
                            Remove
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <InviteMemberModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onInvited={() => {
          setNotice("Invitations sent.");
          loadMembers();
        }}
      />

      <EditMemberDrawer
        member={editingMember}
        isLastActiveAdmin={
          Boolean(editingMember) &&
          editingMember.status === "active" &&
          editingMember.role === "club_admin" &&
          activeAdminCount <= 1
        }
        onClose={() => setEditingMember(null)}
        onUpdated={async () => {
          setNotice("Member updated.");
          await loadMembers();
          await refreshUser();
        }}
        onRemoved={async () => {
          setNotice("Member removed.");
          await loadMembers();
        }}
      />
    </AppShell>
  );
}
