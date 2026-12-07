export function PortalLogo({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M20 3L35 9V20C35 28.8 28.6 35.4 20 37.5C11.4 35.4 5 28.8 5 20V9L20 3Z"
        fill="#E0F4FD"
        stroke="#0095D9"
        strokeWidth="2"
      />
      <path d="M12 16L20 12L28 16L20 20L12 16Z" fill="#0095D9" />
      <path
        d="M14 19V25.5C14 26.8 16.7 28 20 28C23.3 28 26 26.8 26 25.5V19"
        stroke="#007AB8"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
