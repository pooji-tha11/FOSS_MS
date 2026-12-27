import { useEffect, useState } from "react";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const SUBJECT_OPTIONS = [
  "Account & Permissions",
  "Sprint or Project Support",
  "Report a Portal Bug",
  "Code of Conduct Inquiry",
  "Other",
];

export default function HelpContactPage() {
  const [faqs, setFaqs] = useState([]);
  const [openFaqId, setOpenFaqId] = useState("raise-ticket");
  const [subject, setSubject] = useState(SUBJECT_OPTIONS[0]);
  const [customSubject, setCustomSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [error, setError] = useState("");
  const [cocOpen, setCocOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/v1/help/faqs")
      .then((data) => {
        if (!cancelled) {
          setFaqs(data.faqs || []);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Could not load help guide.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    const resolvedSubject =
      subject === "Other" ? customSubject.trim() || "Other Inquiry" : subject;
    if (!message.trim()) return;

    setSubmitting(true);
    setSuccessMsg("");
    setError("");
    try {
      const res = await apiFetch("/api/v1/help/contact", {
        method: "POST",
        body: JSON.stringify({
          subject: resolvedSubject,
          message: message.trim(),
        }),
      });
      setMessage("");
      setCustomSubject("");
      setSuccessMsg(
        res.notified_admin_count > 0
          ? `Your message was sent to the Club Admins (${res.remaining_quota} remaining in this window).`
          : "Your message was saved, but there are no other active Club Admins to notify."
      );
    } catch (err) {
      setError(err.message || "Could not send message to admins.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell breadcrumb="Help and Contact">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="font-headline text-headline-lg text-on-surface">Help and Contact</h1>
          <p className="font-body text-body-md text-muted-text mt-1">
            Quick answers for common portal workflows and a direct line to the club maintainers.
          </p>
        </div>

        {/* Frequently Asked Questions (no password-reset FAQ) */}
        <section className="bg-surface border border-border-subtle rounded-md overflow-hidden">
          <div className="px-5 py-4 border-b border-border-subtle">
            <h2 className="font-headline text-headline-md text-on-surface">
              Frequently asked questions
            </h2>
          </div>
          <div className="divide-y divide-border-subtle">
            {faqs.map((faq) => {
              const isOpen = openFaqId === faq.id;
              return (
                <div key={faq.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-page-bg transition-colors duration-state-change"
                  >
                    <span className="font-title text-title-md text-on-surface">
                      {faq.question}
                    </span>
                    <span className="material-symbols-outlined text-[20px] text-muted-text shrink-0" aria-hidden="true">
                      {isOpen ? "expand_less" : "expand_more"}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 font-body text-body-md text-body-text">
                      {faq.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Message the admins */}
        <section className="bg-surface border border-border-subtle rounded-md p-5 space-y-4">
          <div>
            <h2 className="font-headline text-headline-md text-on-surface">
              Message the admins
            </h2>
            <p className="font-body text-body-sm text-muted-text mt-1">
              Questions about permissions, club events, or portal access? Send a note directly to the admin team.
            </p>
          </div>

          {successMsg && (
            <div className="p-3 rounded-sm bg-foss-green-tint border border-foss-green/40 text-body-sm text-on-surface">
              {successMsg}
            </div>
          )}
          {error && (
            <div className="p-3 rounded-sm bg-status-red-tint border border-status-red/30 text-body-sm text-status-red">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-label text-label-sm text-on-surface mb-1">
                  Subject
                </label>
                <select
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full h-10 px-3 rounded-sm border border-border-subtle bg-surface text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
                >
                  {SUBJECT_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              {subject === "Other" && (
                <div>
                  <label className="block font-label text-label-sm text-on-surface mb-1">
                    Custom subject
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={customSubject}
                    onChange={(e) => setCustomSubject(e.target.value)}
                    placeholder="Short topic summary..."
                    className="w-full h-10 px-3 rounded-sm border border-border-subtle bg-page-bg text-body-sm text-on-surface focus:outline-none focus:border-foss-green"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block font-label text-label-sm text-on-surface mb-1">
                Message
              </label>
              <textarea
                rows={4}
                required
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe your question or issue for the Club Admins..."
                className="w-full px-3 py-2 rounded-sm border border-border-subtle bg-page-bg text-body-md text-on-surface focus:outline-none focus:border-foss-green"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-foss-green hover:bg-foss-green-hover text-on-dark font-label text-label-sm disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                send
              </span>
              {submitting ? "Sending..." : "Send"}
            </button>
          </form>
        </section>

        {/* Code of Conduct link card */}
        <button
          type="button"
          onClick={() => setCocOpen(true)}
          className="w-full bg-surface border border-border-subtle rounded-md p-4 flex items-center justify-between gap-4 hover:border-foss-green/60 transition-colors duration-state-change text-left"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-sm bg-page-bg border border-border-subtle flex items-center justify-center text-on-surface">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                gavel
              </span>
            </div>
            <div>
              <h3 className="font-title text-title-md text-on-surface">Code of Conduct</h3>
              <p className="font-body text-body-sm text-muted-text">
                Community standards and reporting guidelines
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-[20px] text-muted-text" aria-hidden="true">
            arrow_forward
          </span>
        </button>

        {cocOpen && (
          <div className="fixed inset-0 z-50 bg-near-black/50 flex items-center justify-center p-4">
            <div className="bg-surface border border-border-subtle rounded-md max-w-lg w-full p-6 space-y-4 shadow-lg">
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-headline-md text-on-surface">
                  FOSS Club Code of Conduct
                </h2>
                <button
                  type="button"
                  onClick={() => setCocOpen(false)}
                  aria-label="Close"
                  className="p-1 rounded-sm text-muted-text hover:text-on-surface"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>
              <div className="space-y-2.5 font-body text-body-sm text-body-text">
                <p>
                  All members, maintainers, and guests collaborate respectfully across project boards, code reviews, retrospectives, and tickets.
                </p>
                <p>
                  Harassment, discrimination, unauthorized access attempts, or sharing private leave/access ticket details is not tolerated.
                </p>
                <p>
                  Use the <strong>Code of Conduct Inquiry</strong> subject above to reach Club Admins confidentially.
                </p>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setCocOpen(false)}
                  className="px-4 py-2 rounded-sm bg-near-black text-on-dark font-label text-label-sm"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
