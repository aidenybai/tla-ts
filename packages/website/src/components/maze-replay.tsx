import { useEffect, useMemo, useState } from "react";
import { cn } from "cn";
import { getPath, type Search } from "@/lib/search";
import { useMediaQuery } from "@/hooks/use-media-query";
import { MazeBoard } from "./maze-board";
import { getStateSquare } from "./maze-scene";

const TRY_MS = 115;

interface MazeReplayProps {
  search: Search;
}

export const MazeReplay = (props: MazeReplayProps) => {
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [played, setPlayed] = useState(props.search);
  const [attempt, setAttempt] = useState(0);
  if (played !== props.search) {
    setPlayed(props.search);
    setAttempt(0);
  }
  const replay = useMemo(() => {
    const checked = props.search.checkedStates;
    return {
      states: [
        ...checked.filter((state) => !state.isFailing),
        ...checked.filter((state) => state.isFailing),
      ],
      statesById: new Map(checked.map((state) => [state.id, state])),
    };
  }, [props.search]);
  const states = replay.states;
  const isDone = isReduced || attempt >= states.length;
  useEffect(() => {
    if (isDone) return;
    const moves = setInterval(() => setAttempt((current) => current + 1), TRY_MS);
    return () => clearInterval(moves);
  }, [isDone]);
  const triedCount = isDone ? states.length : attempt + 1;
  const tried = states[triedCount - 1];
  const player = getStateSquare(tried);
  const cameFrom = getStateSquare(replay.statesById.get(tried.parentId ?? "") ?? tried);
  const trail = getPath(replay.statesById, tried.id).map(getStateSquare).toReversed();
  return (
    <div className="flex flex-col gap-2 max-sm:grid max-sm:grid-cols-[minmax(0,9rem)_minmax(8.75rem,1fr)] max-sm:items-center max-sm:gap-x-3">
      <MazeBoard
        label={`A maze where the checker tries every move. ${triedCount} of ${states.length} tried.`}
        view={{
          player,
          cameFrom,
          yaw: Math.atan2(player.x - cameFrom.x, player.y - cameFrom.y),
          trail: tried.isFailing ? [] : trail,
          reached: states
            .slice(0, triedCount)
            .map((state) => ({ ...getStateSquare(state), isFailing: state.isFailing })),
          route: tried.isFailing ? trail : undefined,
          isHeartTaken: tried.isFailing,
          isStill: isReduced,
        }}
        className={cn(isDone && tried.isFailing && "motion-safe:animate-shake")}
      />
      {!isDone && (
        <p
          aria-live="polite"
          className="px-1 pb-0.5 text-xs text-pretty text-muted-foreground tabular-nums max-sm:px-0"
        >
          {`Trying move ${triedCount} of ${states.length}.`}
        </p>
      )}
    </div>
  );
};
