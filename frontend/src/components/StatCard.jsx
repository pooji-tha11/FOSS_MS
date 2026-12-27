export default function StatCard({ label, value, icon, subtext, subtitle }) {
  const metaText = subtext ?? subtitle;
  return (
    <article className="h-full w-full min-w-0 bg-surface border border-border-subtle rounded p-4 sm:p-5 flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="font-label text-label-sm text-muted-text truncate">{label}</span>
        {icon && (
          <span className="material-symbols-outlined text-[18px] text-muted-text shrink-0" aria-hidden="true">
            {icon}
          </span>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2 flex-wrap min-w-0">
        <span className="font-headline text-headline-lg text-on-surface tabular-nums break-words">
          {value}
        </span>
        {metaText && <span className="font-body text-body-sm text-muted-text">{metaText}</span>}
      </div>
    </article>
  );
}
