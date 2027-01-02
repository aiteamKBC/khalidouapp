type Sky = { deep: string; bright: string; light: string };

export function Star({
  x,
  y,
  r,
  fill = "#fff6af",
}: {
  x: number;
  y: number;
  r: number;
  fill?: string;
}) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${r / 10})`}
      fill={fill}
      d="M0 -12Q1 -2 9 0Q1 2 0 12Q-1 2 -9 0Q-1 -2 0 -12Z"
    />
  );
}

// Broken parallel strokes follow the curl, like short marks of a flat brush.
function Eddy({ bright, light, deep }: Sky) {
  return (
    <>
      <path
        d="M-65 64C-40 59 17 65 35 26C54 -14 13 -45 -18 -24C-46 -5 -21 30 3 19C25 9 10 -10 -1 -5C-9 -2 -4 6 2 3C-9 14 -24 -4 -10 -15C14 -31 41 1 20 24C-2 49 -49 35 -65 64"
        fill={bright}
      />
      <g fill="none" strokeLinecap="round">
        <path
          d="M-41 69C65 65 64 -38 4 -38C-34 -38 -54 15 -13 27C12 35 28 14 19 -3"
          stroke={bright}
          strokeWidth="4"
          strokeDasharray="12 5 19 4"
        />
        <path
          d="M-62 60C-27 36 5 56 29 21C53 -14 3 -49 -21 -14C-31 1 -15 26 6 14C19 7 8 -7 1 -3"
          stroke={light}
          strokeWidth="5"
          strokeDasharray="19 2 10 3 6 2"
        />
        <path
          d="M-45 56C-14 43 53 55 34 -11M-28 0C-26 -18 -9 -28 6 -25M-16 20Q-5 27 5 20"
          stroke={deep}
          strokeWidth="2.8"
          strokeDasharray="5 3 15 4"
        />
        <path
          d="M-35 45Q28 50 29 8M11 -17C-22 -33 -27 13 -5 10M-1 2Q5 -4 9 2"
          stroke="#ffe482"
          strokeWidth="2.7"
          strokeDasharray="9 2 6 4"
        />
      </g>
    </>
  );
}

export function NightSky(colors: Sky) {
  const { bright, light } = colors;
  return (
    <>
      <g transform="translate(58 79) rotate(16) scale(-.99 .99)">
        <Eddy {...colors} />
      </g>
      <g transform="translate(170 158) rotate(16) scale(1.14)">
        <Eddy {...colors} />
      </g>
      <g fill="none" strokeLinecap="round">
        <path
          d="M15 102Q22 37 82 44T185 27M23 162C62 74 184 185 198 66M82 195Q177 222 196 181"
          stroke={light}
          strokeWidth="3"
          strokeDasharray="19 6 11 4 4 4"
          opacity=".7"
        />
        <path
          d="M5 75C104 198 115 28 217 86M31 189C74 145 131 225 185 197M84 35Q128 52 161 42"
          stroke={bright}
          strokeWidth="5"
          strokeDasharray="3 4 14 4"
        />
        <path
          d="M15 150C70 50 130 124 199 84M88 169C127 187 125 212 201 193"
          stroke={light}
          strokeWidth="2"
          strokeDasharray="2 5 6 5"
        />
      </g>
      <g transform="translate(182 74)">
        <circle r="23" fill={bright} opacity=".24" />
        <circle r="19" fill="none" stroke={light} strokeDasharray="15 3 6 3" strokeWidth="2.8" />
        <circle r="13" fill="#ffb831" />
        <circle r="9" fill="#fff29b" />
        <path
          d="M-16 2A16 16 0 0 0 10 12M-11 -11Q0 -20 13 -8"
          stroke="#fffad6"
          strokeWidth="2.5"
          fill="none"
        />
        <Star x={0} y={0} r={9} fill="#fffef2" />
      </g>
      <Star x={58} y={77} r={9} />
      <Star x={90} y={60} r={6} />
      <Star x={147} y={56} r={4.5} />
      <Star x={193} y={108} r={7} />
      <Star x={50} y={116} r={4} />
      <Star x={139} y={187} r={5} />
      <Star x={92} y={178} r={4} />
      <path
        d="M75 62h.5m73 10h.5m-95 40h.5m106 59h.5m27 -79h.5m-31 -30h.5"
        stroke="#fff8aa"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </>
  );
}

function Plume({
  bright,
  mid,
  light,
  gold,
}: {
  bright: string;
  mid: string;
  light: string;
  gold: string;
}) {
  return (
    <>
      <path
        d="M94 202Q52 198 24 166L40 169Q9 148 7 108Q20 129 35 131Q19 108 21 82C35 112 66 118 62 138Q91 147 94 202Z"
        stroke="#110f30"
        strokeWidth="5"
        strokeLinejoin="round"
        fill={gold}
      />
      <path
        d="M91 199Q64 190 40 174L57 177Q22 156 14 125L38 140Q46 141 54 150Q50 127 31 112Q92 151 91 199"
        fill={mid}
      />
      <path
        d="M90 196C47 177 38 153 57 144C70 137 86 155 72 164C62 169 54 158 62 154C60 161 69 162 68 155C67 148 55 149 55 159Q55 170 90 196"
        fill={light}
      />
      <path
        d="M43 163Q30 151 24 137Q39 151 44 149ZM92 199Q73 195 53 182L68 186Q46 171 48 159Q57 178 92 199M53 140Q50 130 41 120Q56 130 59 140Z"
        fill={bright}
      />
      <path
        d="M79 169Q64 183 54 164M40 168L60 176M14 124L28 134M31 155L40 162"
        fill="none"
        stroke="#ffdd65"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <Star x={12} y={88} r={7} />
      <Star x={28} y={182} r={5} />
    </>
  );
}

export function Wind(colors: Parameters<typeof Plume>[0]) {
  return (
    <>
      <Plume {...colors} />
      <g transform="translate(240 0) scale(-1 1)">
        <Plume {...colors} />
      </g>
    </>
  );
}
