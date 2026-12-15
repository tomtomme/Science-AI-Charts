import React from 'react';

/**
 * Memoized static SVG <defs> for ExplodedBarChart (regional flag patterns + future forecast hatch/gradient).
 * Extracted out of ExplodedBarChart so React skips reconciling ~100 static pattern/gradient nodes on every hover.
 */
export const ChartSvgDefs: React.FC = React.memo(() => (
  <defs>
    {/* Future / Rumored Model Diagonal Hatch Blueprint Pattern */}
    <pattern
      id="pattern-future-rumor"
      width="10"
      height="10"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(45)"
    >
      <rect width="10" height="10" fill="rgba(124, 58, 237, 0.14)" />
      <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(124, 58, 237, 0.34)" strokeWidth="3" />
    </pattern>

    {/* Pulsing Glitter-Silver-Glowing Border Gradient for Future Forecast Models */}
    <linearGradient id="future-silver-border-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stopColor="#F8FAFC" />
      <stop offset="22%" stopColor="#CBD5E1" />
      <stop offset="50%" stopColor="#FFFFFF" />
      <stop offset="76%" stopColor="#DDD6FE" />
      <stop offset="100%" stopColor="#E2E8F0" />
    </linearGradient>

    {/* USA: Blau mit weißen Sternen - Stärker gezoomt & dezent verteilt */}
    <pattern id="pattern-usa" x={0} width="38" height="42" patternUnits="userSpaceOnUse">
      <rect width="38" height="42" fill="#1E3A8A" />
      <polygon
        points="13,13.5 14.9,18.4 20.1,18.7 16.0,22.0 17.4,27.1 13,24.2 8.6,27.1 10.0,22.0 5.9,18.7 11.1,18.4"
        fill="#FFFFFF"
      />
      <circle cx="13" cy="0" r="1.6" fill="#FFFFFF" />
      <circle cx="13" cy="42" r="1.6" fill="#FFFFFF" />
    </pattern>

    {/* China: Rot mit gelber Sichel und Stern */}
    <pattern id="pattern-china" x={0} width="38" height="44" patternUnits="userSpaceOnUse">
      <rect width="38" height="44" fill="#DC2626" />
      <path d="M 8.5,14 A 7.5,7.5 0 1 0 17.5,23 A 5.5,5.5 0 1 1 8.5,14 Z" fill="#FACC15" />
      <line x1="17.5" y1="23" x2="21.5" y2="28" stroke="#FACC15" strokeWidth="2" strokeLinecap="round" />
      <polygon
        points="18,8.2 19,10.6 21.6,10.6 19.5,12.2 20.2,14.6 18,13.1 15.8,14.6 16.5,12.2 14.4,10.6 17,10.6"
        fill="#FACC15"
      />
    </pattern>

    {/* Singapur: Oben Rot mit weißer Mondsichel und 5 Sternen, unten Weiß */}
    <pattern id="pattern-singapore" x={0} width="38" height="42" patternUnits="userSpaceOnUse">
      <rect x="0" y="0" width="38" height="21" fill="#EF3340" />
      <rect x="0" y="21" width="38" height="21" fill="#FFFFFF" />
      <path d="M 8,6 A 5,5 0 1 0 8,16 A 4.1,4.1 0 1 1 8,6 Z" fill="#FFFFFF" />
      <circle cx="14.5" cy="8" r="0.85" fill="#FFFFFF" />
      <circle cx="17.2" cy="9.8" r="0.85" fill="#FFFFFF" />
      <circle cx="16.2" cy="13.2" r="0.85" fill="#FFFFFF" />
      <circle cx="13" cy="13.2" r="0.85" fill="#FFFFFF" />
      <circle cx="12" cy="9.8" r="0.85" fill="#FFFFFF" />
    </pattern>

    {/* Frankreich / Europa: Klassische vertikale Tricolore (Blau-Weiß-Rot) */}
    <pattern id="pattern-france" width="1" height="1" viewBox="0 0 3 1" preserveAspectRatio="none">
      <rect x="0" y="0" width="1" height="1" fill="#002654" />
      <rect x="1" y="0" width="1" height="1" fill="#FFFFFF" />
      <rect x="2" y="0" width="1" height="1" fill="#ED2939" />
    </pattern>
    <pattern id="pattern-europe" width="1" height="1" viewBox="0 0 3 1" preserveAspectRatio="none">
      <rect x="0" y="0" width="1" height="1" fill="#002654" />
      <rect x="1" y="0" width="1" height="1" fill="#FFFFFF" />
      <rect x="2" y="0" width="1" height="1" fill="#ED2939" />
    </pattern>

    {/* Südkorea: Weißer Hintergrund, zentrales rot-blaues Taegeuk & schwarze Trigramme */}
    <pattern id="pattern-korea" x={0} width="38" height="42" patternUnits="userSpaceOnUse">
      <rect width="38" height="42" fill="#FFFFFF" />
      <circle cx="13" cy="21" r="6.5" fill="#CD2E3A" />
      <path d="M 6.5,21 A 3.25,3.25 0 0,0 13,21 A 3.25,3.25 0 0,1 19.5,21 A 6.5,6.5 0 0,1 6.5,21 Z" fill="#0047A0" />
      <line x1="2" y1="14" x2="5" y2="14" stroke="#000000" strokeWidth="1.1" />
      <line x1="2" y1="16.5" x2="5" y2="16.5" stroke="#000000" strokeWidth="1.1" />
      <line x1="21" y1="14" x2="24" y2="14" stroke="#000000" strokeWidth="1.1" />
      <line x1="21" y1="16.5" x2="24" y2="16.5" stroke="#000000" strokeWidth="1.1" />
      <line x1="2" y1="26" x2="5" y2="26" stroke="#000000" strokeWidth="1.1" />
      <line x1="2" y1="28.5" x2="5" y2="28.5" stroke="#000000" strokeWidth="1.1" />
      <line x1="21" y1="26" x2="24" y2="26" stroke="#000000" strokeWidth="1.1" />
      <line x1="21" y1="28.5" x2="24" y2="28.5" stroke="#000000" strokeWidth="1.1" />
    </pattern>

    {/* Spanien: Rot - Gelb (doppelt so breit) - Rot horizontal mit Wappen-Emblem */}
    <pattern id="pattern-spain" x={0} width="38" height="40" patternUnits="userSpaceOnUse">
      <rect x="0" y="0" width="38" height="10" fill="#AA151B" />
      <rect x="0" y="10" width="38" height="20" fill="#F1BF00" />
      <rect x="0" y="30" width="38" height="10" fill="#AA151B" />
      <rect x="9" y="15" width="8" height="10" rx="1.5" fill="#AA151B" />
      <circle cx="13" cy="13.5" r="1.5" fill="#AA151B" />
      <rect x="11" y="17" width="4" height="6" fill="#F1BF00" />
    </pattern>

    {/* Kanada: Rot - Weiß (doppelt so breit) - Rot vertikal mit rotem Ahornblatt */}
    <pattern id="pattern-canada" x={0} width="38" height="38" patternUnits="userSpaceOnUse">
      <rect x="0" y="0" width="6.5" height="38" fill="#FF0000" />
      <rect x="6.5" y="0" width="13" height="38" fill="#FFFFFF" />
      <rect x="19.5" y="0" width="6.5" height="38" fill="#FF0000" />
      <path
        d="M 13,10 L 14.5,14 L 18,13.5 L 16.5,16.5 L 19,18.5 L 16,19.5 L 16.5,22 L 13.5,20.5 L 13.5,26 L 12.5,26 L 12.5,20.5 L 9.5,22 L 10,19.5 L 7,18.5 L 9.5,16.5 L 8,13.5 L 11.5,14 Z"
        fill="#FF0000"
      />
    </pattern>

    {/* Deutschland: Schwarz - Rot - Gold */}
    <pattern id="pattern-germany" x={0} width="38" height="42" patternUnits="userSpaceOnUse">
      <rect x="0" y="0" width="38" height="14" fill="#000000" />
      <rect x="0" y="14" width="38" height="14" fill="#DD0000" />
      <rect x="0" y="28" width="38" height="14" fill="#FFCE00" />
    </pattern>

    {/* Vereinigte Arabische Emirate (VAE) */}
    <pattern id="pattern-uae" x={0} width="38" height="42" patternUnits="userSpaceOnUse">
      <rect x="0" y="0" width="7" height="42" fill="#EF3340" />
      <rect x="7" y="0" width="31" height="14" fill="#00732F" />
      <rect x="7" y="14" width="31" height="14" fill="#FFFFFF" />
      <rect x="7" y="28" width="31" height="14" fill="#000000" />
    </pattern>
  </defs>
));
