import { useCallback, useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import BrandMark from "../components/BrandMark.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";

export default function ClubSettingsPage() {
  const { refreshUser } = useAuth();
  const [savedSnapshot, setSavedSnapshot] = useState(null);
  const [form, setForm] = useState({
    club_name: "",
    portal_slug: "",
    maintainer_contact_email: "",
    github_org_url: "",
    default_sprint_weeks: 2,
    ticket_auto_close_days: 14,
    public_project_directory: true,
    overdue_ticket_alerts: true,
    maintenance_mode: false,
    maintenance_eta_utc: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch("/api/v1/admin/settings");
      const normalized = {
        club_name: data.club_name || "",
        portal_slug: data.portal_slug || "",
        maintainer_contact_email: data.maintainer_contact_email || "",
        github_org_url: data.github_org_url || "",
        default_sprint_weeks: data.default_sprint_weeks ?? 2,
        ticket_auto_close_days: data.ticket_auto_close_days ?? null,
        public_project_directory: Boolean(data.public_project_directory),
        overdue_ticket_alerts: Boolean(data.overdue_ticket_alerts),
        maintenance_mode: Boolean(data.maintenance_mode),
        maintenance_eta_utc: data.maintenance_eta_utc || "",
      };
      setForm(normalized);
      setSavedSnapshot(normalized);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  function handleReset() {
    if (savedSnapshot) {
      setForm(savedSnapshot);
      setError("");
      setNotice("");
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await apiFetch("/api/v1/admin/settings", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      const updated = {
        club_name: data.club_name || "",
        portal_slug: data.portal_slug || "",
        maintainer_contact_email: data.maintainer_contact_email || "",
        github_org_url: data.github_org_url || "",
        default_sprint_weeks: data.default_sprint_weeks,
        ticket_auto_close_days: data.ticket_auto_close_days,
        public_project_directory: Boolean(data.public_project_directory),
        overdue_ticket_alerts: Boolean(data.overdue_ticket_alerts),
        maintenance_mode: Boolean(data.maintenance_mode),
        maintenance_eta_utc: data.maintenance_eta_utc || "",
      };
      setForm(updated);
      setSavedSnapshot(updated);
      await refreshUser();
      setNotice("Club settings saved and recorded in the Audit Log.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell breadcrumb="Admin / Club Settings">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-on-surface">Club Settings</h1>
        <p className="font-body text-body-md text-muted-text">
          Manage club identity details and workspace defaults.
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
          Loading club settings...
        </div>
      ) : (
        <form onSubmit={handleSave} className="flex flex-col gap-6">
          {/* Club Identity */}
          <section className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col gap-5">
            <h2 className="font-headline text-headline-md text-on-surface border-b border-border-subtle pb-3">
              Club Identity
            </h2>

            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded bg-near-black flex items-center justify-center shrink-0">
                <BrandMark size={30} />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="font-label text-label-lg text-on-surface">Club Mark</span>
                <span className="font-body text-body-sm text-muted-text">
                  Default geometric FOSS Club emblem
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="club-name" className="font-label text-label-lg text-on-surface">
                  Club Name
                </label>
                <input
                  id="club-name"
                  type="text"
                  required
                  value={form.club_name}
                  onChange={(e) => setForm((f) => ({ ...f, club_name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="club-slug" className="font-label text-label-lg text-on-surface">
                  Portal Slug
                </label>
                <input
                  id="club-slug"
                  type="text"
                  required
                  value={form.portal_slug}
                  onChange={(e) => setForm((f) => ({ ...f, portal_slug: e.target.value }))}
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle font-mono text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="club-email" className="font-label text-label-lg text-on-surface">
                  Maintainer Contact Email
                </label>
                <input
                  id="club-email"
                  type="email"
                  required
                  value={form.maintainer_contact_email}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, maintainer_contact_email: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="club-github" className="font-label text-label-lg text-on-surface">
                  GitHub Organization
                </label>
                <input
                  id="club-github"
                  type="url"
                  value={form.github_org_url}
                  onChange={(e) => setForm((f) => ({ ...f, github_org_url: e.target.value }))}
                  placeholder="https://github.com/foss-club"
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                />
              </div>
            </div>
          </section>

          {/* Workspace Defaults */}
          <section className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col gap-5">
            <h2 className="font-headline text-headline-md text-on-surface border-b border-border-subtle pb-3">
              Workspace Defaults
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="sprint-weeks" className="font-label text-label-lg text-on-surface">
                  Sprint Duration
                </label>
                <select
                  id="sprint-weeks"
                  value={form.default_sprint_weeks}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, default_sprint_weeks: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                >
                  <option value={1}>1 week</option>
                  <option value={2}>2 weeks</option>
                  <option value={3}>3 weeks</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="ticket-autoclose" className="font-label text-label-lg text-on-surface">
                  Ticket Auto-Close
                </label>
                <select
                  id="ticket-autoclose"
                  value={form.ticket_auto_close_days === null ? "never" : String(form.ticket_auto_close_days)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      ticket_auto_close_days: e.target.value === "never" ? null : Number(e.target.value),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                >
                  <option value="7">7 days</option>
                  <option value="14">14 days</option>
                  <option value="never">Never</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="default-invite-role" className="font-label text-label-lg text-on-surface">
                  Default Invite Role
                </label>
                <input
                  id="default-invite-role"
                  type="text"
                  disabled
                  value="Member"
                  className="w-full px-3 py-2 rounded-sm bg-page-bg border border-border-subtle text-body-md text-muted-text"
                />
              </div>
            </div>

            <div className="flex flex-col gap-3 pt-2">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.public_project_directory}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, public_project_directory: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                />
                <div>
                  <span className="font-label text-label-lg text-on-surface block">
                    Public Project Directory
                  </span>
                  <span className="font-body text-body-sm text-muted-text">
                    Allow visitors on the landing page to view active open-source repositories.
                  </span>
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.overdue_ticket_alerts}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, overdue_ticket_alerts: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                />
                <div>
                  <span className="font-label text-label-lg text-on-surface block">
                    Overdue Ticket Alerts
                  </span>
                  <span className="font-body text-body-sm text-muted-text">
                    Send a daily digest to Club Admins when tickets exceed SLA.
                  </span>
                </div>
              </label>
            </div>
          </section>

          {/* Maintenance Mode */}
          <section className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col gap-4">
            <h2 className="font-headline text-headline-md text-on-surface border-b border-border-subtle pb-3">
              Maintenance Mode
            </h2>
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.maintenance_mode}
                onChange={(e) =>
                  setForm((f) => ({ ...f, maintenance_mode: e.target.checked }))
                }
                className="mt-1 h-4 w-4 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
              />
              <div>
                <span className="font-label text-label-lg text-on-surface block">
                  Enable Maintenance Mode
                </span>
                <span className="font-body text-body-sm text-muted-text">
                  Members see the Maintenance screen and are blocked from signing in. Club Admins retain full access.
                </span>
              </div>
            </label>
            <div className="flex flex-col gap-1.5 max-w-md">
              <label htmlFor="maintenance-eta" className="font-label text-label-lg text-on-surface">
                Expected Return Time (UTC)
              </label>
              <input
                id="maintenance-eta"
                type="text"
                value={form.maintenance_eta_utc}
                onChange={(e) => setForm((f) => ({ ...f, maintenance_eta_utc: e.target.value }))}
                placeholder="Today at 2:00 PM UTC"
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
              />
            </div>
          </section>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-3">
            <button
              type="button"
              onClick={handleReset}
              className="w-full sm:w-auto px-4 py-2 rounded-sm bg-surface text-on-surface border border-border-subtle font-label text-label-lg hover:bg-page-bg"
            >
              Reset Changes
            </button>
            <button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto px-5 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        </form>
      )}
    </AppShell>
  );
}
