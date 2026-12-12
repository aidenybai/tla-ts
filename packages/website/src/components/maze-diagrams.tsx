import { useState } from "react";
import { cn } from "cn";
import { getHeartMoves, getNextSquare, MAZE_HEART, MAZE_MAP, MAZE_START } from "./maze-scene";

const SQUARES = MAZE_MAP.flatMap((row, y) =>
  [...row].map((kind, x) => ({ x, y, kind, key: `${x},${y}` })),
);
const WALLS = SQUARES.filter((square) => square.kind === "#");
const HEART = "M-9-5h2v-2h5v2h4v-2h5v2h2v6H7v2H5v2H3v2H1v2h-2V7h-2V5h-2V3h-2V1h-2Z";

export const MazePlan = () => (
  <svg
    role="img"
    aria-label="A seven by seven maze with a gap in the wall above the heart."
    viewBox="0 0 400 192"
    className="w-full"
    fill="var(--card)"
    stroke="currentColor"
    strokeLinejoin="round"
  >
    <path d="M67 88 200 11 333 88V98L200 175 67 98Z" />
    <path d="M67 88 200 165 333 88V98L200 175 67 98Z" fill="currentColor" fillOpacity=".1" />
    <path d="M200 165V175" />
    <g transform="matrix(19 11 -19 11 200 11)" strokeWidth=".045">
      <path d="M0 0H7V7H0Z" />
      <path
        d="M1 0V7M2 0V7M3 0V7M4 0V7M5 0V7M6 0V7M0 1H7M0 2H7M0 3H7M0 4H7M0 5H7M0 6H7"
        opacity=".5"
      />
      <path d="M0 7V3H1V7Z" fill="currentColor" fillOpacity=".18" />
      <path d="M.5 6.5V3.5M.35 3.75.5 3.5.65 3.75" strokeWidth=".09" fill="none" />
    </g>
    {WALLS.map((wall) => (
      <g
        key={wall.key}
        transform={`translate(${200 + (wall.x - wall.y) * 19} ${22 + (wall.x + wall.y) * 11})`}
      >
        <path d="M-19 0V-18L0-29 19-18V0L0 11Z" />
        <path d="M-19 0V-18L0-7V11Z" fill="currentColor" fillOpacity=".36" />
        <path d="M19 0V-18L0-7V11Z" fill="currentColor" fillOpacity=".68" />
        <path d="M-19-18 0-29 19-18 0-7Z" fill="currentColor" fillOpacity=".12" />
      </g>
    ))}
    <ellipse cx="86" cy="88" rx="10" ry="5" />
    <path d="M76 88V78H96V88Q86 97 76 88Z" />
    <ellipse cx="86" cy="78" rx="10" ry="5" fill="currentColor" />
    <path d="M200 80V52" strokeDasharray="3 3" />
    <path d={HEART} transform="translate(200 41)" fill="currentColor" />
  </svg>
);

const LAYERS = SQUARES.filter((square) => square.x + MAZE_START.y - square.y <= 3).toSorted(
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

const getTrace = () => {
  const steps = [MAZE_START];
  for (const move of getHeartMoves(MAZE_START)) {
    steps.push(getNextSquare(steps[steps.length - 1], move));
  }
  return steps;
};

const STEPS = getTrace();

export const Trace = () => {
  const [step, setStep] = useState(STEPS.length - 1);
  const player = STEPS[step];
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
        {WALLS.map((wall) => (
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
          points={STEPS.slice(0, step + 1)
            .map((square) => `${square.x * 32 + 16},${square.y * 32 + 16}`)
            .join(" ")}
          fill="none"
          strokeWidth="2"
        />
        {STEPS.map((square, index) => (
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
          STEP {step}/{STEPS.length - 1}
        </span>
        <input
          type="range"
          aria-label="Maze trace"
          aria-valuetext={`Move ${step}, position ${player.x}, ${player.y}`}
          value={step}
          max={STEPS.length - 1}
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
