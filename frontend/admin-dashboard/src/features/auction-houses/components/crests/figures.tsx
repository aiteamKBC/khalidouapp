import type { ComponentType } from "react";
import type { Identity } from "../../model/house-identity";
import { Star } from "./NightSky";

type Paint = {
  ink: string;
  gold: string;
  ivory: string;
  mid: string;
  bright: string;
  light: string;
};

function Horse({ gold, ivory, ink, bright, light }: Paint) {
  return (
    <>
      <path
        d="M95 21Q53 7 21 52L40 45Q16 62 17 105Q28 77 42 78Q26 105 65 125L105 145C124 100 64 94 88 66L143 74L127 44L106 35L105 8Z"
        fill={gold}
        stroke={ink}
        strokeWidth="5"
      />
      <path d="M89 28Q61 15 34 43Q70 29 80 39Q47 36 32 69Q65 48 89 46Z" fill="#fffaaf" />
      <path
        d="M90 29C57 32 22 69 41 98C57 122 102 123 100 148C118 116 87 113 73 94Z"
        fill={bright}
        stroke={ink}
        strokeWidth="4"
      />
      <path
        d="M102 17L98 31Q121 35 125 54L145 75L139 92L127 96L118 85L92 81L79 66C68 99 133 113 98 148C94 113 35 110 52 64Q60 42 85 34L85 18L94 23Z"
        fill={ivory}
        stroke={ink}
        strokeWidth="5"
      />
      <path d="M75 42Q45 68 59 92Q45 66 75 42M80 59L108 78L95 78Z" fill={light} />
      <path
        d="M82 47Q48 76 82 104Q109 124 100 138Q101 127 73 111Q35 79 82 47M86 55Q102 57 112 53L108 61Q93 61 86 55M129 81Q132 76 137 79L134 85Z"
        fill={ink}
      />
      <path
        d="M105 36Q115 38 120 47L110 51L98 41ZM118 81L134 67L139 73L125 89Z"
        fill={gold}
        stroke={ink}
        strokeWidth="2.8"
      />
      <Star x={53} y={109} r={7} />
    </>
  );
}

function Quill({ gold, ivory, ink, light }: Paint) {
  return (
    <>
      <path
        d="M51 122C-3 112 28 66 91 72C48 79 25 98 62 97C158 92 144 124 108 131Q73 138 85 147C51 128 103 122 104 116Q102 111 51 122Z"
        stroke={ink}
        strokeWidth="5"
        fill="#24d7d3"
      />
      <path
        d="M60 119Q16 115 34 94C23 115 92 92 125 106C82 98 78 114 60 119M103 127Q69 130 81 144Q57 131 103 127"
        fill="#1a599b"
      />
      <path
        d="M37 88Q27 109 77 100M109 109Q131 116 106 123"
        fill="none"
        stroke="#c5ffed"
        strokeWidth="3"
      />
      <path
        d="M47 91Q40 71 58 46L61 59Q73 20 140 12L133 43L121 53L131 51Q127 71 103 80L111 82Q91 97 66 98L49 111Z"
        fill={ivory}
        stroke={ink}
        strokeWidth="5"
      />
      <path d="M57 94Q104 39 137 17L128 42L100 61L119 59Q108 73 84 80L96 82L62 95Z" fill={gold} />
      <path d="M67 73Q68 41 109 28Q89 35 81 57ZM53 83L56 63L63 71Z" fill="#ff8951" />
      <path d="M49 105Q56 73 128 23Q87 58 62 101L38 124Z" fill={ink} />
      <path d="M32 138L43 99L59 90L73 103L64 118Z" stroke={ink} strokeWidth="4" fill={gold} />
      <path d="M35 134L53 113" stroke={ink} strokeWidth="4" />
      <circle cx="54" cy="112" r="5" fill={ink} />
      <path d="M49 93L62 83L80 100L71 109Z" stroke={ink} strokeWidth="4" fill={ivory} />
      <Star x={37} y={59} r={13} fill={light} />
      <Star x={125} y={87} r={7} />
    </>
  );
}

function Owl({ ink, light, ivory, gold, mid }: Paint) {
  return (
    <>
      <path d="M80 17L105 33V51H55V33Z" fill={mid} stroke={ink} strokeWidth="5" />
      <path
        d="M80 47V17M67 54V38L55 26M93 54V38L105 26"
        stroke={light}
        strokeWidth="4.5"
        fill="none"
      />
      <g fill={light} stroke={ink} strokeWidth="2.5">
        <circle cx="80" cy="15" r="7.5" />
        <circle cx="55" cy="25" r="6" />
        <circle cx="105" cy="25" r="6" />
      </g>
      <path
        d="M13 24Q53 29 80 52Q107 29 147 24L137 67C146 114 102 130 80 149C58 130 14 114 23 67Z"
        fill={ink}
        stroke={ink}
        strokeWidth="5"
      />
      {[false, true].map((reverse) => (
        <g key={String(reverse)} transform={reverse ? "translate(160) scale(-1 1)" : undefined}>
          <path d="M20 32Q48 37 75 57L80 89L69 110Q30 115 24 77L36 76Q25 55 20 32Z" fill={ivory} />
          <path d="M26 39Q55 51 73 69L80 94L62 100Q35 98 36 73L44 70Z" fill={ink} />
          <circle cx="55" cy="78" r="16" fill={gold} />
          <circle cx="55" cy="78" r="9" fill={ink} />
          <circle cx="58" cy="74" r="3.5" fill="#fff" />
          <path d="M31 97Q44 114 69 116L78 131V140L53 120L59 131Z" fill={light} />
          <path d="M26 37L61 57L50 56Z" fill={light} />
        </g>
      ))}
      <path d="M80 77L94 96L80 118L66 96Z" fill={gold} stroke={ink} strokeWidth="4" />
      <path d="M80 85L89 96L80 108Z" fill="#d46d27" />
      <Star x={80} y={61} r={8} fill={light} />
    </>
  );
}

function Book({ ink, ivory, gold, light, mid }: Paint) {
  return (
    <>
      <path
        d="M81 102Q76 64 86 34M81 83Q73 55 45 53M80 75Q91 52 119 44"
        fill="none"
        stroke={ink}
        strokeWidth="12"
      />
      <path
        d="M81 102Q76 64 86 34M81 83Q73 55 45 53M80 75Q91 52 119 44"
        fill="none"
        stroke="#ffc944"
        strokeWidth="5"
      />
      <path
        d="M78 57Q53 30 91 5Q108 34 78 57ZM69 70Q34 70 27 37Q62 35 69 70ZM93 64Q93 29 136 31Q132 67 93 64Z"
        fill={gold}
        stroke={ink}
        strokeWidth="4.6"
      />
      <path
        d="M79 52L91 16Q90 38 79 52M64 65L36 43Q61 50 64 65M98 59L127 37Q117 56 98 59"
        fill="#be5527"
      />
      <path
        d="M11 77L80 100L149 77L143 124Q110 122 89 141H71Q50 122 17 124Z"
        stroke={ink}
        strokeWidth="5"
        fill={gold}
      />
      <path
        d="M19 71Q53 79 80 95Q107 79 141 71L135 114Q105 114 80 134Q55 114 25 114Z"
        stroke={ink}
        strokeWidth="4"
        fill={light}
      />
      <path
        d="M80 95Q57 73 29 69L36 103Q56 104 80 130Q104 104 124 103L131 69Q103 73 80 95Z"
        fill={ivory}
        stroke={ink}
        strokeWidth="4"
      />
      <path
        d="M80 96V129M69 99Q55 87 41 84M45 94L59 99M91 99Q105 87 119 84M115 94L101 99"
        fill="none"
        stroke={mid}
        strokeWidth="3"
      />
      <Star x={53} y={24} r={9} />
      <Star x={112} y={20} r={6} />
    </>
  );
}

function Eye({ ink, gold, ivory, light, bright, mid }: Paint) {
  return (
    <>
      <path
        d="M35 50L20 28L51 39L60 19L72 31L80 7L88 31L100 19L109 39L140 28L125 50L80 65Z"
        fill={gold}
        stroke={ink}
        strokeWidth="4"
      />
      <path d="M9 82Q80 -5 151 82Q80 171 9 82Z" stroke={ink} strokeWidth="6" fill={gold} />
      <path d="M18 82Q80 13 142 82Q80 151 18 82Z" stroke={ink} strokeWidth="5" fill={ivory} />
      <circle cx="80" cy="82" r="37" fill={bright} stroke={ink} strokeWidth="5" />
      <path d="M80 47L107 61L112 86L94 109L64 111L47 85L52 62Z" fill={mid} />
      <circle cx="80" cy="82" r="24" fill={ink} stroke={light} strokeWidth="3" />
      <path d="M52 77L73 88L108 60L72 106Z" fill={gold} stroke={ink} strokeWidth="3" />
      <path d="M54 78L73 90L104 65L73 95Z" fill="#fffaba" />
      <Star x={69} y={65} r={7} fill="#fff" />
      <path d="M58 126L80 132L102 126L80 149Z" fill={gold} stroke={ink} strokeWidth="3" />
    </>
  );
}

function Gate({ ink, mid, bright, light, gold, ivory }: Paint) {
  return (
    <>
      <path
        d="M24 116V58Q35 26 80 9Q125 26 136 58V116L80 142Z"
        fill={gold}
        stroke={ink}
        strokeWidth="5"
      />
      <path
        d="M34 115V62Q41 35 80 19Q119 35 126 62V115L80 143Z"
        fill={mid}
        stroke={ink}
        strokeWidth="3"
      />
      <path
        d="M45 113V68Q49 45 80 30Q111 45 115 68V113L80 143Z"
        fill={ink}
        stroke={ivory}
        strokeWidth="4"
      />
      <path d="M51 96L73 69L55 70L73 60L63 44L80 54L97 44L87 60L105 70L87 69L109 96Z" fill={gold} />
      <circle cx="80" cy="65" r="12" fill="#fff5ae" />
      <path d="M45 80Q70 70 113 88L115 115L80 143L45 116Z" fill={bright} />
      <path d="M46 80Q85 106 115 76V113L80 145L45 114Z" fill={mid} />
      <path
        d="M77 78Q128 91 89 107Q62 118 94 135L76 146Q33 121 78 103Q112 90 77 78Z"
        fill={ivory}
      />
      <path
        d="M47 61L13 49L18 118L47 106ZM113 61L147 49L142 118L113 106Z"
        fill={gold}
        stroke={ink}
        strokeWidth="4"
      />
      <path d="M38 68L23 62L26 107L38 101ZM122 68L137 62L134 107L122 101Z" fill={mid} />
      <path d="M32 69V91M128 69V91" stroke={light} strokeWidth="3" />
      <Star x={80} y={23} r={8} />
    </>
  );
}

function Compass({ ink, gold, ivory, light, mid }: Paint) {
  return (
    <>
      <circle cx="80" cy="79" r="61" fill={gold} stroke={ink} strokeWidth="5" />
      <circle cx="80" cy="79" r="51" stroke={ink} strokeWidth="5" fill={mid} />
      <circle
        cx="80"
        cy="79"
        r="44"
        fill="none"
        stroke={light}
        strokeWidth="6"
        strokeDasharray="2 6.64"
        strokeLinecap="butt"
      />
      <path
        d="M80 15L90 63L143 80L95 91L80 145L70 97L16 80L65 69Z"
        fill={ivory}
        stroke={ink}
        strokeWidth="4"
      />
      <path d="M119 18L103 95L40 140L57 63Z" fill={gold} stroke={ink} strokeWidth="5" />
      <path d="M119 18L80 79L57 63ZM40 140L80 79L103 95Z" fill="#fff4ac" />
      <path d="M80 79L57 63L40 140Z" fill="#d37623" />
      <path d="M110 34L98 90L83 80Z" fill="#f8a228" />
      <circle cx="80" cy="79" r="16" fill={ink} stroke={gold} strokeWidth="4" />
      <Star x={80} y={79} r={10} fill={light} />
      <Star x={119} y={18} r={10} />
    </>
  );
}

function Scales({ ink, gold, ivory, light, mid }: Paint) {
  return (
    <>
      <path d="M80 19V115M52 130L80 113L108 130Z" stroke={ink} strokeWidth="19" fill="none" />
      <path d="M80 23V112M54 129L80 114L106 129Z" stroke={gold} strokeWidth="9" fill="none" />
      <path
        d="M26 48Q44 54 60 44L80 35L100 44Q116 54 134 48M50 135H110"
        stroke={ink}
        strokeWidth="15"
        fill="none"
      />
      <path
        d="M26 48Q44 54 60 44L80 35L100 44Q116 54 134 48M52 135H108"
        stroke={gold}
        strokeWidth="8"
        fill="none"
      />
      {[false, true].map((reverse) => (
        <g key={String(reverse)} transform={reverse ? "translate(160) scale(-1 1)" : undefined}>
          <path d="M11 88L35 51L59 88" stroke={ink} strokeWidth="8" fill="none" />
          <path d="M11 88L35 51L59 88" stroke="#ffde75" strokeWidth="4" fill="none" />
          <circle cx="35" cy="85" r="13" fill={gold} stroke={ink} strokeWidth="3" />
          <path d="M5 88H65Q61 111 35 113Q9 111 5 88Z" fill={ivory} stroke={ink} strokeWidth="5" />
          <path d="M17 95H53Q30 99 42 106Q22 105 17 95Z" fill={light} />
          <circle cx="35" cy="50" r="6" fill={ivory} stroke={ink} strokeWidth="3" />
        </g>
      ))}
      <path d="M80 5L99 32L80 59L61 32Z" fill={gold} stroke={ink} strokeWidth="5" />
      <path d="M80 16L90 32L80 47L70 32Z" fill={mid} />
      <Star x={80} y={32} r={7} />
    </>
  );
}

function Lens({ ink, ivory, gold, mid, bright, light }: Paint) {
  return (
    <>
      <path d="M73 77L126 130" fill="none" stroke={ink} strokeWidth="29" />
      <path d="M73 77L126 130" fill="none" stroke={gold} strokeWidth="19" />
      <path d="M113 112L128 127" stroke="#fff5ac" strokeWidth="5" />
      <circle cx="65" cy="66" r="54" stroke={ink} strokeWidth="5" fill={gold} />
      <circle cx="65" cy="66" r="43" stroke={ink} strokeWidth="5" fill={mid} />
      <path d="M27 67A39 39 0 0 1 93 40Q47 52 27 67Z" fill={bright} />
      <path d="M35 87L48 73L63 81L90 57L101 60L95 87Q67 118 35 87Z" fill={ink} />
      <path
        d="M49 94V85M65 100V88M81 95V76M96 84V61"
        stroke={light}
        strokeWidth="7"
        strokeLinecap="butt"
      />
      <path
        d="M28 82L49 63L64 70L103 36L98 24L143 16L128 59L116 48L66 86L50 78L32 93Z"
        fill={ivory}
        stroke={ink}
        strokeWidth="4"
      />
      <path d="M72 76L119 34L108 28L137 21L64 81Z" fill={gold} />
      <Star x={44} y={42} r={10} />
    </>
  );
}

function People({ ink, ivory, gold, light, mid }: Paint) {
  return (
    <>
      <path d="M31 83Q28 55 51 55H109Q132 55 129 83Z" fill={light} stroke={ink} strokeWidth="5" />
      <circle cx="45" cy="44" r="13" fill={ivory} stroke={ink} strokeWidth="4" />
      <circle cx="115" cy="44" r="13" fill={ivory} stroke={ink} strokeWidth="4" />
      <path d="M80 118Q31 78 67 51H93Q129 78 80 118Z" fill={gold} stroke={ink} strokeWidth="5" />
      <circle cx="80" cy="31" r="20" fill={gold} stroke={ink} strokeWidth="5" />
      <path d="M67 30Q70 17 84 18Q76 21 67 30" fill="#fff7c5" />
      <Star x={80} y={75} r={14} fill="#fff9cb" />
      {[false, true].map((reverse) => (
        <g key={String(reverse)} transform={reverse ? "translate(160) scale(-1 1)" : undefined}>
          <path
            d="M79 149C65 122 21 123 17 92L9 57Q24 48 37 87C31 66 46 75 64 90Q80 98 80 113Z"
            stroke={ink}
            strokeWidth="5"
            fill={ivory}
          />
          <path d="M30 77Q32 91 54 101L35 82Q43 87 62 104Q50 110 34 95Z" fill={ink} />
          <path d="M25 89Q31 103 55 112Q67 115 75 133Q65 121 46 116Q29 109 25 89Z" fill={mid} />
        </g>
      ))}
    </>
  );
}

function Target({ ink, gold, ivory, bright, mid }: Paint) {
  return (
    <>
      <circle cx="69" cy="85" r="59" fill={gold} stroke={ink} strokeWidth="5" />
      <circle cx="69" cy="85" r="49" fill={ivory} stroke={ink} strokeWidth="4" />
      <circle cx="69" cy="85" r="37" fill={bright} stroke={ink} strokeWidth="4" />
      <circle cx="69" cy="85" r="25" fill={ivory} stroke={ink} strokeWidth="4" />
      <circle cx="69" cy="85" r="14" fill={mid} stroke={ink} strokeWidth="4" />
      <path
        d="M66 88L77 63L81 67L112 36L113 18L137 5L136 24L155 23L142 47L124 48L92 78L96 83Z"
        fill={gold}
        stroke={ink}
        strokeWidth="5"
      />
      <path d="M78 78L135 22L136 27L85 79Z" fill="#fffcbe" />
      <path d="M126 35L144 33M127 22V34" stroke={mid} strokeWidth="4" />
      <Star x={33} y={44} r={12} />
    </>
  );
}

function Herald({ ink, gold, ivory, light, mid }: Paint) {
  return (
    <>
      <path
        d="M54 92Q58 118 83 132L68 146Q44 132 34 95Z"
        fill={gold}
        stroke={ink}
        strokeWidth="5"
      />
      <path
        d="M32 68Q67 61 91 16L126 104Q76 90 49 109Z"
        fill={ivory}
        stroke={ink}
        strokeWidth="5"
      />
      <path d="M57 81Q79 72 94 51Q81 73 106 92Q70 89 58 98Z" fill={light} />
      <path d="M30 65L51 59L69 105L46 112L21 109L13 88Z" fill={gold} stroke={ink} strokeWidth="5" />
      <path d="M38 66L55 108M20 83L31 108" stroke={mid} strokeWidth="5" />
      <ellipse
        cx="105"
        cy="59"
        rx="22"
        ry="53"
        transform="rotate(-23 105 59)"
        stroke={ink}
        strokeWidth="5"
        fill={gold}
      />
      <ellipse cx="106" cy="59" rx="13" ry="42" transform="rotate(-23 106 59)" fill={ink} />
      <path d="M96 46L121 40L130 64L106 74Z" fill={light} stroke={ink} strokeWidth="4" />
      <path d="M116 40L121 5M126 48L154 32M129 61L149 70" stroke={ink} strokeWidth="12" />
      <path d="M116 40L121 5M126 48L154 32M129 61L149 70" stroke="#fff39e" strokeWidth="6" />
      <Star x={91} y={114} r={11} />
    </>
  );
}

function Swallows({ ink, gold, ivory, mid, bright, light }: Paint) {
  return (
    <>
      {[false, true].map((reverse) => (
        <g key={String(reverse)} transform={reverse ? "translate(160 160) rotate(180)" : undefined}>
          <path
            d="M118 57C84 15 24 30 20 90M130 54L144 23M125 53L119 14"
            fill="none"
            stroke={ink}
            strokeWidth="11"
          />
          <path
            d="M118 57C84 15 24 30 20 90"
            fill="none"
            stroke={reverse ? light : "#ffc336"}
            strokeWidth="5"
            strokeDasharray="24 6 3 9"
          />
          <path
            d="M64 47Q38 41 29 8Q65 30 88 19Q114 9 126 49L149 17L139 65L118 85Q58 104 49 80L21 76L49 66Q53 51 64 47Z"
            fill={reverse ? gold : ivory}
            stroke={ink}
            strokeWidth="5"
          />
          <path d="M56 76Q73 65 88 77L111 70Q92 91 66 83Z" fill={reverse ? mid : bright} />
          <path d="M78 41L48 24Q65 47 90 49L86 40L115 60Q103 29 78 41" fill={ink} />
          <circle cx="63" cy="64" r="4.8" fill={ink} />
        </g>
      ))}
    </>
  );
}

const figures: Record<Identity, ComponentType<Paint>> = {
  general: Horse,
  design: Quill,
  ai: Owl,
  curriculum: Book,
  quality: Eye,
  enrollment: Gate,
  coaching: Compass,
  accounting: Scales,
  analysis: Lens,
  hr: People,
  sales: Target,
  marketing: Herald,
  engagement: Swallows,
};

export function EmblemFigure({ identity, ...paint }: Paint & { identity: Identity }) {
  const Figure = figures[identity];
  return <Figure {...paint} />;
}
