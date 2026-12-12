import { useState } from "react";
import { cn } from "cn";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { MAZE_HEART, MAZE_MAP, MAZE_START, searchMaze, type Square } from "@/lib/maze";
import { ToggleGroup } from "./ui/toggle-group";

const SPRITE = "/maze-figure.svg";
const HEART = "M-9-5h2v-2h5v2h4v-2h5v2h2v6H7v2H5v2H3v2H1v2h-2V7h-2V5h-2V3h-2V1h-2Z";
const TEST_PATH = [0, 1, 2, 3].map((moves) => ({ x: MAZE_START.x, y: MAZE_START.y - moves }));

const squares = MAZE_MAP.flatMap((row, y) =>
  [...row].map((kind, x) => ({ x, y, kind, key: `${x},${y}` })),
);
const walls = squares.filter((square) => square.kind === "#");
const positions = squares.filter((square) => square.kind !== "#");
const search = searchMaze();

const getPoint = (square: Square) =>
  `${(square.x - square.y) * 32},${(square.x + square.y - 6) * 18}`;

const edges = positions
  .flatMap((square) =>
    [
      { x: square.x + 1, y: square.y },
      { x: square.x, y: square.y + 1 },
    ].map((next) =>
      positions.some((found) => found.x === next.x && found.y === next.y)
        ? `M${getPoint(square)}L${getPoint(next)}`
        : "",
    ),
  )
  .join("");

const MazeModel = () => {
  const [mode, setMode] = useState("check");
  const isTest = mode === "test";
  const trace = isTest ? TEST_PATH : search.trace;
  const visited = isTest ? TEST_PATH : search.visited;
  const points = trace.map(getPoint).join(" ");
  return (
    <div className="relative">
      <svg
        role="img"
        aria-label={`The maze, its state graph and the path ${isTest ? "the unit test takes" : "to the heart"}. ${visited.length} squares visited, ${trace.length - 1} moves.`}
        viewBox="0 0 880 832"
        className="mx-auto w-full max-w-md font-pixel text-[24px] max-sm:stroke-[1.5] sm:text-[22px]"
        fill="var(--card)"
        stroke="currentColor"
        strokeLinejoin="round"
      >
        <use href={`${SPRITE}#guides`} />
        <g transform="translate(440 655)">
          <use href={`${SPRITE}#base`} />
          <use href={`${SPRITE}#grid`} />
          {walls.map((wall) => (
            <use
              key={wall.key}
              href={`${SPRITE}#blocked`}
              transform={`translate(${getPoint(wall)})`}
            />
          ))}
          <polyline points={points} fill="none" strokeWidth="4" />
          {trace.map((square, index) => (
            <g key={getPoint(square)} transform={`translate(${getPoint(square)})`}>
              <circle
                r="12"
                strokeWidth="1.5"
                fill={index === trace.length - 1 ? "currentColor" : "var(--card)"}
              />
              <text
                textAnchor="middle"
                y="4"
                stroke="none"
                className="text-sm"
                fill={index === trace.length - 1 ? "var(--card)" : "currentColor"}
              >
                {index}
              </text>
            </g>
          ))}
        </g>
        <g transform="translate(440 425)">
          <use href={`${SPRITE}#plate`} />
          <path d={edges} fill="none" />
          <polyline points={points} fill="none" strokeWidth="4" />
          {positions.map((square) => (
            <circle
              key={square.key}
              transform={`translate(${getPoint(square)})`}
              r="7"
              className="motion-safe:transition-[fill] motion-safe:duration-300"
              fill={
                visited.some((state) => state.x === square.x && state.y === square.y)
                  ? "currentColor"
                  : "var(--card)"
              }
            />
          ))}
        </g>
        <g transform="translate(440 154)">
          <use href={`${SPRITE}#base`} />
          <use href={`${SPRITE}#grid`} />
          <polyline points={points} strokeWidth="3" strokeDasharray="6 5" fill="none" />
          {walls.map((wall) => (
            <use
              key={wall.key}
              href={`${SPRITE}#wall`}
              transform={`translate(${getPoint(wall)})`}
            />
          ))}
          <use href={`${SPRITE}#robot`} transform={`translate(${getPoint(MAZE_START)})`} />
          <use href={`${SPRITE}#heart`} />
        </g>
        <g fill="none">
          <path d="M178 115H222M216 112 222 115 216 118M702 55H584L465 64M471 60 465 64 472 67" />
          <path d="M702 195H626L489 160M496 158 489 160 494 165" />
          <path d="M178 425H236M230 422 236 425 230 428M702 393H652L584 398M590 394 584 398 591 401" />
          <path d="M178 655H229M223 652 229 655 223 658" />
          <path
            d={
              isTest
                ? "M702 601H362M368 598 362 601 368 604"
                : "M702 655H458M464 652 458 655 464 658"
            }
          />
        </g>
        <g stroke="none" fill="currentColor">
          <text x="166" y="119" textAnchor="end">
            PLAYER
          </text>
          <text x="714" y="59">
            HEART
          </text>
          <text x="714" y="199">
            WALL
          </text>
          <text x="166" y="429" textAnchor="end">
            VISITED
          </text>
          <text x="714" y="397">
            MOVE
          </text>
          <text x="166" y="659" textAnchor="end">
            START
          </text>
          <text x="714" y={isTest ? 605 : 659}>
            {isTest ? "SAFE" : "VIOLATION"}
          </text>
        </g>
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs">
        <span role="status" className="font-mono text-muted-foreground">
          {visited.length} states / {trace.length - 1} moves
        </span>
        <ToggleGroup.Root label="Compare paths" variant="pill" value={mode} onValueChange={setMode}>
          <ToggleGroup.Item value="test">Unit test</ToggleGroup.Item>
          <ToggleGroup.Item value="check">Model check</ToggleGroup.Item>
        </ToggleGroup.Root>
      </div>
    </div>
  );
};

const MoveGraph = () => (
  <svg
    role="img"
    aria-label="Up then right, and right then up, both take the player to (1, 5)."
    viewBox="0 0 400 162"
    className="mx-auto w-full max-w-sm font-pixel text-xs"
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

const MazeTrace = () => {
  const isHydrated = useIsHydrated();
  const [step, setStep] = useState(search.trace.length - 1);
  const player = search.trace[step];
  return (
    <div className="flex flex-col items-center gap-3">
      <svg
        aria-hidden
        viewBox="0 0 224 224"
        className="w-1/2 max-w-48"
        fill="currentColor"
        stroke="currentColor"
      >
        <path d="M0 0H224V224H0Z" fill="var(--card)" strokeWidth="2" />
        <path
          d="M32 0V224M64 0V224M96 0V224M128 0V224M160 0V224M192 0V224M0 32H224M0 64H224M0 96H224M0 128H224M0 160H224M0 192H224"
          fill="none"
          opacity=".35"
        />
        {walls.map((wall) => (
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
          points={search.trace
            .slice(0, step + 1)
            .map((square) => `${square.x * 32 + 16},${square.y * 32 + 16}`)
            .join(" ")}
          fill="none"
          strokeWidth="2"
        />
        {search.trace.map((square, index) => (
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
      <div className="flex w-4/5 max-w-80 items-center gap-3 font-mono text-xs text-muted-foreground">
        <span>
          Step {step}/{search.trace.length - 1}
        </span>
        <input
          type="range"
          disabled={!isHydrated}
          aria-label="Maze trace"
          aria-valuetext={`Move ${step}, position ${player.x}, ${player.y}`}
          value={step}
          max={search.trace.length - 1}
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

const FIGURES = new Map([
  ["maze-model", MazeModel],
  ["move-graph", MoveGraph],
  ["maze-trace", MazeTrace],
]);

interface MazeFigureProps {
  name: string;
  caption: string;
}

export const MazeFigure = (props: MazeFigureProps) => {
  const Figure = FIGURES.get(props.name);
  return (
    <figure className="flex flex-col gap-2 text-foreground [--card:var(--background)]">
      {Figure && <Figure />}
      <figcaption className="text-center text-xs text-pretty text-muted-foreground">
        {props.caption}
      </figcaption>
    </figure>
  );
};
