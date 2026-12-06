/** Original decorative artwork; no video frames are sampled. */
export function CinemaArtwork() {
  return (
    <div className="cinema-art" aria-hidden="true">
      <div className="art-orbit" />
      <div className="art-screen">
        <svg viewBox="0 0 720 440" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id="sky" x1="0" y1="0" x2="0.7" y2="1">
              <stop stopColor="#252c55" />
              <stop offset=".58" stopColor="#8c7583" />
              <stop offset="1" stopColor="#e1af8e" />
            </linearGradient>
            <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#393c57" />
              <stop offset="1" stopColor="#131a2d" />
            </linearGradient>
            <radialGradient id="moon">
              <stop stopColor="#fff2d4" />
              <stop offset="1" stopColor="#e7b58e" />
            </radialGradient>
          </defs>
          <path fill="url(#sky)" d="M0 0h720v440H0z" />
          <g fill="#f2e8dc" opacity=".75">
            <circle cx="85" cy="52" r="1.5" />
            <circle cx="160" cy="120" r="1" />
            <circle cx="375" cy="45" r="1.3" />
            <circle cx="620" cy="47" r="1" />
            <circle cx="299" cy="81" r=".8" />
            <circle cx="684" cy="112" r="1.5" />
          </g>
          <circle cx="510" cy="128" r="84" fill="#f7d3ae" opacity=".12" />
          <circle cx="510" cy="128" r="65" fill="url(#moon)" />
          <path
            fill="#514d6f"
            d="m0 290 90-82 57 29 68-112 135 164 92-72 62 48 80-79 136 95v90H0z"
          />
          <path
            fill="#30364f"
            d="m0 315 135-106 97 77 92-35 95 55 133-104 82 52 86-30v216H0z"
          />
          <path
            fill="#242b40"
            d="m0 335 118-57 115 44 115-22 126 33 103-42 143 28v121H0z"
          />
          <path fill="url(#water)" d="M0 342q186-6 360 5t360-5v98H0z" />
          <g stroke="#d7bba7" strokeLinecap="round" opacity=".17">
            <path d="M449 350h121M467 359h93M427 370h150M485 381h40M460 390h92M504 403h30" />
          </g>
        </svg>
        <div className="film-caption">
          <span>THE DISTANCE BETWEEN US</span>
          <strong>同 一 片 天 空</strong>
          <small>LOCAL PARTY ORIGINAL · 01</small>
        </div>
        <span className="frame-label">01 / PRIVATE SCREENING</span>
      </div>
      <div className="art-seats">
        <span />
        <span />
        <span />
      </div>
      <div className="art-ticket">
        <span className="status-dot" />
        <span>为你们保留的座位</span>
        <small>01 — 08</small>
      </div>
    </div>
  )
}
