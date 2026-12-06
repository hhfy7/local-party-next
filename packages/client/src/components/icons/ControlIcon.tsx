const paths = {
  pencil: 'm14.5 5.5 4 4M4 20l4.9-1.2L20 7.7a2.8 2.8 0 0 0-4-4L4.9 14.8 4 20Z',
  film: 'M4 5h16v14H4zM7 5v14m10-14v14M4 9h3m-3 6h3m10-6h3m-3 6h3',
  replace: 'M3 9h13l-3-3m3 3-3 3M21 15H8l3-3m-3 3 3 3',
  captions: 'M3 5h18v14H3zM10 10a2.5 2.5 0 1 0 0 4m7-4a2.5 2.5 0 1 0 0 4',
  download: 'M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4',
  leave: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  sidebar: 'M3 5h18v14H3zM15 5v14',
  moon: 'M20.7 14A8.8 8.8 0 0 1 10 3.3 8.8 8.8 0 1 0 20.7 14Z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  system: 'M3 4h18v13H3zM12 17v3m-4 0h8',
} as const

export function ControlIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
