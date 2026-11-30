import { useEffect, useMemo, useRef } from "react";
import type { SearchState } from "@/lib/search";
import { vec } from "@/lib/sandbox-figure";
import { createMazeScene, getStateSquare, MAZE_MAP, type PlainBoard } from "./maze-scene";

const PITCH = 9;
const CAMERA = { near: 11.2, lean: vec(0, 0.901, 0.434), halfAngle: 0.344 };
const MOUTH = 3.5;
const NARROW = 0.08;
const BRANCH = "oklch(52% 0.01 260)";
const FAILING_BRANCH = "oklch(66% 0.24 25)";

// Each state stands a column past the state whose move reached it. The branch that leads to the
// most states runs on in its row, and the others stand over and under it in turn, as near as the
// states already placed leave room for, so the tree is balanced about its first state.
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
  // The states in the order the search tried them.
  states: SearchState[];
  // How many of them the search has tried so far.
  triedCount: number;
  // How long the search spends on each state.
  stepMs: number;
  isStill: boolean;
}

// Every state of a search as a board of its own, in a tree that pours out of the first board as
// a genie pours. The first board plays the state the search is on, and each board is tested as
// the search reaches it: passed, or the one that breaks the check.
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
  const triedCountRef = useRef(props.triedCount);
  useEffect(() => {
    triedCountRef.current = props.triedCount;
  });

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
    // Where the genie has a point of the ground, and how far out of the mouth it is, as the
    // vertex shader has it.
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
    let shown = props.isStill ? tried.length : 0;
    let paintedAt = performance.now();
    let frame = requestAnimationFrame(function paint(now) {
      const count = triedCountRef.current;
      shown = Math.min(count, shown + Math.max(0, now - paintedAt) / props.stepMs);
      paintedAt = now;
      const poured = shown / tried.length;
      const held = (1 - poured) ** 2;
      const bent = 1 - poured ** 2;
      const distance = CAMERA.near * (far / CAMERA.near) ** poured;
      const drawn = (distance - CAMERA.near) / (far - CAMERA.near);
      const target = vec(
        0.5 + drawn * (tree.columns * PITCH) * 0.5,
        0,
        (1 - drawn) * (root.row * PITCH + 0.62) + drawn * 0.5,
      );
      // The first board plays the state the search is on, until the search is over.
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
    });
    return () => cancelAnimationFrame(frame);
  }, [tried, props.states, props.stepMs, props.isStill]);

  return (
    <div className="relative">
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
    </div>
  );
};
