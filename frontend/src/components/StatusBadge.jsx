const VARIANT_CLASSES = {
  green: "bg-foss-green-tint text-near-black",
  blue: "bg-status-blue-tint text-near-black",
  amber: "bg-status-amber-tint text-near-black",
  red: "bg-status-red-tint text-status-red",
  neutral: "bg-page-bg text-muted-text border border-border-subtle",
};

export default function StatusBadge({ label, variant = "neutral" }) {
  const cls = VARIANT_CLASSES[variant] || VARIANT_CLASSES.neutral;
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-label text-label-sm ${cls}`}>
      {label}
    </span>
  );
}
