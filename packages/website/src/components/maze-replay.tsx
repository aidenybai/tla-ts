import { useEffect, useMemo, useState } from "react";
import { getPath, getStatesById, type Search } from "@/lib/search";
import { useMediaQuery } from "@/hooks/use-media-query";
import { getStateSquare, type MazeView } from "./maze-scene";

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
    const statesById = getStatesById(checked);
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
  const lastPath = replay.paths.at(count - 1);
  const walkCount =
    lastPath !== undefined && states.at(count - 1)?.isFailing ? lastPath.length - 1 : 0;
  const isDone = isReduced || attempt >= count + walkCount;
  useEffect(() => {
    if (isDone || controls.isPaused) return;
    const moves = setInterval(() => setAttempt((current) => current + 1), TRY_MS);
    return () => clearInterval(moves);
  }, [isDone, controls.isPaused]);
  const triedCount = isReduced ? count : Math.min(count, attempt + 1);
  const tried = states.at(triedCount - 1);
  if (tried === undefined) return undefined;
  const path = replay.paths[triedCount - 1];
  const walked = tried.isFailing ? (isDone ? walkCount : Math.max(0, attempt + 1 - count)) : 0;
  const player = path[walked];
  const cameFrom = path[Math.max(0, walked - 1)];
  const isBugShown = isDone && tried.isFailing;
  return {
    view: {
      player,
      cameFrom,
      yaw: Math.atan2(player.x - cameFrom.x, player.y - cameFrom.y),
      trail: tried.isFailing ? path.slice(0, walked + 1) : path,
      reached: states.slice(0, triedCount).map(getStateSquare),
      isHeartTaken: isBugShown,
      isStill: isReduced,
    },
    status: triedCount === count ? undefined : `Trying move ${triedCount} of ${states.length}.`,
    isBugShown,
  };
};
