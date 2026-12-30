import { type MouseEvent, useState } from "react";
import { LOGO_ROWS } from "@/lib/logo";

const GLYPHS = [
  [
    "XXXXXXX",
    "...X...",
    "...X...",
    "...X...",
    "...X...",
    "...X...",
    "...X...",
    "...X...",
    "...X...",
  ],
  ["X....", "X....", "X....", "X....", "X....", "X....", "X....", "X....", "XXXXX"],
  [
    "...X...",
    "..X.X..",
    "..X.X..",
    ".X...X.",
    ".X...X.",
    ".XXXXX.",
    "X.....X",
    "X.....X",
    "X.....X",
  ],
  LOGO_ROWS,
  [".....", ".....", ".....", ".XXXX", "X....", ".XXX.", "....X", "....X", "XXXX."],
];
const GLYPH_GAP = 2;
const HEIGHT = LOGO_ROWS.length;
const STEP_MS = 24;

interface Pixel {
  x: number;
  y: number;
}

const ROWS = Array.from({ length: HEIGHT }, (_row, y) =>
  GLYPHS.map((glyph) => glyph[y]).join(".".repeat(GLYPH_GAP)),
);
const WIDTH = ROWS[0].length;
const PIXELS = ROWS.flatMap((row, y) =>
  [...row].flatMap((cell, x): Pixel[] => (cell === "X" ? [{ x, y }] : [])),
);

/** The name in pixels, each one a state. The logo is the t, and its left arm is the hyphen. A search visits them outward from the pixel you click. */
export const Wordmark = () => {
  const [search, setSearch] = useState({ x: 0, y: 0, count: 0 });
  const restart = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setSearch({
      x: Math.floor(((event.clientX - box.left) / box.width) * WIDTH),
      y: Math.floor(((event.clientY - box.top) / box.height) * HEIGHT),
      count: search.count + 1,
    });
  };
  return (
    <h1 className="w-full max-w-[416px]">
      <span className="sr-only">TLA-ts</span>
      <svg
        aria-hidden
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        shapeRendering="crispEdges"
        onClick={restart}
        className="block w-full cursor-pointer touch-manipulation fill-foreground select-none"
      >
        <g key={search.count}>
          {PIXELS.map((pixel) => (
            <rect
              key={`${pixel.x} ${pixel.y}`}
              x={pixel.x}
              y={pixel.y}
              width={1}
              height={1}
              style={{
                animationDelay: `${(Math.abs(pixel.x - search.x) + Math.abs(pixel.y - search.y)) * STEP_MS}ms`,
              }}
              className="transition-[fill] duration-1000 ease-out hover:fill-syntax-number hover:duration-0 motion-safe:animate-visit"
            />
          ))}
        </g>
      </svg>
    </h1>
  );
};
