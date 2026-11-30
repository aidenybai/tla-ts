import { useEffect, useMemo, useState } from "react";
import type { Search } from "@/lib/search";
import { useMediaQuery } from "@/hooks/use-media-query";
import { StateFan } from "./state-fan";

// How long the robot spends on each move of the search it plays back.
const TRY_MS = 230;

interface MazeReplayProps {
  search: Search;
}

// Plays a search back: the board the reader played on becomes the first of the states the search
// tried, and the rest pour out of it one by one as the search reaches them.
export const MazeReplay = (props: MazeReplayProps) => {
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [played, setPlayed] = useState(props.search);
  // The move of the search the robot is making.
  const [attempt, setAttempt] = useState(0);
  if (played !== props.search) {
    setPlayed(props.search);
    setAttempt(0);
  }
  // The states the search reached, in the order it reached them, with the heart last.
  const states = useMemo(() => {
    const checked = props.search.checkedStates;
    return [
      ...checked.filter((state) => !state.isFailing),
      ...checked.filter((state) => state.isFailing),
    ];
  }, [props.search]);
  const isDone = isReduced || attempt >= states.length;
  useEffect(() => {
    if (isDone) return;
    const moves = setInterval(() => setAttempt((current) => current + 1), TRY_MS);
    return () => clearInterval(moves);
  }, [isDone]);
  const triedCount = isDone ? states.length : attempt + 1;
  return (
    <div className="flex flex-col gap-2 max-sm:grid max-sm:grid-cols-[minmax(0,9rem)_minmax(8.75rem,1fr)] max-sm:items-center max-sm:gap-x-3">
      <StateFan states={states} triedCount={triedCount} stepMs={TRY_MS} isStill={isReduced} />
      <p
        aria-live="polite"
        className="px-1 pb-0.5 text-xs text-pretty text-muted-foreground tabular-nums max-sm:px-0"
      >
        {isDone
          ? `Tried ${states.length} squares. Reached the heart in ${props.search.states.length - 1} moves.`
          : `Trying move ${triedCount} of ${states.length}.`}
      </p>
    </div>
  );
};
