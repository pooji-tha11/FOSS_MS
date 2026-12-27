import { Link } from "react-router-dom";

export default function AccessDeniedPage() {
  return (
    <div className="h-[100dvh] w-full overflow-y-auto overscroll-none bg-surface">
      <main className="relative min-h-[100dvh] w-full bg-surface flex flex-col items-center justify-center p-6 sm:p-8">
      <div className="max-w-md w-full flex flex-col items-center text-center gap-6">
        <div className="inline-flex items-center px-3 py-1 rounded-sm bg-foss-green-tint border border-foss-green">
          <span className="font-mono text-mono-sm text-near-black">403</span>
        </div>
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-display-lg text-on-surface">Access denied</h1>
          <p className="font-body text-body-md text-muted-text">
            You do not have permission to view this page.
          </p>
        </div>
        <Link
          to="/dashboard"
          className="inline-flex items-center justify-center px-5 py-2.5 rounded-sm bg-foss-green text-on-dark font-label text-label-lg hover:bg-foss-green-hover transition-colors duration-state-change"
        >
          Back to dashboard
        </Link>
      </div>
      </main>
    </div>
  );
}
