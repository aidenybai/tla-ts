import { useState } from "react";
import { cn } from "cn";
import { maze } from "virtual:site-data";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { MAZE_HEART, MAZE_SQUARES, MAZE_START, MAZE_WALLS } from "@/lib/maze";

const HEART = "M-9-5h2v-2h5v2h4v-2h5v2h2v6H7v2H5v2H3v2H1v2h-2V7h-2V5h-2V3h-2V1h-2Z";

export const ArrowKeys = () => (
  <svg
    role="img"
    aria-label="Press the up arrow three times."
    viewBox="0 0 400 192"
    className="group w-full"
    fill="var(--card)"
    stroke="currentColor"
    strokeLinejoin="round"
  >
    <use href="/maze.svg#key" x="107" y="51" />
    <use
      href="/maze.svg#arrow"
      transform="matrix(1 .5 -1 .5 107 51) rotate(-90)"
      fill="currentColor"
    />
    <g className="motion-safe:transition-transform motion-safe:group-hover:translate-y-2">
      <use href="/maze.svg#key" x="233" y="51" fill="currentColor" />
      <use href="/maze.svg#arrow" transform="matrix(1 .5 -1 .5 233 51)" />
    </g>
    <use href="/maze.svg#key" x="170" y="82.5" />
    <use
      href="/maze.svg#arrow"
      transform="matrix(1 .5 -1 .5 170 82.5) rotate(180)"
      fill="currentColor"
    />
    <use href="/maze.svg#key" x="233" y="114" />
    <use
      href="/maze.svg#arrow"
      transform="matrix(1 .5 -1 .5 233 114) rotate(90)"
      fill="currentColor"
    />
    <path d="M310 23H294L266 34M270 30 266 34 272 35" fill="none" />
    <text x="318" y="27" className="font-pixel text-sm" fill="currentColor" stroke="none">
      ×3
    </text>
  </svg>
);

const LAYERS = MAZE_SQUARES.filter((square) => square.x + MAZE_START.y - square.y <= 3).toSorted(
  (left, right) => right.x - right.y - (left.x - left.y),
);

export const SearchLayers = () => (
  <svg
    role="img"
    aria-label="The first three moves can reach one, two, three, then four new squares, counting the starting square."
    viewBox="0 0 400 264"
    className="w-full font-pixel text-xs"
    stroke="currentColor"
    fill="var(--card)"
    strokeLinejoin="round"
  >
    <path d="M64 165 200 87 336 165 200 243Z" />
    <path
      d="M98 145.5 234 223.5M132 126 268 204M166 106.5 302 184.5M98 184.5 234 106.5M132 204 268 126M166 223.5 302 145.5"
      opacity=".55"
    />
    {LAYERS.map((square) => {
      const depth = square.x + MAZE_START.y - square.y;
      return (
        <g
          key={square.key}
          transform={`translate(${200 + (square.x + square.y - MAZE_START.y) * 34} ${223.5 - depth * 19.5})`}
        >
          <path
            d="M-34 0 0-19.5 34 0 0 19.5Z"
            fill="currentColor"
            fillOpacity={0.55 - depth * 0.15}
          />
          <text y="4" textAnchor="middle" stroke="none" fill="currentColor">
            {depth}
          </text>
          <path d="M0-9V-99" strokeDasharray="3 3" opacity=".6" />
        </g>
      );
    })}
    {LAYERS.map((square) => {
      const depth = square.x + MAZE_START.y - square.y;
      return (
        <g
          key={square.key}
          transform={`translate(${200 + (square.x + square.y - MAZE_START.y) * 34} ${106.5 - depth * 19.5})`}
        >
          <path d="M-34 0 0-19.5 34 0V18L0 37.5-34 18Z" />
          <path
            d="M-34 0 0-19.5 34 0 0 19.5Z"
            fill="currentColor"
            fillOpacity={0.55 - depth * 0.15}
          />
          <path d="M-34 0 0 19.5V37.5L-34 18Z" fill="currentColor" fillOpacity=".33" />
          <path d="M34 0 0 19.5V37.5L34 18Z" fill="currentColor" fillOpacity=".65" />
        </g>
      );
    })}
  </svg>
);

export const MoveGraph = () => (
  <svg
    role="img"
    aria-label="Up, right and right, up both take the player to (1, 5)."
    viewBox="0 0 400 162"
    className="w-full font-pixel text-xs"
    stroke="currentColor"
    fill="var(--card)"
  >
    <path
      d="M58 81C122 81 118 30 200 30S278 81 342 81C278 81 282 132 200 132S122 81 58 81Z"
      fill="none"
    />
    <path
      d="M118 54 126 53 123 61M274 57 282 58 279 50M118 108 126 109 123 101M274 105 282 104 279 112"
      fill="none"
    />
    <path d="M58 81H342M200 30V132" strokeDasharray="3 3" opacity=".5" />
    <circle cx="58" cy="81" r="24" />
    <circle cx="200" cy="30" r="24" />
    <circle cx="200" cy="132" r="24" />
    <circle cx="342" cy="81" r="24" fill="currentColor" />
    <g fill="currentColor" stroke="none" textAnchor="middle">
      <text x="58" y="85">
        0,6
      </text>
      <text x="200" y="34">
        0,5
      </text>
      <text x="200" y="136">
        1,6
      </text>
      <text x="342" y="85" fill="var(--card)">
        1,5
      </text>
      <text x="106" y="40">
        UP
      </text>
      <text x="294" y="40">
        RIGHT
      </text>
      <text x="106" y="133">
        RIGHT
      </text>
      <text x="294" y="133">
        UP
      </text>
    </g>
  </svg>
);

export const Trace = () => {
  const isHydrated = useIsHydrated();
  const [step, setStep] = useState(maze.trace.length - 1);
  const player = maze.trace[step];
  return (
    <div className="flex flex-col items-center gap-3 py-4">
      <svg
        aria-hidden
        viewBox="0 0 224 224"
        className="w-3/5"
        fill="currentColor"
        stroke="currentColor"
      >
        <path d="M0 0H224V224H0Z" fill="var(--card)" strokeWidth="2" />
        <path
          d="M32 0V224M64 0V224M96 0V224M128 0V224M160 0V224M192 0V224M0 32H224M0 64H224M0 96H224M0 128H224M0 160H224M0 192H224"
          fill="none"
          opacity=".35"
        />
        {MAZE_WALLS.map((wall) => (
          <rect
            key={wall.key}
            x={wall.x * 32}
            y={wall.y * 32}
            width="32"
            height="32"
            fillOpacity=".35"
          />
        ))}
        <polyline
          points={maze.trace
            .slice(0, step + 1)
            .map((square) => `${square.x * 32 + 16},${square.y * 32 + 16}`)
            .join(" ")}
          fill="none"
          strokeWidth="2"
        />
        {maze.trace.map((square, index) => (
          <circle
            key={`${square.x},${square.y}`}
            cx={square.x * 32 + 16}
            cy={square.y * 32 + 16}
            r={step === index ? 13 : 3}
            className={cn(index >= step && "fill-card")}
          />
        ))}
        <path
          d={HEART}
          transform={`translate(${MAZE_HEART.x * 32 + 16} ${MAZE_HEART.y * 32 + 16})`}
        />
      </svg>
      <div className="flex w-4/5 items-center gap-3 font-pixel text-[11px]">
        <span>
          STEP {step}/{maze.trace.length - 1}
        </span>
        <input
          type="range"
          disabled={!isHydrated}
          aria-label="Maze trace"
          aria-valuetext={`Move ${step}, position ${player.x}, ${player.y}`}
          value={step}
          max={maze.trace.length - 1}
          onChange={(event) => setStep(event.currentTarget.valueAsNumber)}
          className="h-6 min-w-0 flex-1 cursor-ew-resize accent-primary"
        />
        <span>
          ({player.x}, {player.y})
        </span>
      </div>
    </div>
  );
};
