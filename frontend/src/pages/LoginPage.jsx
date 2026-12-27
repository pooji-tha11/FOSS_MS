import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import logoFull from "../assets/logo-full.png";
import BrandMark from "../components/BrandMark.jsx";
import { useAuth } from "../context/AuthContext.jsx";

export default function LoginPage() {
  const { user, maintenance, loginWithDev } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    if (maintenance?.maintenance_mode && user.role !== "club_admin") {
      return <Navigate to="/maintenance" replace />;
    }
    return <Navigate to={user.onboarding_completed ? "/dashboard" : "/onboarding/profile"} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const signedInUser = await loginWithDev(email, password);
      if (signedInUser && !signedInUser.onboarding_completed) {
        navigate("/onboarding/profile");
      } else {
        navigate("/dashboard");
      }
    } catch (err) {
      if (err.status === 503) {
        navigate("/maintenance");
        return;
      }
      setError(err.message || "Incorrect email or password");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="h-[100dvh] w-full overflow-y-auto overscroll-none bg-surface">
      <main className="min-h-[100dvh] w-full grid grid-cols-1 lg:grid-cols-2">
        {/* Left Half: Near-Black Brand Panel with Blocky Green Geometric Art */}
        <section className="relative w-full min-w-0 bg-near-black text-on-dark p-6 sm:p-10 lg:p-16 flex flex-col justify-between min-h-0 lg:min-h-[100dvh] overflow-hidden">
        <div className="relative z-10 inline-flex items-center gap-3 w-fit">
          <BrandMark size={44} />
          <span className="font-headline text-headline-md text-on-dark">FOSS Club</span>
        </div>

        <div className="relative z-10 flex flex-col gap-6 sm:gap-8 my-auto py-6 sm:py-10 max-w-md">
          <div className="flex flex-col gap-3">
            <h2 className="font-display text-headline-lg sm:text-display-lg text-on-dark">Your club workspace</h2>
            <p className="font-body text-body-md text-on-dark-muted">
              Coordinate sprints, track open issues, and ship campus open-source projects in one place.
            </p>
          </div>

          <div aria-hidden="true">
            <svg viewBox="0 0 360 120" className="w-full max-w-sm h-auto" fill="none">
              <rect x="0" y="72" width="32" height="32" fill="#1DB954" />
              <rect x="40" y="72" width="32" height="32" fill="#1F2421" stroke="#1DB954" strokeWidth="2" />
              <rect x="40" y="32" width="32" height="32" fill="#1DB954" />
              <rect x="80" y="72" width="24" height="24" fill="#148F3F" />
              <rect x="116" y="48" width="40" height="40" fill="#1DB954" />
              <rect x="116" y="96" width="20" height="20" fill="#1F2421" />
              <rect x="164" y="24" width="24" height="24" fill="#1DB954" />
              <rect x="164" y="56" width="32" height="32" fill="#1F2421" stroke="#1DB954" strokeWidth="2" />
              <rect x="208" y="64" width="28" height="28" fill="#148F3F" />
              <rect x="244" y="36" width="36" height="36" fill="#1DB954" />
              <rect x="244" y="80" width="24" height="24" fill="#1F2421" />
              <rect x="288" y="64" width="20" height="20" fill="#1DB954" />
            </svg>
          </div>
        </div>

        <p className="relative z-10 font-body text-body-sm text-on-dark-muted">
          FOSS Club Portal · Student Open Source Collective
        </p>

        <div className="hidden sm:block pointer-events-none absolute bottom-0 right-0 w-40 h-32" aria-hidden="true">
          <div className="absolute bottom-6 right-8 w-8 h-8 bg-foss-green" />
          <div className="absolute bottom-16 right-16 w-5 h-5 bg-charcoal border border-foss-green" />
          <div className="absolute bottom-4 right-24 w-4 h-4 bg-foss-green-hover" />
        </div>
      </section>

      {/* Right Half: White Login Form */}
      <section className="w-full min-w-0 bg-surface flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <div className="w-full max-w-sm flex flex-col gap-6">
          <img
            src={logoFull}
            width={957}
            height={1021}
            alt="FOSS Club, Chennai Institute of Technology"
            className="hidden lg:block w-36 h-auto self-center"
          />
          <div className="flex flex-col gap-1.5">
            <span className="font-mono text-mono-sm text-foss-green-hover">
              DEV LOGIN · ENV=development
            </span>
            <h1 className="font-headline text-headline-lg text-on-surface">Welcome back</h1>
            <p className="font-body text-body-md text-muted-text">
              Sign in with your club email to continue.
            </p>
          </div>

          {maintenance?.maintenance_mode && (
            <div className="p-3.5 rounded-sm bg-status-amber-tint border border-status-amber text-near-black text-body-sm">
              Portal maintenance mode is active. Only Club Admins can sign in right now.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-sm bg-status-red-tint border border-status-red text-status-red"
            >
              <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">
                error
              </span>
              <div className="flex flex-col gap-0.5">
                <span className="font-label text-label-sm font-semibold">{error}</span>
                <span className="font-body text-body-sm">
                  Check your email and DEV_LOGIN_PASSWORD in .env.
                </span>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="font-label text-label-lg text-on-surface">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@test.local"
                className="w-full px-3 py-2 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface placeholder:text-muted-text focus:outline-none focus:border-foss-green focus:ring-1 focus:ring-foss-green"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="font-label text-label-lg text-on-surface">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your dev password"
                  className="w-full px-3 py-2 pr-10 rounded-sm bg-surface border border-border-subtle text-body-md text-on-surface placeholder:text-muted-text focus:outline-none focus:border-foss-green focus:ring-1 focus:ring-foss-green"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label="Toggle password visibility"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-text hover:text-on-surface"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    {showPassword ? "visibility_off" : "visibility"}
                  </span>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 w-full inline-flex items-center justify-center px-4 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover transition-colors duration-state-change disabled:opacity-60"
            >
              {submitting ? "Signing in..." : "Log in"}
            </button>
          </form>

          <p className="font-body text-body-sm text-muted-text text-center">
            Access is by invitation from a club admin
          </p>
        </div>
      </section>
      </main>
    </div>
  );
}
