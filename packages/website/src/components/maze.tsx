import { IconBug } from "@pierre/icons";
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { useInView } from "@/hooks/use-in-view";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { Search } from "@/lib/search";
import { MazeBoard } from "./maze-board";
import { useMazeReplay } from "./maze-replay";
import { DIRECTIONS, type Direction, getNextSquare, MAZE_HEART, type Square } from "./maze-scene";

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
  /** Hides what invites the reader to play, while the tour moves the robot. */
  isIntroHidden: boolean;
  /** On a phone, the board grows to the full width, over what's below it. */
  isZoomed: boolean;
  /** Something covers the board, so it holds its last frame. */
  isCovered: boolean;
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
  const boardRef = useRef<HTMLDivElement>(null);
  const isStartHidden = hasPlayed || props.isIntroHidden || replay !== undefined;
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
      if (!found || replay || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return;
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) return;
      event.preventDefault();
      call(found);
    };
    addEventListener("keydown", handleKey);
    return () => removeEventListener("keydown", handleKey);
  });
  return (
    <div
      ref={rootRef}
      className="relative flex flex-col gap-2 max-sm:@container max-sm:grid max-sm:grid-cols-[min(9rem,50%)_1fr] max-sm:items-center max-sm:gap-x-3 max-[22.5rem]:grid-cols-[40%_1fr]"
    >
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute -inset-x-4 -top-2 z-10 h-[calc(100cqw+9rem)] bg-linear-to-b from-card from-85% to-transparent transition-opacity duration-300 ease-out motion-reduce:transition-none sm:hidden",
          !props.isZoomed && "opacity-0",
        )}
      />
      <div
        ref={boardRef}
        data-tour-board
        role="application"
        aria-label="Maze game"
        tabIndex={0}
        className={cn(
          "rounded-xl outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white max-sm:[--board:min(9rem,50cqw)] max-[22.5rem]:[--board:40cqw]",
          "max-sm:relative max-sm:z-10 max-sm:m-0.5 max-sm:rounded-xl max-sm:bg-linear-to-b max-sm:from-crt-case max-sm:to-crt-case-deep max-sm:p-1.5 max-sm:pb-0 max-sm:shadow-raised max-sm:ring-1 max-sm:ring-black/15 max-sm:transition-[width,margin] max-sm:duration-500 max-sm:ease-(--ease-out) motion-reduce:transition-none max-sm:dark:ring-white/10",
          props.isZoomed
            ? "max-sm:mb-[calc((var(--board)-100cqw)*0.95+2px)] max-sm:w-[calc(100cqw-4px)]"
            : "max-sm:w-[calc(var(--board)-4px)]",
        )}
      >
        <div className="dark relative overflow-hidden rounded-[10px] bg-black text-foreground ring-1 ring-black/70">
          <MazeBoard
            isCovered={props.isCovered}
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
              disabled={isStartHidden}
              onClick={() => {
                setHasPlayed(true);
                boardRef.current?.focus();
              }}
              className={cn(
                "absolute inset-0 flex cursor-pointer items-center justify-center rounded-[10px] bg-card/40 backdrop-blur-[3px] transition-opacity duration-200 ease-out motion-reduce:transition-none max-sm:hidden pointer-coarse:hidden",
                "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white",
                isStartHidden && "pointer-events-none opacity-0",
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
              <p className="absolute top-1.5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-destructive px-2 py-0.5 text-xs whitespace-nowrap text-background shadow-raised motion-safe:animate-drop-in">
                <IconBug className="size-3" />
                Bug found
              </p>
            )}
          </MazeBoard>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(to_bottom,transparent_0_2px,rgb(0_0_0/0.3)_2px_3px)]"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-1/4 bg-linear-to-b from-transparent via-white/8 to-transparent motion-safe:animate-crt-roll motion-reduce:hidden"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(ellipse_at_28%_12%,rgb(255_255_255/0.12),transparent_50%)] shadow-[inset_0_0_22px_rgb(0_0_0/0.7),inset_0_0_4px_rgb(0_0_0/0.9)]"
          />
        </div>
        <div className="flex h-5 items-center justify-between px-1.5">
          <span className="font-pixel text-[9px] text-crt-label">TLA-ts</span>
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full transition-colors duration-200",
              isBugShown
                ? "bg-destructive shadow-[0_0_6px_var(--destructive)]"
                : "bg-crt-light shadow-[0_0_6px_var(--crt-light)]",
            )}
          />
        </div>
      </div>
      {replay?.status && (
        <p
          aria-live="polite"
          className="px-1 pb-0.5 text-xs text-pretty text-muted-foreground tabular-nums max-sm:px-0 sm:absolute sm:inset-x-0 sm:bottom-5 sm:rounded-b-[10px] sm:bg-card/80 sm:pt-0.5"
        >
          {replay.status}
        </p>
      )}
      <div
        hidden={replay !== undefined || props.isIntroHidden}
        className="hidden grid-cols-3 gap-1 self-center max-sm:col-start-2 max-sm:grid max-sm:justify-self-center pointer-coarse:grid"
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
