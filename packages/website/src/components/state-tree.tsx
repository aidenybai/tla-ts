import { MagnifyingGlassMinus, MagnifyingGlassPlus } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { SearchState } from "@/lib/search";
import { vec } from "@/lib/sandbox-figure";
import { createMazeScene, getStateSquare, MAZE_MAP, type PlainBoard } from "./maze-scene";

const PITCH = 9;
const CAMERA = { near: 11.2, lean: vec(0, 0.901, 0.434), halfAngle: 0.344 };
const MOUTH = 3.5;
const NARROW = 0.08;
const BRANCH = "oklch(52% 0.01 260)";
const FAILING_BRANCH = "oklch(66% 0.24 25)";
const MOST_ZOOM = 8;
const ZOOM_STEP = 1.5;
const WHEEL_ZOOM = 0.01;

const getTree = (parents: number[]) => {
  const getChildren = (index: number) =>
    parents.flatMap((parent, child) => (parent === index ? [child] : []));
  const getSize = (index: number): number =>
    1 + getChildren(index).reduce((size, child) => size + getSize(child), 0);
  const columns = parents.map(() => 0);
  const offsets = parents.map(() => 0);
  const place = (index: number, column: number): { over: number[]; under: number[] } => {
    columns[index] = column;
    const children = getChildren(index).sort((first, second) => getSize(second) - getSize(first));
    const over = [0];
    const under = [0];
    for (const [rank, child] of children.entries()) {
      const reach = place(child, column + 1);
      const isUnder =
        rank > 0 && under.length + Math.max(...under) <= over.length + Math.max(...over);
      const near = isUnder ? under : over;
      const far = isUnder ? over : under;
      const inner = isUnder ? reach.over : reach.under;
      const outer = isUnder ? reach.under : reach.over;
      const gap =
        rank === 0
          ? 0
          : Math.max(...inner.map((extent, step) => (near[step + 1] ?? -1) + extent + 1));
      offsets[child] = isUnder ? gap : -gap;
      for (const [step, extent] of outer.entries())
        near[step + 1] = Math.max(near[step + 1] ?? 0, gap + extent);
      if (rank === 0)
        for (const [step, extent] of inner.entries())
          far[step + 1] = Math.max(far[step + 1] ?? 0, extent);
    }
    return { over, under };
  };
  const reach = place(0, 0);
  const rows = parents.map(() => 0);
  for (const [index, parent] of parents.entries())
    if (parent !== -1) rows[index] = rows[parent] + offsets[index];
  const over = Math.max(...reach.over);
  const under = Math.max(...reach.under);
  return {
    nodes: parents.map((_parent, index) => ({
      column: columns[index],
      row: rows[index] - (under - over) / 2,
    })),
    columns: Math.max(...columns),
    rows: over + under,
  };
};

interface StateTreeProps {
  states: SearchState[];
  triedCount: number;
  stepMs: number;
  isStill: boolean;
}

export const StateTree = (props: StateTreeProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const branchesRef = useRef<SVGSVGElement>(null);
  const tried = useMemo(
    () =>
      props.states.map((state) => ({
        square: getStateSquare(state),
        parent: props.states.findIndex((other) => other.id === state.parentId),
      })),
    [props.states],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ scale: 1, x: 0, z: 0, far: 0 });
  const repaintRef = useRef(() => {});
  const zoom = (factor: number, sideways: number, downward: number) => {
    const view = viewRef.current;
    const scale = Math.min(MOST_ZOOM, Math.max(1, view.scale * factor));
    const shrink = view.far * CAMERA.halfAngle * (1 / view.scale - 1 / scale);
    view.x = scale === 1 ? 0 : view.x + sideways * shrink;
    view.z = scale === 1 ? 0 : view.z + (downward * shrink) / CAMERA.lean.y;
    view.scale = scale;
    repaintRef.current();
  };
  const triedCountRef = useRef(props.triedCount);
  useEffect(() => {
    triedCountRef.current = props.triedCount;
  });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const bounds = root.getBoundingClientRect();
      zoom(
        Math.exp(-event.deltaY * WHEEL_ZOOM),
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        ((event.clientY - bounds.top) / bounds.height) * 2 - 1,
      );
    };
    const handleMove = (event: PointerEvent) => {
      const view = viewRef.current;
      if (event.buttons !== 1 || view.scale === 1) return;
      const reach = (view.far * CAMERA.halfAngle) / view.scale;
      view.x -= (event.movementX / (root.clientWidth / 2)) * reach;
      view.z -= ((event.movementY / (root.clientHeight / 2)) * reach) / CAMERA.lean.y;
      repaintRef.current();
    };
    root.addEventListener("wheel", handleWheel, { passive: false });
    root.addEventListener("pointermove", handleMove);
    return () => {
      root.removeEventListener("wheel", handleWheel);
      root.removeEventListener("pointermove", handleMove);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const branches = branchesRef.current;
    const scene = canvas && createMazeScene(canvas, MAZE_MAP);
    if (!scene || !branches) return;
    const layout = scene.addLayout(MAZE_MAP, tried);
    const tree = getTree(tried.map((state) => state.parent));
    const root = tree.nodes[0];
    const failing = new Set<number>();
    for (
      let index = props.states.findIndex((state) => state.isFailing);
      index !== -1;
      index = tried[index].parent
    )
      failing.add(index);
    const length = tree.columns * PITCH + 4;
    const bend = length * 0.45;
    const from = [0.5, root.row * PITCH + 0.5];
    const far =
      (Math.max(tree.columns, tree.rows) * PITCH + 14) /
      (2 * CAMERA.halfAngle * Math.min(1, canvas.clientWidth / canvas.clientHeight));
    const pourPoint = (x: number, z: number, held: number, bent: number) => {
      const beyond = x - from[0] - MOUTH;
      if (beyond <= 0) return { x, z, along: 1 };
      const along = beyond - held * length;
      const past = Math.max(along, 0);
      const open = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, past / bend));
      return {
        x: from[0] + MOUTH + past,
        z: from[1] + (z - from[1]) * (1 + (NARROW + (1 - NARROW) * open - 1) * bent),
        along,
      };
    };
    viewRef.current = { scale: 1, x: 0, z: 0, far };
    let shown = props.isStill ? tried.length : 0;
    let paintedAt = performance.now();
    const paint = (now: number) => {
      const count = triedCountRef.current;
      shown = Math.min(count, shown + Math.max(0, now - paintedAt) / props.stepMs);
      paintedAt = now;
      const poured = shown / tried.length;
      const held = (1 - poured) ** 2;
      const bent = 1 - poured ** 2;
      const view = viewRef.current;
      const settled = CAMERA.near * (far / CAMERA.near) ** poured;
      const distance = settled / view.scale;
      const drawn = (settled - CAMERA.near) / (far - CAMERA.near);
      const target = vec(
        0.5 + drawn * (tree.columns * PITCH) * 0.5 + view.x,
        0,
        (1 - drawn) * (root.row * PITCH + 0.62) + drawn * 0.5 + view.z,
      );
      const playing = shown < tried.length ? Math.floor(shown) : 0;
      scene.drawPlain(
        {
          eye: vec(target.x, CAMERA.lean.y * distance, target.z + CAMERA.lean.z * distance),
          target,
          reach: distance * CAMERA.halfAngle,
          fog: [distance * 1.6, distance * 4],
          genie: { from, mouth: MOUTH, bend, length, narrow: NARROW, poured: held, bent },
        },
        tried.map((_state, index): PlainBoard => {
          const state = tried[index === 0 ? playing : index];
          const before = state.parent === -1 ? state.square : tried[state.parent].square;
          return {
            layout,
            column: tree.nodes[index].column,
            row: tree.nodes[index].row,
            pours: [1, 0],
            width: 1,
            depth: 1,
            player: state.square,
            hop: 0,
            yaw: Math.atan2(state.square.x - before.x, state.square.y - before.y),
            reached: index + 1,
            way: undefined,
            end: index >= count ? "none" : props.states[index].isFailing ? "bug" : "pass",
            isHeartTaken: props.states[index].isFailing,
            isNear: index === 0 && poured < 0.5,
          };
        }),
        0,
      );
      for (const [index, node] of tree.nodes.entries()) {
        const branch = branches.children[index];
        const parent = tree.nodes[tried[index].parent];
        if (!(branch instanceof SVGPathElement) || !parent) continue;
        const start = pourPoint(parent.column * PITCH + 4, parent.row * PITCH + 0.5, held, bent);
        const end = pourPoint(node.column * PITCH - 3, node.row * PITCH + 0.5, held, bent);
        const tail = scene.projectBoard((start.x - 0.5) / PITCH, (start.z - 0.5) / PITCH);
        const head = scene.projectBoard((end.x - 0.5) / PITCH, (end.z - 0.5) / PITCH);
        const middle = (tail.x + head.x) * 50;
        branch.setAttribute(
          "d",
          `M${tail.x * 100} ${tail.y * 100} C${middle} ${tail.y * 100} ${middle} ${head.y * 100} ${head.x * 100} ${head.y * 100}`,
        );
        branch.style.opacity = String(Math.min(1, Math.max(0, end.along / 4)));
        branch.style.stroke = failing.has(index) && shown >= tried.length ? FAILING_BRANCH : BRANCH;
      }
      if (shown < tried.length) frame = requestAnimationFrame(paint);
    };
    let frame = requestAnimationFrame(paint);
    repaintRef.current = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    };
    return () => cancelAnimationFrame(frame);
  }, [tried, props.states, props.stepMs, props.isStill]);

  return (
    <div
      ref={rootRef}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onDoubleClick={() => zoom(0, 0, 0)}
      className="group/tree relative"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`The ${props.states.length} states TLA-ts tried, each a maze of its own`}
        className="block aspect-[20/19] w-full rounded-lg"
      />
      <svg
        ref={branchesRef}
        aria-hidden
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 size-full fill-none"
      >
        {props.states.map((state) => (
          <path key={state.id} strokeWidth={1.25} vectorEffect="non-scaling-stroke" opacity={0} />
        ))}
      </svg>
      <div className="absolute right-1 bottom-1 flex gap-1 opacity-0 transition-opacity duration-150 ease-out group-hover/tree:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        <Button
          size="icon"
          aria-label="Zoom out"
          onClick={() => zoom(1 / ZOOM_STEP, 0, 0)}
          className="size-6 rounded-md"
        >
          <MagnifyingGlassMinus />
        </Button>
        <Button
          size="icon"
          aria-label="Zoom in"
          onClick={() => zoom(ZOOM_STEP, 0, 0)}
          className="size-6 rounded-md"
        >
          <MagnifyingGlassPlus />
        </Button>
      </div>
    </div>
  );
};
