import { useEffect, useMemo, useState } from "react";
import { getPath, type Search } from "@/lib/search";
import { useMediaQuery } from "@/hooks/use-media-query";
import { getStateSquare } from "@/lib/maze";
import type { MazeView } from "./maze-scene";

const TRY_MS = 115;

interface MazeReplay {
  view: MazeView;
  status: string | undefined;
  isBugShown: boolean;
}

interface ReplayControls {
  isPaused: boolean;
  isBugHeld: boolean;
}

export const useMazeReplay = (
  search: Search | undefined,
  controls: ReplayControls,
): MazeReplay | undefined => {
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [played, setPlayed] = useState(search);
  const [attempt, setAttempt] = useState(0);
  if (played !== search) {
    setPlayed(search);
    setAttempt(0);
  }
  const replay = useMemo(() => {
    const checked = search?.checkedStates ?? [];
    const statesById = new Map(checked.map((state) => [state.id, state]));
    const states = [
      ...checked.filter((state) => !state.isFailing),
      ...checked.filter((state) => state.isFailing),
    ];
    return {
      states,
      statesById,
      paths: states.map((state) => getPath(statesById, state.id).map(getStateSquare).toReversed()),
    };
  }, [search]);
  const states = replay.states;
  const count = controls.isBugHeld
    ? states.filter((state) => !state.isFailing).length
    : states.length;
  const isDone = isReduced || attempt >= count;
  useEffect(() => {
    if (isDone || controls.isPaused) return;
    const moves = setInterval(() => setAttempt((current) => current + 1), TRY_MS);
    return () => clearInterval(moves);
  }, [isDone, controls.isPaused]);
  const triedCount = isDone ? count : attempt + 1;
  const tried = states.at(triedCount - 1);
  if (tried === undefined) return undefined;
  const isBugShown = isDone && tried.isFailing;
  const trail = replay.paths[triedCount - 1];
  const player = isBugShown ? getStateSquare(tried) : trail[0];
  const cameFrom = isBugShown
    ? getStateSquare(replay.statesById.get(tried.parentId ?? "") ?? tried)
    : player;
  return {
    view: {
      player,
      cameFrom,
      yaw: Math.atan2(player.x - cameFrom.x, player.y - cameFrom.y),
      trail: tried.isFailing ? [] : trail,
      echoes: replay.paths.slice(0, triedCount - 1).map((path) => path.slice(-2)),
      reached: states
        .slice(0, triedCount)
        .map((state) => ({ ...getStateSquare(state), isFailing: state.isFailing })),
      route: tried.isFailing ? trail : undefined,
      isHeartTaken: tried.isFailing,
      isStill: isReduced,
    },
    status: isDone ? undefined : `Trying move ${triedCount} of ${states.length}.`,
    isBugShown,
  };
};
