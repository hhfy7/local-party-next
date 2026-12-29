const paths = {
  playlist: 'M3 5h17M3 11h10M3 17h6M15 14v6l5-3z',
  folder: 'M3 18V5h6l2 3h9v3M3 19l3-8h16l-3 8H3Z',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.8 1.8M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.8-1.8',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  close: 'm6 6 12 12M6 18 18 6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v5m0-9v.5',
  chevron: 'm6 9 6 6 6-6',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5',
  invite:
    'M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm6 0v6m-3-3h6',
  check: 'm5 12 4.5 4.5L19 7',
  play: 'm7 4 13 8-13 8Z',
  pause: 'M8 4v16m8-16v16',
  back: 'M4 10a8 8 0 1 1 1 8M4 4v6h6',
  forward: 'M20 10a8 8 0 1 0-1 8m1-14v6h-6',
  volume: 'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  muted: 'M3 9h4l5-4v14l-5-4H3zM16 9l5 6m0-6-5 6',
  fullscreen: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  collapse: 'M9 3v6H3m12-6v6h6m0 6h-6v6m-6 0v-6H3',
  pip: 'M3 5h18v14H3zM12 11h6v5h-6z',
  cast: 'M3 6V4h18v15h-4M3 11a10 10 0 0 1 10 10M3 16a5 5 0 0 1 5 5m-5 0h.01',
  pencil: 'm14.5 5.5 4 4M4 20l4.9-1.2L20 7.7a2.8 2.8 0 0 0-4-4L4.9 14.8 4 20Z',
  film: 'M4 5h16v14H4zM7 5v14m10-14v14M4 9h3m-3 6h3m10-6h3m-3 6h3',
  replace: 'M3 9h13l-3-3m3 3-3 3M21 15H8l3-3m-3 3 3 3',
  captions: 'M3 5h18v14H3zM10 10a2.5 2.5 0 1 0 0 4m7-4a2.5 2.5 0 1 0 0 4',
  download: 'M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4',
  leave: 'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  sidebar: 'M3 5h18v14H3zM15 5v14',
  sliders: 'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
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
