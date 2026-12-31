import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { useInView } from "@/hooks/use-in-view";
import {
  BOARD_ASPECT,
  createMazeScene,
  MAZE_OUTLINE,
  type MazeView,
  type Square,
} from "./maze-scene";

interface MazeBoardProps {
  view: MazeView;
  label: string;
  /** Holds the last frame, while something covers the board. */
  isCovered?: boolean;
  onPick?: (square: Square) => void;
  className?: string;
  children?: ReactNode;
}

export const MazeBoard = (props: MazeBoardProps) => {
  const boardRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(boardRef, { amount: 0.5 });
  const isPainting = isInView && !props.isCovered;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawn, setIsDrawn] = useState(false);
  const sceneRef = useRef<ReturnType<typeof createMazeScene>>(undefined);
  const viewRef = useRef(props.view);
  const aimedRef = useRef<Square>(undefined);
  useEffect(() => {
    viewRef.current = props.view;
  });
  useEffect(() => {
    if (!isPainting || !canvasRef.current) return;
    sceneRef.current ??= createMazeScene(canvasRef.current);
    const scene = sceneRef.current;
    if (!scene) return;
    let frame = requestAnimationFrame(function paint(now) {
      scene.draw({ ...viewRef.current, aimed: aimedRef.current }, now);
      setIsDrawn(true);
      frame = requestAnimationFrame(paint);
    });
    return () => cancelAnimationFrame(frame);
  }, [isPainting]);
  const onPick = props.onPick;
  const getSquare = (event: MouseEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return sceneRef.current?.pick(
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    );
  };
  return (
    <div
      ref={boardRef}
      className={cn("relative w-full touch-manipulation select-none", props.className)}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={props.label}
        onClick={
          onPick &&
          ((event) => {
            const square = getSquare(event);
            if (square) onPick(square);
          })
        }
        onPointerMove={(event) => {
          aimedRef.current = onPick && event.pointerType === "mouse" ? getSquare(event) : undefined;
        }}
        onPointerLeave={() => {
          aimedRef.current = undefined;
        }}
        style={{ aspectRatio: BOARD_ASPECT }}
        className={cn("visible relative block w-full", onPick && "cursor-pointer")}
      />
      {!isDrawn && (
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 size-full"
        >
          <polygon points={MAZE_OUTLINE.board} className="fill-muted" />
          {MAZE_OUTLINE.walls.map((points) => (
            <polygon key={points} points={points} className="fill-input" />
          ))}
        </svg>
      )}
      {props.children}
    </div>
  );
};
