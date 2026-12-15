export default function BrandMark({ size = 28, className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="16" height="16" fill="#FFFFFF" />
      <rect x="22" y="2" width="16" height="16" fill="#1DB954" />
      <rect x="2" y="22" width="16" height="16" fill="#FFFFFF" />
      <rect x="22" y="22" width="8" height="8" fill="#FFFFFF" />
      <rect x="30" y="30" width="8" height="8" fill="#1DB954" />
    </svg>
  );
}
