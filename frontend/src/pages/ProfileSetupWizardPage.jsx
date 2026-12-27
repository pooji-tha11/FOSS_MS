import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import logoMark from "../assets/logo-mark.png";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";

const PRESET_SKILLS = [
  "Linux",
  "Python",
  "Rust",
  "TypeScript",
  "Go",
  "Docker",
  "UI/UX Design",
  "Documentation",
  "Security",
  "Self-Hosting",
];

export default function ProfileSetupWizardPage() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState(1);
  const [bio, setBio] = useState("");
  const [githubUsername, setGithubUsername] = useState("");
  const [skills, setSkills] = useState([]);
  const [customSkill, setCustomSkill] = useState("");
  const [availableProjects, setAvailableProjects] = useState([]);
  const [projectIds, setProjectIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch("/api/v1/projects/pickable")
      .then((d) => setAvailableProjects(d.items || []))
      .catch(() => setAvailableProjects([]));
  }, []);

  const initialLetter = ((user?.full_name || user?.email || "F").trim()[0] || "F").toUpperCase();

  function toggleSkill(skill) {
    setSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  }

  function toggleProject(id) {
    setProjectIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function addCustomSkill() {
    const cleaned = customSkill.trim();
    if (!cleaned) return;
    if (!skills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkills((prev) => [...prev, cleaned]);
    }
    setCustomSkill("");
  }

  async function submitOnboarding(skip) {
    setSubmitting(true);
    setError("");
    try {
      await apiFetch("/api/v1/profile/onboarding", {
        method: "POST",
        body: JSON.stringify({
          bio: skip ? null : bio,
          github_username: skip ? null : githubUsername,
          skills: skip ? [] : skills,
          project_ids: skip ? [] : projectIds,
          skip,
        }),
      });
      await refreshUser();
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="h-[100dvh] w-full bg-page-bg flex flex-col overflow-hidden overscroll-none">
      <header className="h-16 bg-surface border-b border-border-subtle px-4 sm:px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <img src={logoMark} width={32} height={32} alt="" className="shrink-0" />
          <span className="font-title text-title-md text-on-surface">FOSS Club</span>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={() => submitOnboarding(true)}
          className="font-label text-label-lg text-muted-text hover:text-on-surface"
        >
          Skip for now
        </button>
      </header>

      <main className="flex-1 min-h-0 w-full overflow-y-auto overscroll-contain p-4 sm:p-6">
        <div className="w-full max-w-2xl mx-auto flex flex-col gap-6">
          {/* 3-Step Progress Indicator */}
          <nav aria-label="Setup steps" className="bg-surface border border-border-subtle rounded p-4">
            <ol className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                { num: 1, title: "Bio & GitHub", sub: "Introduce yourself" },
                { num: 2, title: "Skills & Interests", sub: "Pick your stack" },
                { num: 3, title: "First Projects", sub: "Join a team" },
              ].map((item) => (
                <li key={item.num}>
                  <button
                    type="button"
                    onClick={() => setStep(item.num)}
                    className="w-full flex items-center gap-3 text-left"
                  >
                    <span
                      className={`w-7 h-7 rounded-full font-mono text-mono-sm flex items-center justify-center shrink-0 ${
                        step === item.num
                          ? "bg-foss-green text-near-black"
                          : step > item.num
                            ? "bg-foss-green-tint text-near-black"
                            : "bg-page-bg border border-border-subtle text-muted-text"
                      }`}
                    >
                      {item.num}
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="font-label text-label-sm text-on-surface truncate">
                        {item.title}
                      </span>
                      <span className="font-body text-body-sm text-muted-text truncate">
                        {item.sub}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          {/* Wizard Card */}
          <section className="bg-surface border border-border-subtle rounded p-4 sm:p-8 flex flex-col gap-6">
            {error && (
              <div role="alert" className="px-4 py-3 rounded-sm bg-status-red-tint border border-status-red text-body-sm text-status-red">
                {error}
              </div>
            )}

            {step === 1 && (
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <h1 className="font-headline text-headline-lg text-on-surface">
                    Set up your profile
                  </h1>
                  <p className="font-body text-body-md text-muted-text">
                    Add a short bio and GitHub handle so teammates know who you are.
                  </p>
                </div>

                {/* First-letter initial circle (no avatar upload) */}
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-full bg-near-black text-on-dark flex items-center justify-center font-headline text-headline-lg shrink-0">
                    {initialLetter}
                  </div>
                  <div>
                    <p className="font-title text-title-md text-on-surface">{user?.full_name}</p>
                    <p className="font-mono text-mono-sm text-muted-text">{user?.email}</p>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="setup-bio" className="font-label text-label-lg text-on-surface">
                    Short bio
                  </label>
                  <textarea
                    id="setup-bio"
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="CS sophomore interested in Linux kernels, Rust CLI tools, and campus self-hosting."
                    className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="setup-github" className="font-label text-label-lg text-on-surface">
                    GitHub or GitLab username
                  </label>
                  <input
                    id="setup-github"
                    type="text"
                    value={githubUsername}
                    onChange={(e) => setGithubUsername(e.target.value)}
                    placeholder="@ananyarao"
                    className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                  />
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitOnboarding(true)}
                    className="font-label text-label-lg text-muted-text hover:text-on-surface"
                  >
                    Skip setup
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover"
                  >
                    Continue
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      arrow_forward
                    </span>
                  </button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-headline-lg text-on-surface">
                    Skills and interests
                  </h2>
                  <p className="font-body text-body-md text-muted-text">
                    Select technologies and areas you want to work on.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  {PRESET_SKILLS.map((skill) => {
                    const selected = skills.includes(skill);
                    return (
                      <button
                        key={skill}
                        type="button"
                        onClick={() => toggleSkill(skill)}
                        className={`px-3.5 py-1.5 rounded-full font-label text-label-sm border transition-colors ${
                          selected
                            ? "bg-foss-green-tint border-foss-green text-near-black"
                            : "bg-surface border-border-subtle text-body-text hover:bg-page-bg"
                        }`}
                      >
                        {skill}
                      </button>
                    );
                  })}
                  {skills
                    .filter((s) => !PRESET_SKILLS.includes(s))
                    .map((custom) => (
                      <button
                        key={custom}
                        type="button"
                        onClick={() => toggleSkill(custom)}
                        className="px-3.5 py-1.5 rounded-full font-label text-label-sm border bg-foss-green-tint border-foss-green text-near-black"
                      >
                        {custom} ×
                      </button>
                    ))}
                </div>

                <div className="flex items-center gap-2 max-w-sm">
                  <input
                    type="text"
                    value={customSkill}
                    onChange={(e) => setCustomSkill(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addCustomSkill();
                      }
                    }}
                    placeholder="Add another skill..."
                    className="flex-1 px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface focus:outline-none focus:border-foss-green"
                  />
                  <button
                    type="button"
                    onClick={addCustomSkill}
                    className="px-3.5 py-2 rounded-sm bg-surface border border-near-black font-label text-label-sm hover:bg-page-bg"
                  >
                    Add
                  </button>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-sm bg-surface border border-border-subtle font-label text-label-lg text-on-surface hover:bg-page-bg"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      arrow_back
                    </span>
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover"
                  >
                    Continue
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      arrow_forward
                    </span>
                  </button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-headline-lg text-on-surface">
                    Pick your first project interests
                  </h2>
                  <p className="font-body text-body-md text-muted-text">
                    Join active club-wide projects to see their teams and boards.
                  </p>
                </div>

                {availableProjects.length === 0 ? (
                  <p className="font-body text-body-md text-muted-text">
                    No open club projects available yet—you can join projects anytime from the Projects page.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {availableProjects.map((proj) => {
                      const checked = projectIds.includes(proj.id);
                      return (
                        <label
                          key={proj.id}
                          className={`p-4 rounded border cursor-pointer flex items-start gap-3 transition-colors ${
                            checked
                              ? "border-foss-green bg-foss-green-tint/40"
                              : "border-border-subtle bg-surface hover:bg-page-bg"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleProject(proj.id)}
                            className="mt-1 rounded-sm border-border-subtle text-foss-green focus:ring-foss-green"
                          />
                          <div className="min-w-0">
                            <p className="font-title text-title-md text-on-surface truncate">
                              {proj.name}
                            </p>
                            <p className="font-mono text-[11px] text-muted-text">
                              {proj.key}
                              {proj.tech_stack?.length ? ` · ${proj.tech_stack.slice(0, 2).join(", ")}` : ""}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-sm bg-surface border border-border-subtle font-label text-label-lg text-on-surface hover:bg-page-bg"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      arrow_back
                    </span>
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitOnboarding(false)}
                    className="px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover disabled:opacity-60"
                  >
                    {submitting ? "Saving..." : "Finish setup"}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
