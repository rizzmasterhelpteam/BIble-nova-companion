export function BrandMark({
  size = 28,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src="/assets/brand/bible-voice.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      decoding="sync"
      className={`shrink-0 ${className}`}
    />
  );
}
