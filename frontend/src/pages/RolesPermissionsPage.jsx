import { useCallback, useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const ACTIONS = [
  { key: "can_view", label: "View" },
  { key: "can_create", label: "Create" },
  { key: "can_edit", label: "Edit" },
  { key: "can_delete", label: "Delete" },
];

function isCellLocked(roleName, resource, actionKey) {
  if (roleName === "club_admin") return true;
  if (roleName === "member") {
    if (resource === "settings") return true;
    if (resource === "members" && actionKey !== "can_view") return true;
  }
  return false;
}

export default function RolesPermissionsPage() {
  const [roles, setRoles] = useState([]);
  const [selectedName, setSelectedName] = useState("member");
  const [draftPerms, setDraftPerms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadRoles = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch("/api/v1/admin/roles");
      const items = data.items || [];
      setRoles(items);
      const current = items.find((r) => r.name === selectedName) || items[0];
      if (current) {
        setSelectedName(current.name);
        setDraftPerms(current.permissions.map((p) => ({ ...p })));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedName]);

  useEffect(() => {
    loadRoles();
  }, [loadRoles]);

  const selectedRole = roles.find((r) => r.name === selectedName);

  function selectRole(roleObj) {
    setSelectedName(roleObj.name);
    setDraftPerms(roleObj.permissions.map((p) => ({ ...p })));
    setError("");
    setNotice("");
  }

  function togglePerm(resource, actionKey) {
    if (!selectedRole || isCellLocked(selectedRole.name, resource, actionKey)) return;
    setNotice("");
    setDraftPerms((prev) =>
      prev.map((p) => (p.resource === resource ? { ...p, [actionKey]: !p[actionKey] } : p))
    );
  }

  async function handleSave() {
    if (!selectedRole || selectedRole.is_locked) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await apiFetch(`/api/v1/admin/roles/${selectedRole.name}`, {
        method: "PUT",
        body: JSON.stringify({
          permissions: draftPerms.map((p) => ({
            resource: p.resource,
            can_view: p.can_view,
            can_create: p.can_create,
            can_edit: p.can_edit,
            can_delete: p.can_delete,
          })),
        }),
      });
      const updatedRole = data.role;
      setRoles((prev) => prev.map((r) => (r.name === updatedRole.name ? updatedRole : r)));
      setDraftPerms(updatedRole.permissions.map((p) => ({ ...p })));
      setNotice("Permissions saved, logged in the Audit Log, and active immediately.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell breadcrumb="Admin / Roles and Permissions">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-on-surface">Roles and Permissions</h1>
        <p className="font-body text-body-md text-muted-text">
          Configure what each club role can view, create, edit, and delete across the portal.
        </p>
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

      {loading ? (
        <div className="bg-surface border border-border-subtle rounded p-8 text-center text-muted-text">
          Loading roles...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Portal Roles */}
          <section aria-label="Club roles" className="lg:col-span-4 flex flex-col gap-3">
            <div className="bg-surface border border-border-subtle rounded divide-y divide-border-subtle overflow-hidden">
              {roles.map((r) => {
                const isSelected = r.name === selectedName;
                return (
                  <button
                    key={r.name}
                    type="button"
                    onClick={() => selectRole(r)}
                    aria-current={isSelected ? "true" : undefined}
                    className={`w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors duration-state-change ${
                      isSelected
                        ? "bg-foss-green-tint border-l-2 border-foss-green"
                        : "hover:bg-page-bg"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {r.is_locked && (
                        <span
                          className="material-symbols-outlined text-[18px] text-muted-text"
                          aria-hidden="true"
                        >
                          lock
                        </span>
                      )}
                      <span
                        className={`font-label text-label-lg ${
                          isSelected ? "text-near-black font-semibold" : "text-on-surface"
                        }`}
                      >
                        {r.display_name}
                      </span>
                    </div>
                    <span className="font-body text-body-sm text-muted-text tabular-nums">
                      {r.member_count} member{r.member_count === 1 ? "" : "s"}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="font-body text-body-sm text-muted-text px-1">
              Club Admin permissions are fixed. For tasks and sprints, turning View off blocks them everywhere. Otherwise, who can create, edit, or delete them is set by each person's project role (Project Lead, Maintainer, or Contributor).
            </p>
          </section>

          {/* Right Column: Permission Matrix */}
          {selectedRole && (
            <section
              aria-label="Permission matrix"
              className="lg:col-span-8 bg-surface border border-border-subtle rounded overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-border-subtle flex items-center justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <h2 className="font-title text-title-md text-on-surface">
                    {selectedRole.display_name} permissions
                  </h2>
                  <p className="font-body text-body-sm text-muted-text">
                    {selectedRole.is_locked
                      ? "Club Admin permissions are fixed and read-only."
                      : "Changes are recorded in the Audit Log and take effect immediately."}
                  </p>
                </div>
                <span className="font-label text-label-sm px-2.5 py-0.5 rounded-full bg-foss-green-tint text-near-black">
                  {selectedRole.member_count} member{selectedRole.member_count === 1 ? "" : "s"}
                </span>
              </div>

              <div className="w-full overflow-x-auto overscroll-x-contain">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-page-bg">
                      <th className="px-6 py-3 font-label text-label-sm text-muted-text">
                        Resource
                      </th>
                      {ACTIONS.map((a) => (
                        <th
                          key={a.key}
                          className="px-4 py-3 font-label text-label-sm text-muted-text text-center"
                        >
                          {a.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {draftPerms.map((perm) => (
                      <tr key={perm.resource} className="hover:bg-page-bg/50">
                        <td className="px-6 py-3.5 font-label text-label-lg text-on-surface">
                          <div className="flex items-center gap-2">
                            <span>{perm.label}</span>
                            {selectedRole.name === "member" && perm.resource === "settings" && (
                              <span className="font-body text-[11px] text-muted-text">
                                (locked off)
                              </span>
                            )}
                            {selectedRole.name === "member" && perm.resource === "members" && (
                              <span className="font-body text-[11px] text-muted-text">
                                (View only)
                              </span>
                            )}
                          </div>
                        </td>
                        {ACTIONS.map((act) => {
                          const locked = isCellLocked(
                            selectedRole.name,
                            perm.resource,
                            act.key
                          );
                          const checked = Boolean(perm[act.key]);
                          return (
                            <td key={act.key} className="px-4 py-3.5 text-center">
                              {locked && !checked ? (
                                <span
                                  title="Locked by security guardrail"
                                  className="inline-flex items-center justify-center w-9 h-5 text-muted-text"
                                >
                                  <span
                                    className="material-symbols-outlined text-[16px]"
                                    aria-hidden="true"
                                  >
                                    lock
                                  </span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  role="switch"
                                  disabled={locked}
                                  aria-checked={checked}
                                  aria-label={`${perm.label} ${act.label}`}
                                  onClick={() => togglePerm(perm.resource, act.key)}
                                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-state-change ${
                                    checked ? "bg-foss-green" : "bg-border-subtle"
                                  } ${locked ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
                                >
                                  <span
                                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-surface transition-transform duration-state-change ${
                                      checked ? "translate-x-4" : "translate-x-1"
                                    }`}
                                  />
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="px-6 py-4 border-t border-border-subtle bg-page-bg flex items-center justify-between gap-4">
                <span className="font-body text-body-sm text-muted-text">
                  All permission updates are recorded in the Audit Log.
                </span>
                {!selectedRole.is_locked && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSave}
                    className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
                  >
                    {saving ? "Saving..." : "Save changes"}
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </AppShell>
  );
}
