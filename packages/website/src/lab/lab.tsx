import { type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { Example } from "@/components/example";
import { MAZE_MAP, type MazeMap, type Square, toggleWall } from "@/components/maze-scene";
import { useInView } from "@/hooks/use-in-view";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Blueprint } from "./blueprint";
import { getRun, START } from "./run";
import { createLabScene, getTimes, type LabView, type Mode, WALK_MS } from "./scene";

const VERSIONS = [
  { id: "swarm", name: "1 Swarm" },
  { id: "chase", name: "2 Chase" },
  { id: "blueprint", name: "3 Blueprint" },
  { id: "now", name: "Live today" },
] as const;
type Version = (typeof VERSIONS)[number]["id"];

const CODE = [
  "export const move = (direction) => {",
  "  const [moveX, moveY] = MOVES[direction];",
  "  const square = MAP[y + moveY]?.[x + moveX];",
  '  if (!square || square === "#") return;',
  "  x += moveX;",
  "  y += moveY;",
  "};",
];

interface MapCodeProps {
  map: MazeMap;
  aimed: Square | undefined;
  onPick: (square: Square) => void;
}

const MapCode = (props: MapCodeProps) => (
  <div>
    <div>const MAP = [</div>
    {props.map.map((row, y) => (
      <div key={y}>
        {'  "'}
        {[...row].map((kind, x) => (
          <span
            key={x}
            onClick={() => props.onPick({ x, y })}
            className={cn(
              "cursor-pointer px-px transition-colors",
              kind === "#" ? "text-white" : kind === "o" ? "text-red-500" : "text-white/35",
              props.aimed?.x === x && props.aimed.y === y && "bg-white/25",
            )}
          >
            {kind}
          </span>
        ))}
        {'",'}
      </div>
    ))}
    <div>];</div>
  </div>
);

interface StageProps {
  mode: Mode;
  map: MazeMap;
  onPaint: (square: Square, isWall: boolean) => void;
}

const Stage = (props: StageProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isInView = useInView(canvasRef, { amount: 0.35 });
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const run = useMemo(() => getRun(props.map), [props.map]);
  const times = getTimes(run, props.mode);
  const [startedAt, setStartedAt] = useState(Infinity);
  const [time, setTime] = useState(0);
  const [aimed, setAimed] = useState<Square>();
  const paintingRef = useRef<boolean>(undefined);
  const sceneRef = useRef<ReturnType<typeof createLabScene>>(undefined);
  const viewRef = useRef<LabView>(undefined);
  useEffect(() => {
    viewRef.current = {
      map: props.map,
      aimed,
      run,
      mode: props.mode,
      startedAt,
      isStill: isReduced,
    };
  });
  useEffect(() => {
    if (isInView) setStartedAt(performance.now() + 500);
  }, [run, props.mode, isInView]);
  useEffect(() => {
    if (!isInView || !canvasRef.current) return;
    sceneRef.current ??= createLabScene(canvasRef.current);
    let shownAt = 0;
    let frame = requestAnimationFrame(function paint(now) {
      if (viewRef.current) sceneRef.current?.draw(viewRef.current, now);
      if (now - shownAt > 50) {
        shownAt = now;
        setTime(now - (viewRef.current?.startedAt ?? now));
      }
      frame = requestAnimationFrame(paint);
    });
    return () => cancelAnimationFrame(frame);
  }, [isInView]);
  const getSquare = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const square = sceneRef.current?.pick(
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    );
    return square && props.map[square.y]?.[square.x] !== undefined ? square : undefined;
  };
  const count = run.spots.filter((spot) => isReduced || spot.depth * times.tick <= time).length;
  const isDone = isReduced || time >= times.found;
  const isDiving =
    props.mode === "chase" &&
    times.isFailing &&
    time > times.found &&
    time < times.home + 500 &&
    !isReduced;
  const step = Math.min(
    run.path.length - 1,
    Math.max(0, Math.floor((time - times.walkFrom) / WALK_MS)),
  );
  return (
    <div className="dark relative overflow-hidden rounded-2xl bg-[#070809] text-white">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="A maze with a robot in one corner and a heart in the middle, behind walls."
        className={cn(
          "block aspect-[4/5] w-full touch-pan-y sm:aspect-[16/10]",
          aimed && "cursor-pointer",
        )}
        onPointerDown={(event) => {
          const square = getSquare(event);
          if (!square || isDiving) return;
          paintingRef.current = props.map[square.y][square.x] !== "#";
          props.onPaint(square, paintingRef.current);
        }}
        onPointerMove={(event) => {
          const square = getSquare(event);
          if (square?.x !== aimed?.x || square?.y !== aimed?.y) setAimed(square);
          if (square && paintingRef.current !== undefined && event.buttons > 0)
            props.onPaint(square, paintingRef.current);
        }}
        onPointerUp={() => {
          paintingRef.current = undefined;
        }}
        onPointerLeave={() => {
          paintingRef.current = undefined;
          setAimed(undefined);
        }}
      />
      <div
        className={cn(
          "pointer-events-none absolute inset-x-5 top-5 bottom-5 flex flex-col justify-between transition-opacity duration-500 sm:inset-x-8 sm:top-8 sm:bottom-8",
        )}
      >
        <pre
          className={cn(
            "w-max font-mono text-[11px]/5 text-white/60 transition-opacity duration-500 *:pointer-events-auto max-sm:hidden sm:text-[13px]/6",
            isDiving && "opacity-0",
          )}
        >
          <MapCode
            map={props.map}
            aimed={aimed}
            onPick={(square) => props.onPaint(square, props.map[square.y][square.x] !== "#")}
          />
          <div className="mt-6 text-white/30">{CODE.join("\n")}</div>
        </pre>
        <div className="flex items-end justify-between gap-6">
          <div className="max-sm:w-full">
            <div
              className={cn(
                "font-mono text-5xl tracking-tight tabular-nums sm:text-7xl",
                isDone && times.isFailing && "text-red-500",
              )}
            >
              {isDiving ? step : count}
            </div>
            <div className="mt-1 text-sm text-white/60 sm:text-base">
              {isDiving
                ? `of ${run.path.length - 1} moves to the heart`
                : !isDone
                  ? "states checked"
                  : times.isFailing
                    ? `states in, the robot reaches the heart. ${run.path.length - 1} moves.`
                    : "states. None of them reach the heart."}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStartedAt(performance.now())}
            className="pointer-events-auto shrink-0 cursor-pointer rounded-full bg-white/10 px-4 py-2 text-sm hover:bg-white/20"
          >
            Replay
          </button>
        </div>
      </div>
    </div>
  );
};

interface DrawingProps {
  map: MazeMap;
  onPaint: (square: Square, isWall: boolean) => void;
}

const Drawing = (props: DrawingProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(rootRef, { amount: 0.4 });
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const run = useMemo(() => getRun(props.map), [props.map]);
  const [move, setMove] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [played, setPlayed] = useState(run);
  if (played !== run) {
    setPlayed(run);
    setMove(0);
    setIsPlaying(true);
  }
  useEffect(() => {
    if (!isInView || !isPlaying || move >= run.depth) return;
    if (isReduced) return setMove(run.depth);
    const next = setTimeout(() => setMove(move + 1), 240);
    return () => clearTimeout(next);
  }, [isInView, isPlaying, move, run, isReduced]);
  const count = run.spots.filter((spot) => spot.depth <= move).length;
  const isDone = move >= run.depth;
  return (
    <div ref={rootRef} className="[overflow-anchor:none]">
      <Blueprint
        map={props.map}
        run={run}
        move={move}
        onPick={(square) => props.onPaint(square, props.map[square.y][square.x] !== "#")}
      />
      <div className="mx-auto flex max-w-xl items-center gap-4 font-mono text-sm text-syntax-number">
        <span className="w-20 shrink-0 tabular-nums">move {move}</span>
        <input
          type="range"
          aria-label="Move"
          min={0}
          max={run.depth}
          value={move}
          onChange={(event) => {
            setIsPlaying(false);
            setMove(Number(event.target.value));
          }}
          className="w-full accent-syntax-number"
        />
        <span className="w-24 shrink-0 text-right tabular-nums">{count} states</span>
      </div>
      <p className={cn("mt-4 text-center", isDone && run.path.length > 0 && "text-destructive")}>
        {!isDone
          ? "Every place the robot can be, lifted by how many moves it takes."
          : run.path.length > 0
            ? `The robot reaches the heart in ${run.depth} moves.`
            : "Every state checked. The heart is safe."}
      </p>
    </div>
  );
};

export const Lab = () => {
  const [version, setVersion] = useState<Version>("swarm");
  useEffect(() => {
    const asked = new URLSearchParams(location.search).get("v");
    setVersion(VERSIONS.find((item) => item.id === asked)?.id ?? "swarm");
  }, []);
  const [map, setMap] = useState<MazeMap>(MAZE_MAP);
  const paint = (square: Square, isWall: boolean) => {
    if ((map[square.y][square.x] === "#") !== isWall) setMap(toggleWall(map, square, START));
  };
  return (
    <div className="flex flex-col gap-4">
      <style>{"@keyframes lab-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}"}</style>
      <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 gap-1 rounded-full bg-foreground p-1 text-sm whitespace-nowrap text-background shadow-xl">
        {VERSIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={version === item.id}
            onClick={() => {
              setVersion(item.id);
              history.replaceState(null, "", `?v=${item.id}`);
            }}
            className={cn(
              "cursor-pointer rounded-full px-3 py-1.5",
              version === item.id && "bg-background text-foreground",
            )}
          >
            {item.name}
          </button>
        ))}
      </div>
      {version === "now" ? (
        <Example.Root>
          <Example.Source>
            <Example.Preview />
          </Example.Source>
          <Example.Hint />
          <Example.Tour />
        </Example.Root>
      ) : (
        <div className="relative left-1/2 w-[min(calc(100vw-2rem),62rem)] -translate-x-1/2">
          {version === "blueprint" ? (
            <Drawing map={map} onPaint={paint} />
          ) : (
            <Stage key={version} mode={version} map={map} onPaint={paint} />
          )}
          <p className="mt-3 text-center text-sm text-faint">
            Click a square to add or remove a wall.
          </p>
        </div>
      )}
    </div>
  );
};
