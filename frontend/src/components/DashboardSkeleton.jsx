export default function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading dashboard">
      {/* Page Header Skeleton */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="font-headline text-headline-lg text-on-surface">Dashboard</h1>
          <div className="h-3.5 w-56 max-w-full rounded-sm bg-skeleton-base animate-pulse" />
        </div>
      </div>

      {/* Top KPI Cards Skeleton (4 Columns) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-full bg-surface border border-border-subtle rounded p-5 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between">
              <div className="h-3.5 w-24 rounded-sm bg-skeleton-base animate-pulse" />
              <div className="w-6 h-6 rounded-sm bg-skeleton-shimmer animate-pulse" />
            </div>
            <div className="h-8 w-16 rounded-sm bg-skeleton-base animate-pulse" />
            <div className="h-3 w-3/4 rounded-sm bg-skeleton-shimmer animate-pulse" />
          </div>
        ))}
      </section>

      {/* Middle Two-Column Skeleton */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 min-w-0 bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between pb-3 border-b border-border-subtle gap-2">
            <div className="h-4 w-36 max-w-full rounded-sm bg-skeleton-base animate-pulse" />
            <div className="h-4 w-20 rounded-sm bg-skeleton-shimmer animate-pulse shrink-0" />
          </div>
          {[1, 2, 3, 4, 5].map((r) => (
            <div key={r} className="py-2 flex items-center justify-between gap-4">
              <div className="h-4 w-2/3 rounded-sm bg-skeleton-base animate-pulse" />
              <div className="h-4 w-20 rounded-sm bg-skeleton-shimmer animate-pulse" />
            </div>
          ))}
        </div>

        <div className="lg:col-span-4 min-w-0 bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col gap-4">
          <div className="h-4 w-28 rounded-sm bg-skeleton-base animate-pulse" />
          {[1, 2, 3].map((r) => (
            <div key={r} className="flex flex-col gap-2">
              <div className="h-3.5 w-3/4 rounded-sm bg-skeleton-base animate-pulse" />
              <div className="h-2 w-full rounded-full bg-skeleton-shimmer animate-pulse" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
