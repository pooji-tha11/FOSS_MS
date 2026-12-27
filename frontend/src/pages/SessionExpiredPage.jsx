import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";

export default function SessionExpiredPage() {
  const { clearSessionExpired } = useAuth();

  useEffect(() => {
    return () => clearSessionExpired();
  }, [clearSessionExpired]);

  return (
    <div className="h-[100dvh] w-full overflow-y-auto overscroll-none bg-surface">
      <main className="relative min-h-[100dvh] w-full bg-surface flex flex-col items-center justify-center p-6 sm:p-8 overflow-hidden">
      <div className="pointer-events-none absolute top-0 left-0 w-56 h-44" aria-hidden="true">
        <div className="absolute top-6 left-8 w-8 h-8 bg-near-black" />
        <div className="absolute top-6 left-20 w-6 h-6 bg-foss-green" />
      </div>
      <div className="pointer-events-none absolute bottom-0 right-0 w-56 h-44" aria-hidden="true">
        <div className="absolute bottom-8 right-10 w-9 h-9 bg-foss-green" />
        <div className="absolute bottom-8 right-24 w-6 h-6 bg-near-black" />
      </div>

      <div className="relative z-10 max-w-md w-full flex flex-col items-center text-center gap-6">
        <div className="w-12 h-12 rounded-sm bg-foss-green-tint border border-foss-green flex items-center justify-center">
          <span className="material-symbols-outlined text-[24px] text-near-black" aria-hidden="true">
            schedule
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="font-display text-display-lg text-on-surface">Session expired</h1>
          <p className="font-body text-body-md text-muted-text">
            Your session timed out or was revoked for security. Sign back in to return to your workspace.
          </p>
        </div>

        <Link
          to="/login"
          onClick={clearSessionExpired}
          className="inline-flex items-center justify-center px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover transition-colors duration-state-change"
        >
          Log in again
        </Link>
      </div>
      </main>
    </div>
  );
}
