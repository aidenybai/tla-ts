import {
  type PointerEvent,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "cn";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useInView } from "@/hooks/use-in-view";
import { useMediaQuery } from "@/hooks/use-media-query";
import { brokenStates, getPathNames, type SearchMode, stateCount, tests } from "@/lib/state-space";
import { createStateSpaceView, type StateSpaceView } from "@/lib/state-space-view";

const DRAG_PX = 4;

interface Drag {
  left: number;
  top: number;
  turn: ReturnType<StateSpaceView["startDrag"]>;
  didMove: boolean;
}

export const StateSpace = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<StateSpaceView>(undefined);
  const drag = useRef<Drag | null>(null);
  const [mode, setMode] = useState<SearchMode>("check");
  const [hovered, setHovered] = useState<number>();
  const [counts, setCounts] = useState({ reached: 0, broken: 0 });
  const isInView = useInView(canvasRef, { amount: 0.4 });
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const state = useMemo(
    () => ({ mode, hovered, isInView, isReduced }),
    [mode, hovered, isInView, isReduced],
  );
  const createView = useEffectEvent((canvas: HTMLCanvasElement) =>
    createStateSpaceView(canvas, state, setCounts),
  );

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const created = createView(canvas);
    if (!created) return;
    view.current = created;
    const size = new ResizeObserver(created.draw);
    size.observe(canvas);
    const theme = new MutationObserver(created.draw);
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      size.disconnect();
      theme.disconnect();
      created.dispose();
    };
  }, []);
  useLayoutEffect(() => view.current?.update(state), [state]);

  const pick = (event: PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return view.current?.pick(
      event.clientX - bounds.left,
      event.clientY - bounds.top,
      event.pointerType === "touch" ? 22 : 12,
    );
  };

  const isBroken = hovered !== undefined && brokenStates.has(hovered);
  const path = hovered === undefined ? [] : getPathNames(hovered);
  return (
    <figure className="flex flex-col gap-3 font-sans text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-4">
        <ToggleGroup.Root
          label="Search"
          variant="pill"
          value={mode}
          onValueChange={(value) => {
            if (value === mode) view.current?.replay();
            setMode(value === "tests" ? "tests" : "check");
          }}
        >
          <ToggleGroup.Item value="tests">{tests.length} tests</ToggleGroup.Item>
          <ToggleGroup.Item value="check">TLA-ts</ToggleGroup.Item>
        </ToggleGroup.Root>
        <p className="tabular-nums">
          {counts.reached} of {stateCount} states
          <span className={cn("ml-3", counts.broken > 0 && "text-destructive")}>
            {counts.broken} broken
          </span>
        </p>
      </div>
      <canvas
        ref={canvasRef}
        role="img"
        tabIndex={0}
        aria-label={`3D graph of the ${stateCount} states that createResource can reach. ${brokenStates.size} of them are broken. Use the arrow keys to turn it.`}
        className={cn(
          "block h-[300px] w-full touch-pan-y rounded-md outline-none select-none focus-visible:outline-2 focus-visible:outline-faint sm:h-[380px]",
          hovered === undefined ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        )}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || !view.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            left: event.clientX,
            top: event.clientY,
            turn: view.current.startDrag(event.timeStamp),
            didMove: false,
          };
        }}
        onPointerMove={(event) => {
          if (!event.isPrimary) return;
          const start = drag.current;
          if (!start) {
            if (event.pointerType === "mouse") setHovered(pick(event));
            return;
          }
          const across = event.clientX - start.left;
          const down = event.clientY - start.top;
          if (!start.didMove && Math.hypot(across, down) < DRAG_PX) return;
          start.didMove = true;
          setHovered(undefined);
          view.current?.drag(start.turn, across, down, event.timeStamp);
        }}
        onPointerUp={(event) => {
          if (event.isPrimary && drag.current && !drag.current.didMove) setHovered(pick(event));
        }}
        onLostPointerCapture={(event) => {
          drag.current = null;
          view.current?.endDrag(event.timeStamp);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setHovered(undefined);
        }}
        onKeyDown={(event) => {
          const across = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
          const down = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
          if (!across && !down) return;
          event.preventDefault();
          view.current?.turnBy(across / 8, -down / 8);
        }}
      />
      <figcaption className="min-h-[3lh] text-pretty sm:min-h-[2lh]">
        {hovered === undefined ? (
          <>
            Every state that SolidJS’s real <code className="font-mono">createResource</code>{" "}
            reaches with up to two refetches or source changes. Drag to turn it, or point at a state
            to see the steps that lead there.
          </>
        ) : (
          <>
            <span className="text-foreground">{["Start", ...path].join(" → ")}</span>
            {isBroken && <span className="text-destructive"> → the memo is out of date</span>}
          </>
        )}
      </figcaption>
    </figure>
  );
};
