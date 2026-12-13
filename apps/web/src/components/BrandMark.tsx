import { useId } from "react";

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = "size-7" }: BrandMarkProps) {
  const id = useId();
  const bgId = `${id}-bg`;
  const limeId = `${id}-lime`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1B2018" />
          <stop offset="100%" stopColor="#0E110D" />
        </linearGradient>
        <linearGradient id={limeId} x1="14" y1="14" x2="50" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#B6FF1A" />
          <stop offset="100%" stopColor="#76C900" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14"
        fill={`url(#${bgId})`}
        stroke="#2C3626"
        strokeWidth="2"
      />
      <path
        d="M18 33V22C18 19.7909 19.7909 18 22 18H33"
        stroke={`url(#${limeId})`}
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M46 31V42C46 44.2091 44.2091 46 42 46H31"
        stroke="#E8F3DC"
        strokeOpacity="0.9"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        x="26.5"
        y="26.5"
        width="11"
        height="11"
        rx="2.5"
        transform="rotate(45 32 32)"
        fill={`url(#${limeId})`}
      />
    </svg>
  );
}
