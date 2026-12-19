import { IconCheck, IconX } from "@pierre/icons";
import { cn } from "cn";
import { useState } from "react";
import { Button } from "@/components/ui/button";

type Light = "red" | "green";

type Road = "north" | "east";

interface Step {
  action?: string;
  north: Light;
  east: Light;
}

const START: Step[] = [{ north: "green", east: "red" }];

const NODES: Step[] = [
  { north: "green", east: "red" },
  { north: "green", east: "green" },
  { north: "red", east: "red" },
  { north: "red", east: "green" },
];

const NODE_WIDTH = 116;
const NODE_HEIGHT = 46;
const COLUMN_GAP = 52;
const ROW_GAP = 34;
const GRAPH_WIDTH = NODE_WIDTH * 2 + COLUMN_GAP;
const GRAPH_HEIGHT = NODE_HEIGHT * 2 + ROW_GAP;

const EDGES = [
  { from: 0, to: 1 },
  { from: 2, to: 3 },
  { from: 0, to: 2 },
  { from: 1, to: 3 },
];

const ROADS: Road[] = ["north", "east"];

const flipLight = (light: Light): Light => (light === "red" ? "green" : "red");

const isCrash = (step: Step) => step.north === "green" && step.east === "green";

const isSameState = (left: Step, right: Step) =>
  left.north === right.north && left.east === right.east;

const getNodeX = (index: number) => (index % 2) * (NODE_WIDTH + COLUMN_GAP);

const getNodeY = (index: number) => Math.floor(index / 2) * (NODE_HEIGHT + ROW_GAP);

const getActionName = (road: Road) => (road === "north" ? "switchNorth" : "switchEast");

interface LampProps {
  light: Light;
  isLit: boolean;
}

const Lamp = (props: LampProps) => (
  <span
    className={cn(
      "size-3.5 rounded-full transition-[background-color,opacity] duration-150 ease-out",
      props.light === "red" ? "bg-destructive" : "bg-success",
      !props.isLit && "opacity-15",
    )}
  />
);

interface IntersectionProps {
  /** Whether a light refuses to turn green while the other light is green. */
  isGuarded?: boolean;
}

export const Intersection = (props: IntersectionProps) => {
  const [steps, setSteps] = useState(START);
  const current = steps[steps.length - 1];
  const reachable = NODES.filter((node) => !props.isGuarded || !isCrash(node));
  const visitedCount = reachable.filter((node) =>
    steps.some((step) => isSameState(step, node)),
  ).length;
  const switchLight = (road: Road) => {
    const other = road === "north" ? current.east : current.north;
    const isBlocked = props.isGuarded && current[road] === "red" && other === "green";
    setSteps([
      ...steps,
      {
        ...current,
        action: getActionName(road),
        [road]: isBlocked ? current[road] : flipLight(current[road]),
      },
    ]);
  };
  return (
    <div className="flex w-full flex-col gap-4 rounded-[18px] bg-card p-4 font-sans text-sm shadow-raised">
      <output className="flex min-h-5 items-center gap-1.5">
        {isCrash(current) ? (
          <span className="flex items-center gap-1.5 text-destructive">
            <IconX />
            Invariant noCrash is violated
          </span>
        ) : visitedCount === reachable.length ? (
          <span className="flex items-center gap-1.5 text-success">
            <IconCheck />
            You visited all {reachable.length} states and nothing crashed
          </span>
        ) : (
          <span className="text-muted-foreground">
            You visited {visitedCount} of {reachable.length} states
          </span>
        )}
      </output>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <div className="flex flex-col gap-2">
          {ROADS.map((road) => (
            <div key={road} className="flex items-center gap-2">
              <span className="flex items-center gap-1.5 rounded-full border px-2 py-1.5">
                <Lamp light="red" isLit={current[road] === "red"} />
                <Lamp light="green" isLit={current[road] === "green"} />
              </span>
              <span className="w-[7.5rem] font-mono text-[13px] whitespace-nowrap text-foreground">
                {road} = "{current[road]}"
              </span>
              <Button className="font-mono text-[13px]" onClick={() => switchLight(road)}>
                {getActionName(road)}()
              </Button>
            </div>
          ))}
        </div>
        <svg
          role="img"
          aria-label={`State graph. The current state is north ${current.north}, east ${current.east}.`}
          viewBox={`-2 -2 ${GRAPH_WIDTH + 4} ${GRAPH_HEIGHT + 4}`}
          className="w-full max-w-[288px] shrink-0 font-mono text-[10px]"
        >
          {EDGES.map((edge) => {
            const isHorizontal = getNodeY(edge.from) === getNodeY(edge.to);
            const isCut = props.isGuarded && (isCrash(NODES[edge.from]) || isCrash(NODES[edge.to]));
            return (
              <line
                key={`${edge.from}:${edge.to}`}
                x1={getNodeX(edge.from) + (isHorizontal ? NODE_WIDTH : NODE_WIDTH / 2)}
                y1={getNodeY(edge.from) + (isHorizontal ? NODE_HEIGHT / 2 : NODE_HEIGHT)}
                x2={getNodeX(edge.to) + (isHorizontal ? 0 : NODE_WIDTH / 2)}
                y2={getNodeY(edge.to) + (isHorizontal ? NODE_HEIGHT / 2 : 0)}
                strokeDasharray={isCut ? "3 4" : undefined}
                className={cn("stroke-faint", isCut && "opacity-40")}
              />
            );
          })}
          {NODES.map((node, index) => {
            const isCurrent = isSameState(node, current);
            const isVisited = steps.some((step) => isSameState(step, node));
            const isUnreachable = props.isGuarded && isCrash(node);
            return (
              <g
                key={`${node.north}:${node.east}`}
                transform={`translate(${getNodeX(index)} ${getNodeY(index)})`}
                className={cn(
                  "transition-opacity duration-150 ease-out",
                  !isVisited && "opacity-45",
                  isUnreachable && "opacity-25",
                )}
              >
                <rect
                  width={NODE_WIDTH}
                  height={NODE_HEIGHT}
                  rx={10}
                  strokeWidth={isCurrent ? 1.5 : 1}
                  strokeDasharray={isUnreachable ? "3 4" : undefined}
                  className={cn(
                    "fill-background transition-[stroke] duration-150 ease-out",
                    isCurrent
                      ? isCrash(node)
                        ? "stroke-destructive"
                        : "stroke-foreground"
                      : "stroke-input",
                  )}
                />
                {ROADS.map((road, roadIndex) => (
                  <g key={road} transform={`translate(12 ${15 + roadIndex * 16})`}>
                    <circle
                      r={3.5}
                      cy={-1}
                      className={node[road] === "red" ? "fill-destructive" : "fill-success"}
                    />
                    <text x={10} y={2.5} className="fill-foreground">
                      {road} {node[road]}
                    </text>
                  </g>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="flex items-end justify-between gap-3">
        <ol className="flex min-w-0 flex-col font-mono text-[13px]/[1.7] text-muted-foreground">
          {steps.slice(-4).map((step, index) => {
            const number = steps.length - Math.min(steps.length, 4) + index + 1;
            return (
              <li key={number} className="truncate">
                State {number}: {step.action ? `${step.action}, ` : ""}north = "{step.north}", east
                = "{step.east}"
              </li>
            );
          })}
        </ol>
        <Button variant="ghost" disabled={steps.length === 1} onClick={() => setSteps(START)}>
          Reset
        </Button>
      </div>
    </div>
  );
};
