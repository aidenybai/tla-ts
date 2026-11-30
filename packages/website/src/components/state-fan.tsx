import { useEffect, useMemo, useRef } from "react";
import type { SearchState } from "@/lib/search";
import { vec } from "@/lib/sandbox-figure";
import { createMazeScene, getStateSquare, MAZE_MAP, type PlainBoard } from "./maze-scene";

const PITCH = 9;
// The camera looks down over the boards from in front of them. It starts where the first board
// fills the canvas, as the board the reader played on did, and draws back as the rest pour out.
const CAMERA = { near: 11.2, lean: vec(0, 0.901, 0.434), halfAngle: 0.344 };

// The places the states after the first stand in: round the first board, the nearest first.
const getPlaces = (count: number) =>
  Array.from({ length: 121 }, (_place, index) => ({
    column: (index % 11) - 5,
    row: Math.floor(index / 11) - 5,
  }))
    .filter((place) => place.column !== 0 || place.row !== 0)
    .sort(
      (first, second) =>
        Math.hypot(first.column, first.row) - Math.hypot(second.column, second.row) ||
        Math.atan2(first.row, first.column) - Math.atan2(second.row, second.column),
    )
    .slice(0, count);

interface StateFanProps {
  // The states in the order the search tried them.
  states: SearchState[];
  // How many of them the search has tried so far.
  triedCount: number;
  // How long the search spends on each state.
  stepMs: number;
  isStill: boolean;
}

// Every state of a search as a board of its own, pouring out of each side of the first board as
// a genie pours, each tested as the search reaches it: passed, or the one that breaks the check.
export const StateFan = (props: StateFanProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const places = useMemo(() => getPlaces(props.states.length - 1), [props.states]);
  const tried = useMemo(
    () =>
      props.states.map((state) => ({
        square: getStateSquare(state),
        parent: props.states.findIndex((other) => other.id === state.parentId),
      })),
    [props.states],
  );
  const triedCountRef = useRef(props.triedCount);
  useEffect(() => {
    triedCountRef.current = props.triedCount;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const scene = canvas && createMazeScene(canvas, MAZE_MAP);
    if (!scene) return;
    const layout = scene.addLayout(MAZE_MAP, tried);
    const rings = Math.max(
      1,
      ...places.map((place) => Math.max(Math.abs(place.column), Math.abs(place.row))),
    );
    const length = rings * PITCH + 4;
    // The camera ends far enough back to hold every board, with room for the rows nearest it,
    // which show widest.
    const far =
      (2 * length + 4) /
      (2 * CAMERA.halfAngle * Math.min(1, canvas.clientWidth / canvas.clientHeight));
    let shown = props.isStill ? tried.length : 0;
    let paintedAt = performance.now();
    let frame = requestAnimationFrame(function paint(now) {
      const count = triedCountRef.current;
      shown = Math.min(count, shown + (now - paintedAt) / props.stepMs);
      paintedAt = now;
      const poured = shown / tried.length;
      const distance = CAMERA.near * (far / CAMERA.near) ** poured;
      const target = vec(0.5, 0, 0.62);
      scene.drawPlain(
        {
          eye: vec(target.x, CAMERA.lean.y * distance, target.z + CAMERA.lean.z * distance),
          target,
          reach: distance * CAMERA.halfAngle,
          fog: [distance * 1.6, distance * 4],
          genie: {
            from: [0.5, 0.5],
            mouth: 3.5,
            bend: length * 0.7,
            length,
            narrow: 0.12,
            poured: (1 - poured) ** 2,
            bent: 1 - poured ** 2,
          },
        },
        tried.map((state, index): PlainBoard => {
          const from = state.parent === -1 ? state.square : tried[state.parent].square;
          const place = index === 0 ? { column: 0, row: 0 } : places[index - 1];
          return {
            layout,
            column: place.column,
            row: place.row,
            pours:
              Math.abs(place.column) >= Math.abs(place.row)
                ? [Math.sign(place.column) || 1, 0]
                : [0, Math.sign(place.row)],
            width: 1,
            depth: 1,
            player: state.square,
            hop: 0,
            yaw: Math.atan2(state.square.x - from.x, state.square.y - from.y),
            reached: index + 1,
            way: undefined,
            end: index >= count ? "none" : props.states[index].isFailing ? "bug" : "pass",
            isHeartTaken: props.states[index].isFailing,
            isNear: index === 0 && poured < 0.3,
          };
        }),
        0,
      );
      if (shown < tried.length) frame = requestAnimationFrame(paint);
    });
    return () => cancelAnimationFrame(frame);
  }, [places, tried, props.states, props.stepMs, props.isStill]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`The ${props.states.length} states TLA-ts tried, each a maze of its own`}
      className="block aspect-[20/19] w-full rounded-lg"
    />
  );
};
