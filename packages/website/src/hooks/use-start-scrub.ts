import { useMemo, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { MazeMap, Square } from "@/components/maze-scene";
import type { Source } from "@/lib/site-data";

const START_NAMES = ["x", "y"] as const;
export const MOST_START = 6;
const SCRUB_PX = 14;
const SCRUB_KEYS = new Map([
  ["ArrowUp", 1],
  ["ArrowRight", 1],
  ["ArrowDown", -1],
  ["ArrowLeft", -1],
]);

interface Scrub {
  name: (typeof START_NAMES)[number];
  fromX: number;
  fromValue: number;
}

const getStartLine = (code: string, name: string) =>
  code.split("\n").findIndex((line) => line.startsWith(`let ${name} = `));

export const placeStartCode = (code: string, start: Square) =>
  START_NAMES.reduce(
    (placed, name) =>
      placed.replace(new RegExp(`^let ${name} = .*$`, "m"), () => `let ${name} = ${start[name]};`),
    code,
  );

export const placeStart = (source: Source, start: Square): Source => {
  const lines = [...source.lines];
  for (const name of START_NAMES) {
    const index = getStartLine(source.code, name);
    if (index === -1) continue;
    lines[index] = lines[index].map((token) => ({
      ...token,
      content: token.content.replace(/\d+/, () => String(start[name])),
    }));
  }
  return { code: placeStartCode(source.code, start), lines };
};

const ROW = /[.#o]{7}/g;

export const placeMap = (source: Source, map: MazeMap): Source => {
  const getPlacer = () => {
    let placedCount = 0;
    return (row: string) => map[placedCount++] ?? row;
  };
  const placeCode = getPlacer();
  const placeToken = getPlacer();
  return {
    code: source.code.replace(ROW, (row) => placeCode(row)),
    lines: source.lines.map((line) =>
      line.map((token) => ({
        ...token,
        content: token.content.replace(ROW, (row) => placeToken(row)),
      })),
    ),
  };
};

export const useStartScrub = (
  code: string,
  start: Square,
  onStartChange: (start: Square) => void,
) => {
  const scrubRef = useRef<Scrub>(undefined);
  const lines = useMemo(() => START_NAMES.map((name) => getStartLine(code, name) + 1), [code]);
  const getName = (target: EventTarget) => {
    const token = target instanceof Element ? target.closest("[data-scrub]") : null;
    const line = Number(token?.closest<HTMLElement>("[data-line]")?.dataset.line);
    return START_NAMES.find((_name, index) => lines[index] === line);
  };
  const scrubTo = (name: Scrub["name"], value: number) => {
    const next = Math.min(MOST_START, Math.max(0, value));
    if (next !== start[name]) onStartChange({ ...start, [name]: next });
  };
  return {
    lines,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        const name = getName(event.target);
        if (!name) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        scrubRef.current = { name, fromX: event.clientX, fromValue: start[name] };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const scrub = scrubRef.current;
        if (scrub)
          scrubTo(
            scrub.name,
            scrub.fromValue + Math.round((event.clientX - scrub.fromX) / SCRUB_PX),
          );
      },
      onPointerUp: () => {
        scrubRef.current = undefined;
      },
      onPointerCancel: () => {
        scrubRef.current = undefined;
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const name = getName(event.target);
        const step = SCRUB_KEYS.get(event.key);
        if (!name || step === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        scrubTo(name, start[name] + step);
      },
    },
  };
};
