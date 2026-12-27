import { useEffect, useState } from "react";
import { apiFetch } from "../utils/api.js";

export default function InviteMemberModal({ open, onClose, onInvited }) {
  const [emailsText, setEmailsText] = useState("");
  const [role, setRole] = useState("member");
  const [projectIds, setProjectIds] = useState([]);
  const [availableProjects, setAvailableProjects] = useState([]);
  const [personalMessage, setPersonalMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [sentList, setSentList] = useState(null);

  useEffect(() => {
    if (!open) return;
    apiFetch("/api/v1/projects/pickable")
      .then((d) => setAvailableProjects(d.items || []))
      .catch(() => setAvailableProjects([]));
  }, [open]);

  if (!open) return null;

  function toggleProject(id) {
    setProjectIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function handleClose() {
    setError("");
    setSentList(null);
    setEmailsText("");
    setRole("member");
    setProjectIds([]);
    setPersonalMessage("");
    onClose();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    const emails = emailsText
      .split(/[\s,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (emails.length === 0) {
      setError("Enter at least one email address.");
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiFetch("/api/v1/admin/members/invite", {
        method: "POST",
        body: JSON.stringify({
          emails,
          role,
          project_ids: projectIds,
          personal_message: personalMessage.trim() || null,
        }),
      });
      setSentList(data.invited || []);
      onInvited();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-near-black/50 flex items-center justify-center p-0 sm:p-4 z-40">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-modal-title"
        className="w-full h-full sm:h-auto sm:max-w-lg sm:max-h-[90vh] bg-surface border border-border-subtle rounded-none sm:rounded overflow-hidden shadow-lg flex flex-col"
      >
        <div className="px-4 sm:px-6 py-4 border-b border-border-subtle flex items-center justify-between gap-4 shrink-0">
          <h2 id="invite-modal-title" className="font-title text-title-md text-on-surface">
            {sentList ? "Invitations sent" : "Invite members"}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close modal"
            className="inline-flex items-center justify-center w-8 h-8 rounded-sm text-muted-text hover:text-on-surface hover:bg-page-bg"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        {sentList ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 flex flex-col gap-5">
            <p className="font-body text-body-md text-muted-text">
              Each recipient has been issued a 7-day onboarding invitation (printed to the backend console in development).
            </p>
            <ul className="divide-y divide-border-subtle border border-border-subtle rounded-sm">
              {sentList.map((item) => (
                <li key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-body text-body-md text-on-surface truncate">{item.email}</p>
                    <p className="font-body text-body-sm text-muted-text">{item.role_display_name}</p>
                  </div>
                  <span className="material-symbols-outlined text-[20px] text-foss-green" aria-hidden="true">
                    check_circle
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 flex flex-col gap-4">
            {error && (
              <div className="px-3.5 py-2.5 rounded-sm bg-status-red-tint border border-status-red text-body-sm text-status-red">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="invite-emails" className="font-label text-label-lg text-on-surface">
                Email addresses
              </label>
              <textarea
                id="invite-emails"
                rows={3}
                required
                value={emailsText}
                onChange={(e) => setEmailsText(e.target.value)}
                placeholder="arjun.k@fossclub.edu, meera.s@fossclub.edu"
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green focus:ring-1 focus:ring-foss-green"
              />
              <span className="font-body text-body-sm text-muted-text">
                Separate multiple email addresses with commas or new lines.
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="invite-role" className="font-label text-label-lg text-on-surface">
                Role
              </label>
              <select
                id="invite-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
              >
                <option value="member">Member</option>
                <option value="club_admin">Club Admin</option>
              </select>
            </div>

            {availableProjects.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="font-label text-label-lg text-on-surface">Add to projects</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto p-2 rounded-sm border border-border-subtle bg-page-bg">
                  {availableProjects.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-body-sm text-on-surface cursor-pointer">
                      <input
                        type="checkbox"
                        checked={projectIds.includes(p.id)}
                        onChange={() => toggleProject(p.id)}
                        className="rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                      />
                      <span className="truncate">
                        <span className="font-mono text-[11px] text-muted-text mr-1">{p.key}</span>
                        {p.name}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="invite-message" className="font-label text-label-lg text-on-surface">
                Personal message (optional)
              </label>
              <textarea
                id="invite-message"
                rows={2}
                value={personalMessage}
                onChange={(e) => setPersonalMessage(e.target.value)}
                placeholder="Welcome to the FOSS Club Portal!"
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-border-subtle">
              <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-muted-text">
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  schedule
                </span>
                Invitation links expire in 7 days
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 rounded-sm bg-surface text-on-surface border border-border-subtle font-label text-label-lg hover:bg-page-bg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
                >
                  {submitting ? "Sending..." : "Send invitations"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
