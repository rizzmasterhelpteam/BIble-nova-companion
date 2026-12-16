export function BrandMark({
  size = 28,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      {/* Subtle rising sun rays */}
      <path
        d="M20 5V9M12.5 8.5L14.7 11.4M27.5 8.5L25.3 11.4M8 15.5L11.5 16.5M32 15.5L28.5 16.5"
        stroke="#D4AE68"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Rising sun arc */}
      <path
        d="M14 21C14 17.686 16.686 15 20 15C23.314 15 26 17.686 26 21"
        stroke="#E6C68A"
        strokeWidth="1.8"
        strokeLinecap="round"
        fill="#D4AE68"
        fillOpacity="0.18"
      />
      {/* Open Bible pages */}
      <path
        d="M5 24.5C9.5 22.8 15 23.2 20 26.5C25 23.2 30.5 22.8 35 24.5V33C30.5 31.3 25 31.7 20 34.8C15 31.7 9.5 31.3 5 33V24.5Z"
        stroke="#F6EFDF"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill="#F6EFDF"
        fillOpacity="0.08"
      />
      <path d="M20 26.5V34.8" stroke="#D4AE68" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
