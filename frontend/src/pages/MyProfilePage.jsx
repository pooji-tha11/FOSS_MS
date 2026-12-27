import { useCallback, useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";

const TABS = [
  { id: "profile", label: "Profile" },
  { id: "security", label: "Security" },
  { id: "notifications", label: "Notifications" },
  { id: "sessions", label: "Sessions" },
];

const NOTIFICATION_ROWS = [
  {
    key: "task_assigned",
    title: "Task assigned to you",
    desc: "When a lead or teammate assigns a task or moves a card to your queue.",
  },
  {
    key: "sprint",
    title: "Sprint updates & retrospectives",
    desc: "Sprint kickoffs, deadline reminders, and retrospective summaries.",
  },
  {
    key: "ticket",
    title: "Ticket replies & status changes",
    desc: "Updates on support or access tickets you opened or follow.",
  },
  {
    key: "mention",
    title: "Mentions & comments",
    desc: "Direct @mentions in task discussions and code review threads.",
  },
  {
    key: "announcement",
    title: "Club announcements",
    desc: "General club meetups, hackathons, and maintainer notices.",
  },
];

export default function MyProfilePage() {
  const { refreshUser } = useAuth();
  const [activeTab, setActiveTab] = useState("profile");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Profile state
  const [profileMeta, setProfileMeta] = useState({ email: "", public_id: "", role_display_name: "" });
  const [fullName, setFullName] = useState("");
  const [bio, setBio] = useState("");
  const [skills, setSkills] = useState([]);
  const [newSkill, setNewSkill] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");

  // Notifications state
  const [prefs, setPrefs] = useState(null);

  // Sessions state
  const [sessions, setSessions] = useState([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch("/api/v1/profile");
      const p = data.profile;
      setProfileMeta({
        email: p.email,
        public_id: p.public_id,
        role_display_name: p.role_display_name,
      });
      setFullName(p.full_name || "");
      setBio(p.bio || "");
      setSkills(p.skills || []);
      setGithubUrl(p.github_url || "");
      setLinkedinUrl(p.linkedin_url || "");
      setPrefs(data.notifications);
      setSessions(data.sessions || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const initialLetter = ((fullName || profileMeta.email || "F").trim()[0] || "F").toUpperCase();

  function addSkill() {
    const cleaned = newSkill.trim();
    if (!cleaned) return;
    if (!skills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkills((prev) => [...prev, cleaned]);
    }
    setNewSkill("");
  }

  function removeSkill(skillToRemove) {
    setSkills((prev) => prev.filter((s) => s !== skillToRemove));
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await apiFetch("/api/v1/profile", {
        method: "PUT",
        body: JSON.stringify({
          full_name: fullName,
          bio,
          skills,
          github_url: githubUrl,
          linkedin_url: linkedinUrl,
        }),
      });
      setFullName(data.profile.full_name);
      setBio(data.profile.bio || "");
      setSkills(data.profile.skills || []);
      setGithubUrl(data.profile.github_url || "");
      setLinkedinUrl(data.profile.linkedin_url || "");
      await refreshUser();
      setNotice("Profile saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveNotifications(e) {
    e.preventDefault();
    if (!prefs) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await apiFetch("/api/v1/profile/notifications", {
        method: "PUT",
        body: JSON.stringify(prefs),
      });
      setPrefs(data.notifications);
      setNotice("Notification preferences saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRevokeSession(sessionId) {
    setError("");
    setNotice("");
    try {
      const data = await apiFetch(`/api/v1/profile/sessions/${sessionId}`, {
        method: "DELETE",
      });
      if (data.revoked_current) {
        await refreshUser();
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      setNotice("Logged out of device.");
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <AppShell breadcrumb="My Profile and Settings">
      <div className="flex flex-col gap-4 border-b border-border-subtle">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            My Profile and Settings
          </h1>
          <p className="font-body text-body-md text-muted-text">
            Manage your club profile, alert preferences, and active devices.
          </p>
        </div>

        <nav aria-label="Settings sections" className="flex items-center gap-4 sm:gap-6 overflow-x-auto overscroll-x-contain max-w-full" role="tablist">
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(t.id);
                  setError("");
                  setNotice("");
                }}
                className={`py-3 border-b-2 font-label text-label-lg whitespace-nowrap transition-colors duration-state-change ${
                  active
                    ? "border-foss-green text-on-surface"
                    : "border-transparent text-muted-text hover:text-on-surface"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </nav>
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
          Loading profile...
        </div>
      ) : (
        <>
          {activeTab === "profile" && (
            <form onSubmit={handleSaveProfile} className="flex flex-col gap-6">
              {/* Identity Circle Card (No avatar upload) */}
              <div className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
                <div
                  aria-label={`Avatar initial ${initialLetter}`}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-near-black text-on-dark flex items-center justify-center font-headline text-headline-lg sm:text-display-lg shrink-0 select-none"
                >
                  {initialLetter}
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="font-title text-title-md text-on-surface">{fullName}</h2>
                    <StatusBadge label={profileMeta.role_display_name} variant="green" />
                  </div>
                  <p className="font-mono text-mono-sm text-muted-text break-all sm:break-normal">
                    {profileMeta.public_id} · {profileMeta.email}
                  </p>
                </div>
              </div>

              {/* Basic Information */}
              <section className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col gap-5">
                <h2 className="font-title text-title-md text-on-surface">Basic information</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="profile-name" className="font-label text-label-lg text-on-surface">
                      Full name
                    </label>
                    <input
                      id="profile-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="profile-role" className="font-label text-label-lg text-on-surface">
                      Club role
                    </label>
                    <input
                      id="profile-role"
                      type="text"
                      disabled
                      value={profileMeta.role_display_name}
                      className="w-full px-3 py-2 rounded-sm bg-page-bg border border-border-subtle text-body-md text-muted-text"
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="profile-bio" className="font-label text-label-lg text-on-surface">
                    Short bio
                  </label>
                  <textarea
                    id="profile-bio"
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Introduce yourself and what you like building..."
                    className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                  />
                </div>
              </section>

              {/* Skills */}
              <section className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col gap-4">
                <div>
                  <h2 className="font-title text-title-md text-on-surface">Skills</h2>
                  <p className="font-body text-body-sm text-muted-text">
                    Add languages, frameworks, or tools you work with.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {skills.map((skill) => (
                    <span
                      key={skill}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-foss-green-tint text-near-black font-label text-label-sm"
                    >
                      {skill}
                      <button
                        type="button"
                        aria-label={`Remove ${skill}`}
                        onClick={() => removeSkill(skill)}
                        className="hover:text-status-red"
                      >
                        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                          close
                        </span>
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full max-w-md">
                  <input
                    type="text"
                    aria-label="Add a skill"
                    value={newSkill}
                    onChange={(e) => setNewSkill(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addSkill();
                      }
                    }}
                    placeholder="Add a skill (e.g. Rust, Docker)..."
                    className="w-full sm:flex-1 px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                  />
                  <button
                    type="button"
                    onClick={addSkill}
                    className="w-full sm:w-auto px-4 py-2 rounded-sm bg-surface border border-near-black font-label text-label-sm text-on-surface hover:bg-page-bg shrink-0"
                  >
                    Add
                  </button>
                </div>
              </section>

              {/* Links */}
              <section className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col gap-5">
                <h2 className="font-title text-title-md text-on-surface">Links</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="profile-github" className="font-label text-label-lg text-on-surface">
                      GitHub URL
                    </label>
                    <input
                      id="profile-github"
                      type="url"
                      value={githubUrl}
                      onChange={(e) => setGithubUrl(e.target.value)}
                      placeholder="https://github.com/username"
                      className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="profile-linkedin" className="font-label text-label-lg text-on-surface">
                      LinkedIn URL
                    </label>
                    <input
                      id="profile-linkedin"
                      type="url"
                      value={linkedinUrl}
                      onChange={(e) => setLinkedinUrl(e.target.value)}
                      placeholder="https://linkedin.com/in/username"
                      className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                    />
                  </div>
                </div>
              </section>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          )}

          {activeTab === "security" && (
            <section className="bg-surface border border-border-subtle rounded p-4 sm:p-6 flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                <div className="flex flex-col gap-1 min-w-0">
                  <h2 className="font-title text-title-md text-on-surface">
                    Two-factor authentication
                  </h2>
                  <p className="font-body text-body-md text-muted-text">
                    2FA coming soon. Mandatory authenticator app (TOTP) and single-use backup codes will be enabled in Phase 4 before deployment.
                  </p>
                </div>
                <div className="shrink-0 self-start sm:self-center">
                  <StatusBadge label="2FA coming soon" variant="amber" />
                </div>
              </div>
            </section>
          )}

          {activeTab === "notifications" && prefs && (
            <form onSubmit={handleSaveNotifications} className="flex flex-col gap-6">
              <section className="bg-surface border border-border-subtle rounded overflow-hidden">
                <div className="p-4 sm:p-6 border-b border-border-subtle">
                  <h2 className="font-title text-title-md text-on-surface">Alert preferences</h2>
                  <p className="font-body text-body-sm text-muted-text">
                    Choose how you want to be notified for club activity.
                  </p>
                </div>
                <div className="w-full overflow-x-auto overscroll-x-contain">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border-subtle bg-page-bg font-label text-label-sm text-muted-text">
                        <th className="px-4 sm:px-6 py-3">Activity</th>
                        <th className="px-3 sm:px-6 py-3 text-center whitespace-nowrap">Email</th>
                        <th className="px-3 sm:px-6 py-3 text-center whitespace-nowrap">In-app</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle">
                      {NOTIFICATION_ROWS.map((row) => {
                        const emailKey = `${row.key}_email`;
                        const inappKey = `${row.key}_inapp`;
                        return (
                          <tr key={row.key}>
                            <td className="px-4 sm:px-6 py-3.5 sm:py-4">
                              <p className="font-label text-label-lg text-on-surface">{row.title}</p>
                              <p className="font-body text-body-sm text-muted-text">{row.desc}</p>
                            </td>
                            <td className="px-3 sm:px-6 py-3.5 sm:py-4 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${row.title} email alert`}
                                checked={Boolean(prefs[emailKey])}
                                onChange={(e) =>
                                  setPrefs((p) => ({ ...p, [emailKey]: e.target.checked }))
                                }
                                className="h-4 w-4 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                              />
                            </td>
                            <td className="px-3 sm:px-6 py-3.5 sm:py-4 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${row.title} in-app alert`}
                                checked={Boolean(prefs[inappKey])}
                                onChange={(e) =>
                                  setPrefs((p) => ({ ...p, [inappKey]: e.target.checked }))
                                }
                                className="h-4 w-4 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          )}

          {activeTab === "sessions" && (
            <section className="bg-surface border border-border-subtle rounded divide-y divide-border-subtle">
              <div className="p-4 sm:p-6">
                <h2 className="font-title text-title-md text-on-surface">Active sessions</h2>
                <p className="font-body text-body-sm text-muted-text">
                  Devices currently signed in to your FOSS Club Portal account.
                </p>
              </div>
              {sessions.length === 0 ? (
                <div className="p-4 sm:p-6 text-body-md text-muted-text">No active sessions found.</div>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <span
                        className="material-symbols-outlined text-[22px] text-on-surface mt-0.5 shrink-0"
                        aria-hidden="true"
                      >
                        laptop_mac
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-label text-label-lg text-on-surface break-words">
                            {s.device_label}
                          </p>
                          {s.is_current && <StatusBadge label="Current session" variant="green" />}
                        </div>
                        <p className="font-mono text-mono-sm text-muted-text break-words">
                          {s.ip_address ? `IP ${s.ip_address} · ` : ""}
                          Last active {s.last_seen_at ? new Date(s.last_seen_at).toLocaleString() : "now"}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevokeSession(s.id)}
                      className="w-full sm:w-auto px-3.5 py-2 rounded-sm bg-surface border border-border-subtle font-label text-label-sm text-status-red hover:bg-status-red-tint shrink-0"
                    >
                      Log out of this device
                    </button>
                  </div>
                ))
              )}
            </section>
          )}
        </>
      )}
    </AppShell>
  );
}
