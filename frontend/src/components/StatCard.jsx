export default function StatCard({ label, value, icon, subtext }) {
  return (
    <article className="h-full bg-surface border border-border-subtle rounded p-5 flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between">
        <span className="font-label text-label-sm text-muted-text">{label}</span>
        {icon && (
          <span className="material-symbols-outlined text-[18px] text-muted-text" aria-hidden="true">
            {icon}
          </span>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-headline text-headline-lg text-on-surface tabular-nums">
          {value}
        </span>
        {subtext && <span className="font-body text-body-sm text-muted-text">{subtext}</span>}
      </div>
    </article>
  );
}
