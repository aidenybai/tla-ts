import type { SearchState } from "@/lib/search";
import { getStateSquare, MAZE_HEART, MAZE_MAP } from "./maze-scene";

const SQUARE_PX = 10;
const INSET_PX = 6;

export const MAZE_CARD_PX = MAZE_MAP.length * SQUARE_PX + INSET_PX * 2;

const WALLS = MAZE_MAP.flatMap((row, y) =>
  [...row].flatMap((kind, x) => (kind === "#" ? [{ x, y }] : [])),
);

interface MazeCardProps {
  state: SearchState;
}

export const MazeCard = (props: MazeCardProps) => {
  const player = getStateSquare(props.state);
  return (
    <g transform={`translate(${INSET_PX},${INSET_PX})`}>
      {WALLS.map((wall) => (
        <rect
          key={`${wall.x} ${wall.y}`}
          x={wall.x * SQUARE_PX}
          y={wall.y * SQUARE_PX}
          width={SQUARE_PX}
          height={SQUARE_PX}
          className="fill-border"
        />
      ))}
      {!props.state.isFailing && (
        <circle
          cx={(MAZE_HEART.x + 0.5) * SQUARE_PX}
          cy={(MAZE_HEART.y + 0.5) * SQUARE_PX}
          r={2.5}
          className="fill-destructive/60"
        />
      )}
      <circle
        cx={(player.x + 0.5) * SQUARE_PX}
        cy={(player.y + 0.5) * SQUARE_PX}
        r={3.5}
        className={props.state.isFailing ? "fill-destructive" : "fill-foreground"}
      />
    </g>
  );
};
