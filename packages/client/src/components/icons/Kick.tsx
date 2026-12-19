/**
 * Kick/Remove user icon
 */
interface KickIconProps {
  className?: string
}

export const KickIcon = ({ className = 'h-4 w-4' }: KickIconProps) => (
  <svg
    className={className}
    fill="none"
    viewBox="0 0 24 24"
    stroke="currentColor"
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.75}
      d="M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1m0-10h5"
    />
  </svg>
)
