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
import {
  DIRECTIONS,
  type Direction,
  getNextSquare,
  MAZE_HEART,
  type MazeMap,
  type Square,
} from "./maze-scene";

const isSame = (first: Square, second: Square) => first.x === second.x && first.y === second.y;

export interface MazeCall {
  player: Square;
  isMoved: boolean;
}

interface MazeProps {
  map: MazeMap;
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
  /** Runs when the reader clicks a square, unless the tour is on. */
  onBuild: ((square: Square) => void) | undefined;
}

export const Maze = (props: MazeProps) => {
  const start = props.start;
  const [trail, setTrail] = useState<Square[]>([start]);
  const [placed, setPlaced] = useState({ start, map: props.map });
  if (placed.start !== start || placed.map !== props.map) {
    setPlaced({ start, map: props.map });
    setTrail([start]);
  }
  const [hasPlayed, setHasPlayed] = useState(false);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const player = trail[trail.length - 1];
  const cameFrom = trail.at(-2);
  const hasBug = isSame(player, MAZE_HEART);
  const replay = useMazeReplay(props.search, {
    map: props.map,
    isPaused: props.isPaused,
    isBugHeld: props.isBugHeld,
  });
  const isBugShown = replay ? replay.isBugShown : hasBug;
  const rootRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const hasKeys = replay === undefined && !props.isIntroHidden;
  const isStartHidden = hasPlayed || !hasKeys;
  const isInView = useInView(rootRef, { amount: 0.5 });

  const call = (direction: Direction) => {
    setHasPlayed(true);
    const from = hasBug ? start : player;
    const next = getNextSquare(props.map, from, direction);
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
      className="relative max-sm:@container max-sm:[--full:min(100cqw,22rem)] max-sm:[--small:0.45] max-[22.5rem]:[--small:0.4]"
    >
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute -inset-x-4 -top-2 z-10 h-[calc(var(--full)+9rem)] bg-linear-to-b from-card from-85% to-transparent transition-opacity duration-300 ease-out motion-reduce:transition-none sm:hidden",
          !props.isZoomed && "opacity-0",
        )}
      />
      <div className="relative flex flex-col gap-2 max-sm:mx-auto max-sm:h-[calc(var(--full)*var(--small)*0.95)] max-sm:w-(--full)">
        <div
          ref={boardRef}
          data-tour-board
          role="application"
          aria-label="Maze game"
          tabIndex={0}
          className={cn(
            "rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
            "max-sm:absolute max-sm:inset-x-0 max-sm:top-0 max-sm:z-10 max-sm:origin-top-left max-sm:scale-(--size) max-sm:transition-transform max-sm:duration-500 max-sm:ease-(--ease-out) motion-reduce:transition-none",
            props.isZoomed ? "max-sm:[--size:1]" : "max-sm:[--size:var(--small)]",
            !props.isZoomed && !hasKeys && "max-sm:translate-x-[calc((1-var(--small))*50%)]",
          )}
        >
          <MazeBoard
            isCovered={props.isCovered}
            label="A maze with a robot in one corner and a heart in the middle, behind walls. The arrow keys move the robot. Click a square to add or remove a wall."
            view={
              replay?.view ?? {
                map: props.map,
                player,
                cameFrom,
                yaw: cameFrom ? Math.atan2(player.x - cameFrom.x, player.y - cameFrom.y) : 0,
                trail,
                reached: [],
                isHeartTaken: hasBug,
                isStill: isReduced,
              }
            }
            onPick={props.onBuild}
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
                "absolute bottom-2 left-1/2 -translate-x-1/2 cursor-pointer rounded-[10px] transition-opacity duration-200 ease-out motion-reduce:transition-none max-sm:hidden pointer-coarse:hidden",
                "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
                isStartHidden && "pointer-events-none opacity-0",
              )}
            >
              <span className="dark grid grid-cols-3 gap-1 text-foreground">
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
            <div aria-live="polite">
              {isBugShown && (
                <p
                  className={cn(
                    "absolute -top-0.5 left-1/2 flex origin-top -translate-x-1/2 scale-[calc(1/var(--size))] items-center gap-1 rounded-full bg-destructive px-2 py-0.5 text-xs whitespace-nowrap text-background shadow-raised motion-safe:animate-drop-in",
                    props.search && "max-sm:hidden",
                  )}
                >
                  <IconBug className="size-3" />
                  Bug found
                </p>
              )}
            </div>
          </MazeBoard>
        </div>
        <div
          hidden={!hasKeys}
          className="hidden grid-cols-3 gap-1 self-center max-sm:absolute max-sm:top-1/2 max-sm:right-0 max-sm:grid max-sm:-translate-y-1/2 max-sm:self-auto pointer-coarse:grid"
        >
          {DIRECTIONS.map((direction) => (
            <Button
              key={direction.name}
              aria-label={`Move ${direction.name}`}
              onClick={() => call(direction)}
              className={cn(
                "size-[44px] text-base after:hidden",
                direction.name === "up" && "col-start-2",
                direction.name === "left" && "col-start-1",
              )}
            >
              {direction.glyph}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
};
