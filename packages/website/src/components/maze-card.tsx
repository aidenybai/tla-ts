import { useEffect, useMemo, useState } from "react";
import type { ChartCard } from "@/hooks/use-statechart-state";
import { getPath, type Search, type SearchState } from "@/lib/search";
import { getStateSquare } from "@/lib/maze";
import { createMazeScene } from "./maze-scene";

const INSET_PX = 4;
const BOARD_WIDTH_PX = 120;
const BOARD_HEIGHT_PX = 114;
const DRAW_BUDGET_MS = 8;

export const useMazeCard = (search: Search | undefined): ChartCard => {
  const [drawn, setDrawn] = useState({ search, images: new Map<string, string>() });
  if (drawn.search !== search) setDrawn({ search, images: new Map() });
  const images = drawn.images;
  useEffect(() => {
    if (!search) return;
    const canvas = document.createElement("canvas");
    canvas.style.cssText = `position:fixed;left:-9999px;width:${BOARD_WIDTH_PX}px;height:${BOARD_HEIGHT_PX}px`;
    document.body.append(canvas);
    const scene = createMazeScene(canvas, false);
    const statesById = new Map(search.checkedStates.map((state) => [state.id, state]));
    const release = () => {
      canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };
    if (!scene) {
      release();
      return;
    }
    let drawnCount = 0;
    let frame = 0;
    const drawNext = () => {
      const startedAt = performance.now();
      const batch: [string, string][] = [];
      while (
        drawnCount < search.checkedStates.length &&
        performance.now() - startedAt < DRAW_BUDGET_MS
      ) {
        const state = search.checkedStates[drawnCount];
        drawnCount += 1;
        const trail = getPath(statesById, state.id).map(getStateSquare).toReversed();
        const player = getStateSquare(state);
        const cameFrom = trail.at(-2) ?? player;
        scene.draw(
          {
            player,
            cameFrom: undefined,
            yaw: Math.atan2(player.x - cameFrom.x, player.y - cameFrom.y),
            trail: state.isFailing ? [] : trail,
            echoes: [],
            reached: [],
            route: state.isFailing ? trail : undefined,
            isHeartTaken: state.isFailing,
            isStill: true,
          },
          1000,
        );
        batch.push([state.id, canvas.toDataURL()]);
      }
      setDrawn((current) =>
        current.search === search
          ? { search, images: new Map([...current.images, ...batch]) }
          : current,
      );
      if (drawnCount < search.checkedStates.length) frame = requestAnimationFrame(drawNext);
      else release();
    };
    frame = requestAnimationFrame(drawNext);
    return () => {
      cancelAnimationFrame(frame);
      release();
    };
  }, [search]);
  return useMemo(
    () => ({
      width: BOARD_WIDTH_PX + INSET_PX * 2,
      height: BOARD_HEIGHT_PX + INSET_PX * 2,
      render: (state: SearchState) => (
        <image
          href={images.get(state.id)}
          x={INSET_PX}
          y={INSET_PX}
          width={BOARD_WIDTH_PX}
          height={BOARD_HEIGHT_PX}
          className="[clip-path:inset(0_round_5px)]"
        />
      ),
    }),
    [images],
  );
};
