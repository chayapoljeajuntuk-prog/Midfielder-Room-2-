export function NeonWaterBackground() {
  return (
    <div
      aria-hidden="true"
      className="neon-water-stage pointer-events-none select-none fixed inset-0 -z-10 overflow-hidden"
    >
      {/* Flowing Bioluminescent Neon Water Currents */}
      <div className="neon-water-blob neon-blob-cyan" />
      <div className="neon-water-blob neon-blob-pink" />
      <div className="neon-water-blob neon-blob-aqua" />
      <div className="neon-water-blob neon-blob-magenta" />

      {/* Shimmering Caustic Surface Highlight */}
      <div className="neon-water-caustic" />

      {/* Seamless Horizontal Flowing Neon Wave Ribbons (200% width for continuous loop) */}
      <div className="neon-wave-track neon-wave-track-back">
        <svg
          className="w-full h-full"
          viewBox="0 0 2880 320"
          preserveAspectRatio="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="neonWaveCyan" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#00e5ff" stopOpacity="0.28" />
              <stop offset="25%" stopColor="#38bdf8" stopOpacity="0.34" />
              <stop offset="50%" stopColor="#f472b6" stopOpacity="0.3" />
              <stop offset="75%" stopColor="#00e5ff" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#00e5ff" stopOpacity="0.28" />
            </linearGradient>
          </defs>
          <path
            fill="url(#neonWaveCyan)"
            d="M0,160 C240,70 480,250 720,160 C960,70 1200,250 1440,160 C1680,70 1920,250 2160,160 C2400,70 2640,250 2880,160 L2880,320 L0,320 Z"
          />
          <path
            fill="none"
            stroke="#67e8f9"
            strokeWidth="3"
            strokeOpacity="0.65"
            d="M0,160 C240,70 480,250 720,160 C960,70 1200,250 1440,160 C1680,70 1920,250 2160,160 C2400,70 2640,250 2880,160"
          />
        </svg>
      </div>

      <div className="neon-wave-track neon-wave-track-front">
        <svg
          className="w-full h-full"
          viewBox="0 0 2880 280"
          preserveAspectRatio="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="neonWavePink" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#ff4fd8" stopOpacity="0.24" />
              <stop offset="30%" stopColor="#ec4899" stopOpacity="0.28" />
              <stop offset="60%" stopColor="#38bdf8" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#ff4fd8" stopOpacity="0.24" />
            </linearGradient>
          </defs>
          <path
            fill="url(#neonWavePink)"
            d="M0,130 C240,210 480,50 720,130 C960,210 1200,50 1440,130 C1680,210 1920,50 2160,130 C2400,210 2640,50 2880,130 L2880,280 L0,280 Z"
          />
          <path
            fill="none"
            stroke="#f9a8d4"
            strokeWidth="2.5"
            strokeOpacity="0.72"
            d="M0,130 C240,210 480,50 720,130 C960,210 1200,50 1440,130 C1680,210 1920,50 2160,130 C2400,210 2640,50 2880,130"
          />
        </svg>
      </div>

      {/* Upper Subtle Neon Ripple Crest */}
      <div className="neon-wave-track neon-wave-track-top">
        <svg
          className="w-full h-full"
          viewBox="0 0 2880 220"
          preserveAspectRatio="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="neonWaveTop" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.2" />
              <stop offset="50%" stopColor="#f472b6" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.2" />
            </linearGradient>
          </defs>
          <path
            fill="url(#neonWaveTop)"
            d="M0,0 L2880,0 L2880,115 C2640,175 2400,55 2160,115 C1920,175 1680,55 1440,115 C1200,175 960,55 720,115 C480,175 240,55 0,115 Z"
          />
          <path
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2"
            strokeOpacity="0.45"
            d="M0,115 C240,55 480,175 720,115 C960,55 1200,175 1440,115 C1680,55 1920,175 2160,115 C2400,55 2640,175 2880,115"
          />
        </svg>
      </div>
    </div>
  );
}
