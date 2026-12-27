import { useState } from "react";
import { Link } from "react-router-dom";
import BrandMark from "../components/BrandMark.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { getCookie } from "../utils/api.js";

export default function MaintenancePage() {
  const { maintenance, logout } = useAuth();
  const [signedIn, setSignedIn] = useState(() => Boolean(getCookie("foss_csrf")));
  const eta = maintenance?.maintenance_eta_utc || "Shortly (UTC)";

  async function handleLogout() {
    await logout();
    setSignedIn(Boolean(getCookie("foss_csrf")));
  }

  return (
    <div className="h-[100dvh] w-full overflow-y-auto overscroll-none bg-near-black">
      <main className="relative min-h-[100dvh] w-full bg-near-black flex flex-col items-center justify-center px-6 py-12 overflow-hidden">
      <div className="pointer-events-none absolute bottom-0 left-0 w-56 h-44" aria-hidden="true">
        <div className="absolute bottom-6 left-8 w-8 h-8 bg-foss-green" />
        <div className="absolute bottom-16 left-20 w-5 h-5 bg-charcoal border border-foss-green" />
      </div>
      <div className="pointer-events-none absolute bottom-0 right-0 w-56 h-44" aria-hidden="true">
        <div className="absolute bottom-8 right-10 w-9 h-9 bg-charcoal border border-foss-green" />
        <div className="absolute bottom-20 right-24 w-6 h-6 bg-foss-green" />
      </div>

      <div className="relative z-10 max-w-lg w-full flex flex-col items-center text-center gap-6">
        <div className="flex items-center gap-3 select-none">
          <BrandMark size={36} />
          <span className="font-headline text-headline-md text-on-dark">FOSS Club</span>
        </div>

        <div className="flex flex-col gap-3">
          <h1 className="font-display text-display-lg text-on-dark">
            We are upgrading the portal
          </h1>
          <p className="font-body text-body-md text-on-dark-muted">
            Scheduled maintenance is currently underway. Club members will regain access once maintenance finishes.
          </p>
        </div>

        <div className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded bg-charcoal border border-foss-green">
          <span className="material-symbols-outlined text-[18px] text-foss-green" aria-hidden="true">
            schedule
          </span>
          <span className="font-label text-label-lg text-on-dark tabular-nums">
            Expected back online: {eta}
          </span>
        </div>

        <div className="flex items-center gap-6 pt-2">
          <Link to="/login" className="font-label text-label-sm text-foss-green hover:underline">
            Club Admin sign in
          </Link>
          {signedIn && (
            <button
              type="button"
              onClick={handleLogout}
              className="font-label text-label-sm text-on-dark-muted hover:underline"
            >
              Log out
            </button>
          )}
        </div>
      </div>
      </main>
    </div>
  );
}
