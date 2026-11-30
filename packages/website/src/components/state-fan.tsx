import { useEffect, useMemo, useRef } from "react";
import type { SearchState } from "@/lib/search";
import { vec } from "@/lib/sandbox-figure";
import { createMazeScene, getStateSquare, MAZE_MAP, type PlainBoard } from "./maze-scene";

// The most rows of boards the fan opens to, on each side of the first board's row.
const SPREAD = 3;
const PITCH = 9;
// The camera looks down over the fan from in front of it. It starts where the first board fills
// the canvas, as the board the reader played on did, and draws back as the fan pours out.
const CAMERA = { near: 11.2, lean: vec(0, 0.901, 0.434), halfAngle: 0.344 };
// How much of the way to where the search has got the fan moves each frame.
const EASE = 0.08;

// The places the states after the first stand in: a column at a time out of the first board's
// side, each column a row wider on each side than the one before, up to the spread.
const getPlaces = (count: number) => {
  const places: { column: number; row: number }[] = [];
  for (let column = 1; places.length < count; column++) {
    const reach = Math.min(column, SPREAD);
    for (let row = -reach; row <= reach && places.length < count; row++)
      places.push({ column, row });
  }
  return places;
};

interface StateFanProps {
  // The states in the order the search tried them.
  states: SearchState[];
  // How many of them the search has tried so far.
  triedCount: number;
  isStill: boolean;
}

// Every state of a search as a board of its own, pouring out of the first board's side as a
// genie pours, each tested as the search reaches it: passed, or the one that breaks the check.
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
    const columns = places.at(-1)?.column ?? 1;
    const length = columns * PITCH + 4;
    // The camera ends far enough back to hold the whole fan, with room for the rows nearest it,
    // which show widest.
    const far = (length + 20) / (2 * CAMERA.halfAngle * (canvas.clientWidth / canvas.clientHeight));
    // How far the fan has poured out, from none of it to all of it.
    let poured = props.isStill ? 1 : 0;
    let frame = requestAnimationFrame(function paint(now) {
      const count = triedCountRef.current;
      poured += (count / tried.length - poured) * (props.isStill ? 1 : EASE);
      const distance = CAMERA.near * (far / CAMERA.near) ** poured;
      const reach = distance * CAMERA.halfAngle;
      const target = vec(0.5 + poured * (length / 2 - 0.5), 0, 0.62 + poured * 3);
      scene.drawPlain(
        {
          eye: vec(target.x, CAMERA.lean.y * distance, target.z + CAMERA.lean.z * distance),
          target,
          reach,
          fog: [distance * 1.6, distance * 4],
          genie: {
            from: [0.5, 0.5],
            mouth: 3.5,
            bend: length / 2,
            length,
            narrow: 0.1,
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
            pours: [1, 0],
            width: 1,
            depth: 1,
            player: state.square,
            hop: 0,
            yaw: Math.atan2(state.square.x - from.x, state.square.y - from.y),
            reached: index + 1,
            way: undefined,
            end: index >= count ? "none" : props.states[index].isFailing ? "bug" : "pass",
            isHeartTaken: props.states[index].isFailing,
            isNear: index === 0,
          };
        }),
        props.isStill ? 0 : now,
      );
      frame = requestAnimationFrame(paint);
    });
    return () => cancelAnimationFrame(frame);
  }, [places, tried, props.states, props.isStill]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`The ${props.states.length} states TLA-ts tried, each a maze of its own`}
      className="block aspect-[20/19] w-full rounded-lg"
    />
  );
};
