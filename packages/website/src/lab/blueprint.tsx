import { MAZE_HEART, type MazeMap, type Square } from "@/components/maze-scene";
import { cn } from "cn";
import { type Run, START } from "./run";

const CELL = 33;
const LIFT = 21;
const THICK = 5;
const WALL = 24;
const CENTER = { x: 400, y: 330 };

const spot = (x: number, y: number, height = 0) => ({
  x: CENTER.x + (x + y - 7) * CELL * 0.866,
  y: CENTER.y + (y - x) * CELL * -0.5 * -1 - height,
});
const list = (points: { x: number; y: number }[]) =>
  points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
const face = (square: Square, height: number, inset = 0) => [
  spot(square.x + inset, square.y + inset, height),
  spot(square.x + 1 - inset, square.y + inset, height),
  spot(square.x + 1 - inset, square.y + 1 - inset, height),
  spot(square.x + inset, square.y + 1 - inset, height),
];

interface BlockProps {
  square: Square;
  height: number;
  thick: number;
  inset: number;
  className: string;
}

const Block = (props: BlockProps) => {
  const top = face(props.square, props.height, props.inset);
  const low = face(props.square, props.height - props.thick, props.inset);
  return (
    <g className={props.className} strokeLinejoin="round">
      <polygon points={list([top[0], top[3], low[3], low[0]])} />
      <polygon points={list([top[3], top[2], low[2], low[3]])} />
      <polygon points={list(top)} />
    </g>
  );
};

interface CalloutProps {
  at: { x: number; y: number };
  to: { x: number; y: number };
  isLeft?: boolean;
  isDanger?: boolean;
  children: string;
}

const Callout = (props: CalloutProps) => (
  <g
    className={cn(
      "font-mono text-[13px]",
      props.isDanger
        ? "fill-destructive stroke-destructive"
        : "fill-syntax-number stroke-syntax-number",
    )}
  >
    <path
      d={`M${props.to.x} ${props.to.y} L${props.at.x} ${props.at.y}`}
      fill="none"
      strokeWidth={1}
    />
    <circle cx={props.at.x} cy={props.at.y} r={2.5} stroke="none" />
    <text
      x={props.to.x + (props.isLeft ? -8 : 8)}
      y={props.to.y + 4}
      stroke="none"
      textAnchor={props.isLeft ? "end" : "start"}
    >
      {props.children}
    </text>
  </g>
);

interface BlueprintProps {
  map: MazeMap;
  run: Run;
  move: number;
  onPick: (square: Square) => void;
}

export const Blueprint = (props: BlueprintProps) => {
  const run = props.run;
  const isDone = props.move >= run.depth;
  const isFailing = run.path.length > 0 && isDone;
  const squares = Array.from({ length: 49 }, (_item, index) => ({
    x: index % 7,
    y: Math.floor(index / 7),
  })).toSorted((first, second) => first.y - first.x - (second.y - second.x));
  const middle = (square: Square, height: number) => spot(square.x + 0.5, square.y + 0.5, height);
  const shown = run.spots.filter((item) => item.depth <= props.move);
  const last = shown[shown.length - 1];
  const wall =
    squares.find(
      (square) => props.map[square.y][square.x] === "#" && square.x === 4 && square.y === 4,
    ) ?? squares.findLast((square) => props.map[square.y][square.x] === "#");
  return (
    <svg
      viewBox="0 0 800 560"
      className="w-full select-none"
      role="img"
      aria-label="Every state of the maze game, each lifted by the number of moves it takes to reach."
    >
      <polygon
        points={list([
          spot(-0.15, -0.15, -4),
          spot(7.15, -0.15, -4),
          spot(7.15, 7.15, -4),
          spot(-0.15, 7.15, -4),
        ])}
        className="fill-none stroke-syntax-number/40"
      />
      {squares.map((square) => (
        <polygon
          key={`${square.x} ${square.y}`}
          points={list(face(square, 0))}
          onClick={() => props.onPick(square)}
          className="cursor-pointer fill-syntax-number/[0.03] stroke-syntax-number/25 hover:fill-syntax-number/20"
        />
      ))}
      {squares.map((square) => {
        const key = `${square.x} ${square.y}`;
        const state = shown.find(
          (item) => item.square.x === square.x && item.square.y === square.y,
        );
        const pick = () => props.onPick(square);
        if (props.map[square.y][square.x] === "#")
          return (
            <g key={key} onClick={pick} className="cursor-pointer">
              <Block
                square={square}
                height={WALL}
                thick={WALL}
                inset={0}
                className="fill-background stroke-syntax-number hover:fill-muted"
              />
            </g>
          );
        if (!state) return null;
        const height = state.depth * LIFT + THICK;
        const isOnPath = isFailing && run.path.includes(state);
        const foot = middle(square, 0);
        const top = middle(square, height - THICK);
        return (
          <g
            key={key}
            onClick={pick}
            className={cn(
              "cursor-pointer motion-safe:animate-rise-in",
              isFailing && !isOnPath && "opacity-45",
            )}
          >
            <path
              d={`M${foot.x} ${foot.y} L${top.x} ${top.y}`}
              strokeDasharray="2 4"
              className="stroke-syntax-number/50"
            />
            <Block
              square={square}
              height={height}
              thick={THICK}
              inset={0.08}
              className={
                isOnPath
                  ? "fill-destructive stroke-background"
                  : state.depth === props.move
                    ? "fill-syntax-number stroke-background"
                    : "fill-[color-mix(in_oklab,var(--syntax-number)_16%,var(--background))] stroke-syntax-number"
              }
            />
          </g>
        );
      })}
      {isFailing && (
        <polyline
          points={list(run.path.map((item) => middle(item.square, item.depth * LIFT + THICK)))}
          pathLength={1}
          strokeDasharray={1}
          className="fill-none stroke-destructive stroke-2 motion-safe:animate-[lab-draw_1200ms_ease-out_both]"
        />
      )}
      <Callout at={middle(START, THICK)} to={{ x: 150, y: middle(START, 0).y + 74 }} isLeft>
        robot starts here
      </Callout>
      {wall && (
        <Callout at={spot(wall.x + 0.9, wall.y + 0.9, WALL)} to={{ x: 560, y: 505 }}>
          walls
        </Callout>
      )}
      {!isDone && last && (
        <Callout
          at={middle(last.square, last.depth * LIFT + THICK)}
          to={{ x: 640, y: middle(last.square, last.depth * LIFT).y - 40 }}
        >
          {`${last.depth} moves in`}
        </Callout>
      )}
      {isFailing && (
        <Callout at={middle(MAZE_HEART, run.depth * LIFT + THICK)} to={{ x: 560, y: 40 }} isDanger>
          {`the heart, ${run.depth} moves in`}
        </Callout>
      )}
      {isDone && !isFailing && (
        <Callout at={middle(MAZE_HEART, 4)} to={{ x: 560, y: 60 }}>
          the heart: no path gets here
        </Callout>
      )}
      <text
        {...middle(MAZE_HEART, isFailing ? run.depth * LIFT + THICK + 8 : 4)}
        textAnchor="middle"
        className="pointer-events-none fill-destructive text-[22px]"
      >
        ♥
      </text>
    </svg>
  );
};
