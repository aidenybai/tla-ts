import { IconBug } from "@pierre/icons";
import { useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { Search } from "@/lib/search";
import { MazeBoard } from "./maze-board";
import { useMazeReplay } from "./maze-replay";
import { MAZE_HEART, MAZE_MAP, type Square } from "./maze-scene";

const DIRECTIONS = [
  { name: "up", move: [0, -1], key: "ArrowUp", glyph: "↑" },
  { name: "left", move: [-1, 0], key: "ArrowLeft", glyph: "←" },
  { name: "down", move: [0, 1], key: "ArrowDown", glyph: "↓" },
  { name: "right", move: [1, 0], key: "ArrowRight", glyph: "→" },
] as const;

type Direction = (typeof DIRECTIONS)[number];

const getNextSquare = (from: Square, direction: Direction): Square => {
  const next = { x: from.x + direction.move[0], y: from.y + direction.move[1] };
  const square = MAZE_MAP[next.y]?.[next.x];
  return square === undefined || square === "#" ? from : next;
};

const isSame = (first: Square, second: Square) => first.x === second.x && first.y === second.y;

export interface MazeCall {
  player: Square;
  isMoved: boolean;
}

interface MazeProps {
  start: Square;
  /** A finished check, whose moves the board replays in place of the reader's. */
  search: Search | undefined;
  /** Holds the replay of the search on the path it is showing. */
  isPaused: boolean;
  /** Stops the replay on the last path that keeps the rule, before it shows the bug. */
  isBugHeld: boolean;
  isIntroHidden: boolean;
  /** Runs on each move the reader asks for, with where it left the robot. */
  onCall: (call: MazeCall) => void;
  onBugFound: () => void;
}

export const Maze = (props: MazeProps) => {
  const start = props.start;
  const [trail, setTrail] = useState<Square[]>([start]);
  const [placed, setPlaced] = useState(start);
  if (placed !== start) {
    setPlaced(start);
    setTrail([start]);
  }
  const [hasPlayed, setHasPlayed] = useState(false);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const player = trail[trail.length - 1];
  const cameFrom = trail.at(-2);
  const hasBug = isSame(player, MAZE_HEART);
  const replay = useMazeReplay(props.search, {
    isPaused: props.isPaused,
    isBugHeld: props.isBugHeld,
  });
  const isBugShown = replay ? replay.isBugShown : hasBug;
  const rootRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(rootRef, { amount: 0.5 });

  const call = (direction: Direction) => {
    setHasPlayed(true);
    const from = hasBug ? start : player;
    const next = getNextSquare(from, direction);
    setTrail(hasBug ? [start, next] : isSame(next, from) ? trail : [...trail, next]);
    props.onCall({ player: next, isMoved: !isSame(next, from) });
    if (isSame(next, MAZE_HEART)) props.onBugFound();
  };
  useEffect(() => {
    if (!isInView) return;
    const handleKey = (event: KeyboardEvent) => {
      const found = DIRECTIONS.find((item) => item.key === event.key);
      if (!found || replay || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select"))
        return;
      event.preventDefault();
      call(found);
    };
    addEventListener("keydown", handleKey);
    return () => removeEventListener("keydown", handleKey);
  });
  return (
    <div
      ref={rootRef}
      className="relative flex flex-col gap-2 max-sm:grid max-sm:grid-cols-[minmax(0,9rem)_minmax(8.75rem,1fr)] max-sm:items-center max-sm:gap-x-3"
    >
      <MazeBoard
        label="A maze with a robot in one corner and a heart in the middle, behind walls. The arrow keys move the robot."
        view={
          replay?.view ?? {
            player,
            cameFrom: undefined,
            yaw: cameFrom ? Math.atan2(player.x - cameFrom.x, player.y - cameFrom.y) : 0,
            trail,
            echoes: [],
            reached: [],
            route: undefined,
            isHeartTaken: hasBug,
            isStill: isReduced,
          }
        }
        onPick={(square) => {
          if (replay) return;
          const direction = DIRECTIONS.find(
            (found) =>
              square.x === player.x + found.move[0] && square.y === player.y + found.move[1],
          );
          if (direction) call(direction);
        }}
        className={cn(isBugShown && "motion-safe:animate-shake")}
      >
        <button
          type="button"
          aria-label="Start"
          disabled={hasPlayed}
          onClick={() => setHasPlayed(true)}
          className={cn(
            "absolute inset-0 flex cursor-pointer items-center justify-center bg-card/40 backdrop-blur-[3px] transition-opacity duration-200 ease-out motion-reduce:transition-none pointer-coarse:hidden",
            (hasPlayed || props.isIntroHidden || replay) && "pointer-events-none opacity-0",
          )}
        >
          <span className="grid grid-cols-3 gap-1">
            {DIRECTIONS.map((direction) => (
              <Kbd
                key={direction.name}
                className={cn(
                  direction.name === "up" && "col-start-2",
                  direction.name === "left" && "col-start-1",
                )}
              >
                {direction.glyph}
              </Kbd>
            ))}
          </span>
        </button>
        {isBugShown && (
          <p className="absolute top-1.5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-destructive px-2 py-0.5 text-xs whitespace-nowrap text-white shadow-raised motion-safe:animate-drop-in">
            <IconBug className="size-3" />
            Bug found
          </p>
        )}
      </MazeBoard>
      {replay?.status && (
        <p
          aria-live="polite"
          className="px-1 pb-0.5 text-xs text-pretty text-muted-foreground tabular-nums max-sm:px-0 sm:absolute sm:inset-x-0 sm:bottom-0 sm:rounded-b-lg sm:bg-card/80 sm:pt-0.5"
        >
          {replay.status}
        </p>
      )}
      <div
        hidden={replay !== undefined}
        className="hidden pointer-coarse:grid grid-cols-3 gap-1 self-center max-sm:col-start-2 max-sm:justify-self-start"
      >
        {DIRECTIONS.map((direction) => (
          <Button
            key={direction.name}
            aria-label={`Move ${direction.name}`}
            onClick={() => call(direction)}
            className={cn(
              "size-11 text-base after:hidden",
              direction.name === "up" && "col-start-2",
              direction.name === "left" && "col-start-1",
            )}
          >
            {direction.glyph}
          </Button>
        ))}
      </div>
    </div>
  );
};
