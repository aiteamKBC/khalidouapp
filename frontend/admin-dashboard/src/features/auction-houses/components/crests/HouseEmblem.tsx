import { useId } from "react";
import { SHAPES } from "../../kit/arms";
import type { Arms, ColorId } from "../../model/types";
import type { Identity } from "../../model/house-identity";
import { EmblemFigure } from "./figures";
import { NightSky, Star, Wind } from "./NightSky";

// A dark enamel, a midtone, a bright stroke and a reflection for each cloth.
// The field stays deep enough for the gold and porcelain in both themes.
const enamel: Record<ColorId | "navy", [string, string, string, string]> = {
  navy: ["#11103c", "#292679", "#396fe4", "#78e3ff"],
  violet: ["#180d49", "#482196", "#9961f8", "#7eebff"],
  magenta: ["#370d39", "#891045", "#f6487d", "#ffac72"],
  green: ["#012d3d", "#00615b", "#00c09c", "#aeffd4"],
  amber: ["#461432", "#a4311e", "#ff801d", "#ffdf62"],
  blue: ["#071d47", "#103d95", "#2591f2", "#81f8ff"],
  crimson: ["#3c0c29", "#8e1836", "#f94d3f", "#ffac44"],
  plum: ["#2a0a4b", "#641185", "#d748dd", "#ffc9e3"],
  graphite: ["#091939", "#294971", "#439dbb", "#b0f5fc"],
};

const outline =
  "M120 20Q152 44 217 43L212 115C209 162 177 208 120 235C63 208 31 162 28 115L23 43Q88 44 120 20Z";
const field = "M120 32Q158 54 206 53L201 115Q195 181 120 223Q45 181 39 115L34 53Q82 54 120 32Z";
const ink = "#100f2e";

// The battlements form a single crown above all the houses.
function Crown({ gold }: { gold: string }) {
  return (
    <g strokeLinejoin="round">
      <path
        d="M54 45L48 16L61 20L63 28L71 30L70 20L82 22L85 32L95 30L94 7L106 7V16H114V4H126V16H134V7H146L145 30L155 32L158 22L170 20L169 30L177 28L179 20L192 16L186 45Q150 44 120 31Q90 44 54 45Z"
        fill={gold}
        stroke={ink}
        strokeWidth="5"
      />
      <path
        d="M53 25L58 40L94 36L85 35L57 32ZM187 25L182 40L146 36L155 35L183 32Z"
        fill="#9d4820"
      />
      <path
        d="M95 11L99 34L106 31L106 17L101 17V11ZM145 11L141 34L134 31V17H139V11Z"
        fill="#de8020"
      />
      <path d="M56 42Q87 41 120 26Q153 41 184 42L183 48Q151 47 120 33Q89 47 57 48Z" fill={ink} />
      <path
        d="M57 41Q89 38 120 25Q151 38 183 41M97 9H104M117 6H123M136 9H143"
        stroke="#fff9c3"
        strokeWidth="3"
      />
      <path d="M120 16L132 30L120 43L108 30Z" fill={ink} stroke={gold} strokeWidth="3" />
      <Star x={120} y={30} r={8} />
    </g>
  );
}

function Seal({ arms, gold, accent }: { arms?: Arms; gold: string; accent: string }) {
  return (
    <g transform="translate(120 202)" strokeLinejoin="round">
      <path
        d="M-42 -3Q-18 4 -12 -1L0 -14L12 -1Q18 4 42 -3Q15 20 0 28Q-15 20 -42 -3Z"
        fill={ink}
        stroke={gold}
        strokeWidth="2"
      />
      <path d="M-29 3L-13 6L-4 18ZM29 3L13 6L4 18Z" fill={gold} />
      <path d="M0 -12L12 2L0 18L-12 2Z" fill={accent} />
      {arms ? (
        <svg x="-8" y="-7" width="16" height="19.2" viewBox="0 0 100 120">
          <path d={SHAPES[arms.shape]} fill="#fff8d5" stroke={ink} strokeWidth="5" />
        </svg>
      ) : (
        <Star x={0} y={2} r={10} />
      )}
    </g>
  );
}

export function HouseEmblem({ identity, arms }: { identity: Identity; arms?: Arms }) {
  const id = useId();
  const [deep, mid, bright, light] = enamel[arms?.color ?? "navy"];
  const gold = `url(#${id}-gold)`;
  const ivory = `url(#${id}-ivory)`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className="crest house-emblem"
      width="136"
      height="136"
      viewBox="0 0 240 240"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id + "-gold"} x1="0" y1="0" x2=".36" y2="1">
          <stop stopColor="#fff7bd" />
          <stop offset=".2" stopColor="#ffca54" />
          <stop offset=".43" stopColor="#ffef96" />
          <stop offset=".7" stopColor="#e58021" />
          <stop offset=".88" stopColor="#ffcb46" />
          <stop offset="1" stopColor="#fff6c0" />
        </linearGradient>
        <linearGradient id={id + "-ivory"} x1=".3" y1="0" x2=".7" y2="1">
          <stop stopColor="#fffce2" />
          <stop offset=".54" stopColor="#fff9d7" />
          <stop offset="1" stopColor={light} />
        </linearGradient>
        <radialGradient id={id + "-sky"} cx=".48" cy=".45" r=".58">
          <stop stopColor={mid} />
          <stop offset="1" stopColor={deep} />
        </radialGradient>
        <clipPath id={id + "-field"}>
          <path d={field} />
        </clipPath>
      </defs>
      <path d={outline} fill={gold} stroke={ink} strokeWidth="6" strokeLinejoin="round" />
      <path d={outline} fill="none" stroke="#fff1a2" strokeWidth="2" />
      <path d={field} stroke={ink} strokeWidth="6" fill={`url(#${id}-sky)`} />
      <g clipPath={`url(#${id}-field)`}>
        <NightSky deep={deep} bright={bright} light={light} />
      </g>
      <path d={field} fill="none" stroke="#ffe392" strokeWidth="1.75" />
      <Crown gold={gold} />
      <Wind bright={bright} mid={mid} light={light} gold={gold} />
      <g transform="translate(40 38)" strokeLinecap="round" strokeLinejoin="round">
        <EmblemFigure
          identity={identity}
          gold={gold}
          ivory={ivory}
          ink={ink}
          mid={mid}
          bright={bright}
          light={light}
        />
      </g>
      <Seal arms={arms} gold={gold} accent={mid} />
    </svg>
  );
}
