import type { ReactNode } from "react";

/** Small drawings from the auction hall. The podium pieces arrive with the leaderboard (M5). Flat shapes lit from the top; colours come from --art-* so
    they work on a hero, on a card, in light and in dark. All are decorative: the text beside them speaks. */
export type ArtName =
  | "gavel"
  | "scroll"
  | "envelope"
  | "lens"
  | "laurel"
  | "anvil"
  | "flag"
  | "coins"
  | "banners"
  | "keys"
  | "ticket"
  | "torn"
  | "seal";

const Seal = ({ x, y, r = 11 }: { x: number; y: number; r?: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <circle r={r} fill="var(--art-pop)" />
    <circle r={r * 0.72} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.4" />
    <path d={`M0 ${-r * 0.45} L${r * 0.38} 0 L0 ${r * 0.45} L${-r * 0.38} 0Z`} fill="#fff" />
  </g>
);
export const Branch = ({ flip }: { flip?: boolean }) => (
  <g transform={flip ? "translate(160 0) scale(-1 1)" : undefined}>
    <path
      d="M70 104 C44 98 32 76 36 44"
      fill="none"
      stroke="var(--art-gold-2)"
      strokeWidth="3"
      strokeLinecap="round"
    />
    {[
      [58, 98, -62],
      [46, 88, -38],
      [38, 74, -18],
      [35, 59, 2],
      [36, 45, 14],
    ].map(([x, y, turn], i) => (
      <g key={i} transform={`translate(${x} ${y}) rotate(${turn})`}>
        <path d="M0 0 C-14 -3 -17 -13 -14 -20 C-4 -18 2 -10 0 0Z" fill="var(--art-gold)" />
        <path d="M0 0 C9 -7 9 -17 3 -23 C-4 -16 -5 -7 0 0Z" fill="var(--art-gold-2)" />
      </g>
    ))}
  </g>
);
const DRAW: Record<ArtName, ReactNode> = {
  gavel: (
    <>
      <rect x="34" y="94" width="72" height="13" rx="4" fill="var(--art-deep)" />
      <rect x="42" y="84" width="56" height="12" rx="4" fill="var(--art-mid)" />
      <g transform="rotate(-32 82 48)">
        <rect x="77" y="58" width="10" height="62" rx="5" fill="var(--art-mid)" />
        <rect x="77" y="58" width="4" height="62" rx="2" fill="var(--art-light)" opacity="0.5" />
        <rect x="54" y="28" width="56" height="34" rx="5" fill="var(--art-deep)" />
        <rect x="54" y="28" width="56" height="10" rx="5" fill="var(--art-light)" opacity="0.35" />
        <rect x="47" y="24" width="12" height="42" rx="4" fill="var(--art-gold)" />
        <rect x="105" y="24" width="12" height="42" rx="4" fill="var(--art-gold-2)" />
      </g>
      <path
        d="M22 74 L32 78 M26 58 L35 66 M116 82 L126 78"
        stroke="var(--art-pop)"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </>
  ),
  scroll: (
    <>
      <rect x="48" y="22" width="64" height="78" fill="var(--art-paper)" />
      <rect x="48" y="28" width="64" height="8" fill="#1a1036" opacity="0.1" />
      <path
        d="M60 46 H100 M60 57 H94 M60 68 H100 M60 79 H80"
        stroke="var(--art-ink)"
        strokeOpacity="0.5"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <rect x="40" y="14" width="80" height="15" rx="7.5" fill="var(--art-mid)" />
      <rect x="40" y="94" width="80" height="15" rx="7.5" fill="var(--art-mid)" />
      <circle cx="40" cy="21.5" r="6" fill="var(--art-gold)" />
      <circle cx="120" cy="21.5" r="6" fill="var(--art-gold)" />
      <circle cx="40" cy="101.5" r="6" fill="var(--art-gold)" />
      <circle cx="120" cy="101.5" r="6" fill="var(--art-gold)" />
      <Seal x={99} y={82} />
    </>
  ),
  envelope: (
    <>
      <rect x="34" y="34" width="92" height="66" rx="7" fill="var(--art-mid)" />
      <path
        d="M34 94 L72 64 H88 L126 94 V93 a7 7 0 0 1 -7 7 H41 a7 7 0 0 1 -7 -7Z"
        fill="var(--art-deep)"
        opacity="0.55"
      />
      <path
        d="M36 37 Q38 34 41 34 H119 Q122 34 124 37 L84 71 Q80 74 76 71Z"
        fill="var(--art-light)"
      />
      <Seal x={80} y={70} r={13} />
    </>
  ),
  lens: (
    <>
      <rect x="38" y="16" width="62" height="86" rx="6" fill="var(--art-paper)" />
      <path
        d="M50 34 H86 M50 47 H78 M50 60 H70 M50 73 H66"
        stroke="var(--art-ink)"
        strokeOpacity="0.45"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <rect
        x="105"
        y="86"
        width="12"
        height="32"
        rx="6"
        transform="rotate(-42 111 90)"
        fill="var(--art-deep)"
      />
      <circle cx="92" cy="68" r="25" fill="var(--art-gold)" />
      <circle cx="92" cy="68" r="19" fill="var(--art-light)" />
      <path
        d="M82 68 L89 76 L103 60"
        fill="none"
        stroke="var(--art-deep)"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  laurel: (
    <>
      <Branch />
      <Branch flip />
      <path
        d="M80 18 C89 25 99 28 109 29 V58 C109 76 96 88 80 95 C64 88 51 76 51 58 V29 C61 28 71 25 80 18Z"
        fill="var(--art-mid)"
      />
      <path
        d="M80 18 C89 25 99 28 109 29 V58 C109 76 96 88 80 95Z"
        fill="var(--art-deep)"
        opacity="0.45"
      />
      <path
        d="M67 56 L77 67 L95 45"
        fill="none"
        stroke="#fff"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  anvil: (
    <>
      <path
        d="M34 60 H116 C115 73 103 79 93 81 V92 H106 V106 H52 V92 H65 V81 C51 79 37 73 34 60Z"
        fill="var(--art-deep)"
      />
      <path
        d="M34 60 H116 C115.700 64 114 67 112 70 H39 C36 67 34.500 64 34 60Z"
        fill="var(--art-mid)"
      />
      <g transform="rotate(24 88 34)">
        <rect
          x="83"
          y="26"
          width="9"
          height="44"
          rx="4.500"
          transform="rotate(68 87 34)"
          fill="var(--art-gold-2)"
        />
        <rect x="74" y="16" width="24" height="36" rx="4" fill="var(--art-light)" />
        <rect x="74" y="42" width="24" height="10" rx="4" fill="var(--art-gold)" />
      </g>
      <path
        d="M58 50 L48 42 M52 56 L40 54 M66 46 L62 34"
        stroke="var(--art-pop)"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </>
  ),
  flag: (
    <>
      <rect x="50" y="14" width="7" height="94" rx="3.500" fill="var(--art-gold)" />
      <circle cx="53.500" cy="13" r="7" fill="var(--art-gold-2)" />
      <path d="M57 22 H118 L104 44 L118 66 H57Z" fill="var(--art-mid)" />
      <path d="M57 22 H72 V66 H57Z" fill="var(--art-deep)" opacity="0.4" />
      <path d="M85 31 L97 44 L85 57 L73 44Z" fill="var(--art-paper)" />
      <path d="M32 108 Q54 92 82 108Z" fill="var(--art-deep)" />
    </>
  ),
  coins: (
    <>
      {[
        [56, 92],
        [56, 80],
        [104, 92],
        [80, 96],
        [80, 84],
        [80, 72],
        [80, 60],
      ].map(([x, y], i) => (
        <g key={i}>
          <path d={`M${x! - 25} ${y} v9 a25 9 0 0 0 50 0 v-9Z`} fill="var(--art-gold-2)" />
          <ellipse cx={x} cy={y} rx="25" ry="9" fill="var(--art-gold)" />
          <ellipse
            cx={x}
            cy={y}
            rx="18"
            ry="5.600"
            fill="none"
            stroke="var(--art-gold-2)"
            strokeWidth="2"
          />
        </g>
      ))}
      <g transform="rotate(-10 80 30)">
        <circle cx="80" cy="30" r="22" fill="var(--art-gold-2)" />
        <circle cx="78.500" cy="29" r="20" fill="var(--art-gold)" />
        <path
          d="M78.500 16 C82 19 86 20 90 20.500 V30 C90 37 85 41 78.500 44 C72 41 67 37 67 30 V20.500 C71 20 75 19 78.500 16Z"
          fill="var(--art-deep)"
        />
      </g>
    </>
  ),
  banners: (
    <>
      <rect x="22" y="14" width="116" height="6" rx="3" fill="var(--art-gold)" />
      <circle cx="22" cy="17" r="6" fill="var(--art-gold-2)" />
      <circle cx="138" cy="17" r="6" fill="var(--art-gold-2)" />
      <path d="M32 20 H60 V58 L46 70 L32 58Z" fill="var(--art-light)" />
      <path d="M66 20 H94 V96 L80 108 L66 96Z" fill="var(--art-pop)" />
      <path d="M100 20 H128 V76 L114 88 L100 76Z" fill="var(--art-mid)" />
      <path
        d="M80 42 L88 52 L80 62 L72 52Z M46 32 L52 40 L46 48 L40 40Z M114 36 L121 45 L114 54 L107 45Z"
        fill="#fff"
      />
    </>
  ),
  keys: (
    <>
      {[-38, 38].map((turn, i) => (
        <g key={turn} transform={`rotate(${turn} 80 62)`}>
          <path
            fillRule="evenodd"
            d="M80 6 a17 17 0 1 0 0.010 0Z M80 15 a8 8 0 1 1 -0.010 0Z"
            fill={i ? "var(--art-gold)" : "var(--art-gold-2)"}
          />
          <path
            d="M76 38 H84 V112 H76Z M84 92 H98 V100 H84Z M84 104 H94 V112 H84Z"
            fill={i ? "var(--art-gold)" : "var(--art-gold-2)"}
          />
        </g>
      ))}
      <Seal x={80} y={62} r={10} />
    </>
  ),
  ticket: (
    <>
      <g transform="rotate(-9 80 62)">
        <path
          d="M30 34 H130 V52 a10 10 0 0 0 0 20 V90 H30 V72 a10 10 0 0 0 0 -20Z"
          fill="var(--art-mid)"
        />
        <path d="M98 34 H130 V52 a10 10 0 0 0 0 20 V90 H98Z" fill="var(--art-gold)" />
        <path d="M98 40 V86" stroke="var(--art-deep)" strokeWidth="3" strokeDasharray="5 6" />
        <path
          d="M46 52 H84 M46 64 H76 M46 76 H66"
          stroke="#fff"
          strokeOpacity="0.75"
          strokeWidth="5"
          strokeLinecap="round"
        />
      </g>
    </>
  ),
  torn: (
    <>
      <path d="M36 20 H72 L64 42 L76 56 L62 74 L70 100 H36Z" fill="var(--art-mid)" />
      <path d="M86 24 H124 V104 H82 L76 80 L90 62 L78 46Z" fill="var(--art-light)" />
      <path
        d="M96 44 H114 M100 56 H114 M98 68 H114 M46 40 H56 M46 52 H60 M46 64 H54"
        stroke="#fff"
        strokeOpacity="0.6"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </>
  ),
  seal: (
    <g transform="translate(20 -2)">
      <path
        d="M60 14c8 0 10 7 18 9s13-2 18 5 0 12 3 20 8 8 8 16-7 8-8 16 2 13-5 18-11 0-20 3-8 9-16 9-8-6-16-9-13 3-20-3 0-10-3-18-8-8-8-16 7-8 8-16-2-13 5-18 11 0 19-3 9-13 17-13Z"
        fill="var(--art-mid)"
        opacity=".9"
      />
      <circle cx="60" cy="62" r="29" fill="none" stroke="#fff" strokeWidth="4" />
      <path
        d="M46 63l10 10 19-21"
        fill="none"
        stroke="#fff"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  ),
};
export const Art = ({ name, size = 120 }: { name: ArtName; size?: number }) => (
  <svg className="art" width={size} height={size * 0.75} viewBox="0 0 160 120" aria-hidden="true">
    <ellipse cx="80" cy="110" rx="54" ry="7" fill="var(--art-shade)" />
    {DRAW[name]}
  </svg>
);
