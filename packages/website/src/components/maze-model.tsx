import { useState } from "react";
import { maze } from "virtual:site-data";
import {
  DIRECTIONS,
  getNextSquare,
  getTestMoves,
  MAZE_SQUARES,
  MAZE_START,
  MAZE_WALLS,
  type Square,
} from "@/lib/maze";
import { ToggleGroup } from "./ui/toggle-group";

const getPoint = (square: Square) =>
  `${(square.x - square.y) * 32},${(square.x + square.y - 6) * 18}`;

const positions = MAZE_SQUARES.filter((square) => square.kind !== "#");
const edges = positions
  .flatMap((square) =>
    DIRECTIONS.map((direction) => {
      const next = getNextSquare(square, direction);
      return next.x > square.x || next.y > square.y ? `M${getPoint(square)}L${getPoint(next)}` : "";
    }),
  )
  .join("");

const getTestPath = () => {
  const path = [MAZE_START];
  for (const move of getTestMoves(MAZE_START)) {
    path.push(getNextSquare(path[path.length - 1], move));
  }
  return path;
};

const testPath = getTestPath();

export const MazeModel = () => {
  const [mode, setMode] = useState("check");
  const isTest = mode === "test";
  const trace = isTest ? testPath : maze.trace;
  const visited = isTest ? testPath : maze.visited;
  const points = trace.map(getPoint).join(" ");
  return (
    <div className="relative">
      <svg
        role="img"
        aria-label={`The maze, its state graph and the path ${isTest ? "the unit test takes" : "to the heart"}. ${visited.length} positions visited, ${trace.length - 1} moves.`}
        viewBox="0 0 880 832"
        className="w-full font-pixel text-[24px] max-sm:stroke-[1.5] sm:text-base xl:text-[13px]"
        fill="var(--card)"
        stroke="currentColor"
        strokeLinejoin="round"
      >
        <use href="/maze.svg#guides" />
        <g transform="translate(440 655)">
          <use href="/maze.svg#base" />
          <use href="/maze.svg#grid" />
          {MAZE_WALLS.map((wall) => (
            <use
              key={wall.key}
              href="/maze.svg#blocked"
              transform={`translate(${getPoint(wall)})`}
            />
          ))}
          <polyline points={points} fill="none" strokeWidth="4" />
          {trace.map((square, index) => (
            <g key={getPoint(square)} transform={`translate(${getPoint(square)})`}>
              <circle
                r="12"
                strokeWidth="1.5"
                fill={index === trace.length - 1 ? "currentColor" : "var(--card)"}
              />
              <text
                textAnchor="middle"
                y="4"
                stroke="none"
                className="text-sm xl:text-xs"
                fill={index === trace.length - 1 ? "var(--card)" : "currentColor"}
              >
                {index}
              </text>
            </g>
          ))}
        </g>
        <g transform="translate(440 425)">
          <use href="/maze.svg#plate" />
          <path d={edges} fill="none" />
          <polyline points={points} fill="none" strokeWidth="4" />
          {positions.map((square) => (
            <circle
              key={square.key}
              transform={`translate(${getPoint(square)})`}
              r="7"
              className="motion-safe:transition-[fill] motion-safe:duration-300"
              fill={
                visited.some((state) => state.x === square.x && state.y === square.y)
                  ? "currentColor"
                  : "var(--card)"
              }
            />
          ))}
        </g>
        <g transform="translate(440 154)">
          <use href="/maze.svg#base" />
          <use href="/maze.svg#grid" />
          <polyline points={points} strokeWidth="3" strokeDasharray="6 5" fill="none" />
          {MAZE_WALLS.map((wall) => (
            <use key={wall.key} href="/maze.svg#wall" transform={`translate(${getPoint(wall)})`} />
          ))}
          <use href="/maze.svg#robot" transform={`translate(${getPoint(MAZE_START)})`} />
          <use href="/maze.svg#heart" />
        </g>
        <g fill="none">
          <path d="M178 115H222M216 112 222 115 216 118M702 55H584L465 64M471 60 465 64 472 67" />
          <path d="M702 195H626L489 160M496 158 489 160 494 165" />
          <path d="M178 425H236M230 422 236 425 230 428M702 393H652L584 398M590 394 584 398 591 401" />
          <path d="M178 655H229M223 652 229 655 223 658" />
          <path
            d={
              isTest
                ? "M702 601H362M368 598 362 601 368 604"
                : "M702 655H458M464 652 458 655 464 658"
            }
          />
        </g>
        <g stroke="none" fill="currentColor">
          <text x="166" y="119" textAnchor="end">
            PLAYER
          </text>
          <text x="714" y="59">
            HEART
          </text>
          <text x="714" y="199">
            WALL
          </text>
          <text x="166" y="429" textAnchor="end">
            VISITED
          </text>
          <text x="714" y="397">
            MOVE
          </text>
          <text x="166" y="659" textAnchor="end">
            START
          </text>
          <text x="714" y={isTest ? 605 : 659}>
            {isTest ? "SAFE" : "VIOLATION"}
          </text>
        </g>
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 px-2 pb-3 font-pixel text-[11px] uppercase sm:absolute sm:right-0 sm:bottom-0 sm:flex-col sm:items-end">
        <span role="status">
          {visited.length} states / {trace.length - 1} moves
        </span>
        <ToggleGroup.Root label="Compare paths" variant="tabs" value={mode} onValueChange={setMode}>
          <ToggleGroup.Item value="test">Unit test</ToggleGroup.Item>
          <ToggleGroup.Item value="check">Model check</ToggleGroup.Item>
        </ToggleGroup.Root>
      </div>
    </div>
  );
};
