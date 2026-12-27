import logoBadge from "../assets/logo-mark-badge.png";

/** Club logo on a white badge, so its black tiles stay visible on dark surfaces. */
export default function BrandMark({ size = 28, className = "" }) {
  return (
    <img src={logoBadge} width={size} height={size} alt="" className={`shrink-0 max-w-none ${className}`} />
  );
}
