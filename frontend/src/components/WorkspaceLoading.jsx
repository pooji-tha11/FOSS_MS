import BrandMark from "./BrandMark.jsx";

export default function WorkspaceLoading() {
  return (
    <div className="h-[100dvh] w-full overflow-y-auto overscroll-none bg-near-black">
      <main className="relative min-h-[100dvh] w-full bg-near-black flex flex-col items-center justify-center px-6 overflow-hidden">
      <div className="relative z-10 flex flex-col items-center gap-6 max-w-sm w-full">
        <div className="flex items-center gap-3 select-none" aria-label="FOSS Club Portal">
          <BrandMark size={40} />
          <div className="flex flex-col">
            <span className="font-headline text-headline-lg text-on-dark tracking-tight">
              FOSS Club
            </span>
            <span className="font-label text-label-sm text-on-dark-muted">Portal</span>
          </div>
        </div>

        <div className="w-64 flex flex-col items-center gap-3">
          <div
            role="progressbar"
            aria-label="Loading your workspace"
            className="w-full h-1 bg-charcoal rounded-full overflow-hidden"
          >
            <div className="h-full w-2/3 bg-foss-green rounded-full animate-pulse" />
          </div>
          <p aria-live="polite" className="font-body text-body-md text-on-dark-muted text-center">
            Loading your workspace
          </p>
        </div>
      </div>

      {/* Bottom geometric blocks */}
      <div className="pointer-events-none absolute bottom-0 left-0 w-64 h-48 overflow-hidden" aria-hidden="true">
        <div className="absolute bottom-6 left-8 w-8 h-8 bg-foss-green" />
        <div className="absolute bottom-16 left-20 w-5 h-5 bg-charcoal border border-foss-green" />
        <div className="absolute bottom-8 left-32 w-6 h-6 bg-charcoal" />
      </div>
      <div className="pointer-events-none absolute bottom-0 right-0 w-64 h-48 overflow-hidden" aria-hidden="true">
        <div className="absolute bottom-8 right-10 w-9 h-9 bg-charcoal border border-foss-green" />
        <div className="absolute bottom-20 right-24 w-6 h-6 bg-foss-green" />
      </div>
      </main>
    </div>
  );
}
