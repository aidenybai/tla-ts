import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";

const BEND_WIDTH_PX = 96;
const HEAD_LENGTH_PX = 4;
const OUT_OF_VIEW_PX = 48;
const LANE_LEFT_PX = 3;
const LANES_WIDTH_PX = 6;
const LANE_GAP_PX = 3;
const LANE_CORNER_PX = 4;
const LANE_HEAD_PX = 13;

interface Link {
  name: string;
  path: string;
  headX: number;
  headY: number;
  headAngle: number;
}

interface Box {
  left: number;
  right: number;
  middle: number;
  isClipped: boolean;
}

interface ConnectorProps {
  names: string[];
  hoveredName: string | undefined;
  colors: Record<string, string>;
  outputLines: ReadonlyMap<string, number>;
}

const getBoxes = (container: Element, paneName: string) => {
  const boxes = new Map<string, Box>();
  const pane = container.querySelector(`[data-pane="${paneName}"]`);
  const view = pane?.getBoundingClientRect();
  if (!pane || !view) return boxes;
  const placed = new Set<string>();
  for (const element of pane.querySelectorAll<HTMLElement>("[data-region]")) {
    const name = element.dataset.region ?? "";
    if (placed.has(name)) continue;
    const box = element.getBoundingClientRect();
    const middle = box.top + box.height / 2;
    const first = boxes.get(name);
    if (first) {
      if (first.middle === middle) {
        first.right = box.right;
        first.isClipped = box.right > view.right;
      } else placed.add(name);
    } else if (middle > view.top && box.bottom < view.bottom) {
      boxes.set(name, {
        left: element.closest("[data-line]")?.getBoundingClientRect().left ?? box.left,
        right: box.right,
        middle,
        isClipped: box.right > view.right,
      });
    }
  }
  return boxes;
};

const getOutOfViewBox = (container: Element, line: number): Box | undefined => {
  const pane = container.querySelector('[data-pane="output"]');
  const view = pane?.getBoundingClientRect();
  if (!pane || !view) return undefined;
  const shown = [...pane.querySelectorAll<HTMLElement>("[data-line]")].flatMap((element) => {
    const box = element.getBoundingClientRect();
    return box.bottom > view.top && box.top < view.bottom
      ? [{ number: Number(element.dataset.line), left: box.left }]
      : [];
  });
  if (shown.length === 0) return undefined;
  return {
    left: shown[0].left,
    right: shown[0].left,
    middle: line < shown[0].number ? view.top - OUT_OF_VIEW_PX : view.bottom + OUT_OF_VIEW_PX,
    isClipped: false,
  };
};

const getHeadAngle = (bendX: number, fromY: number, toX: number, toY: number) => {
  const middleX = (bendX + toX) / 2;
  for (let progress = 0.99; progress > 0; progress -= 0.01) {
    const rest = 1 - progress;
    const backX =
      toX -
      (rest ** 3 * bendX + 3 * rest * progress * middleX * (rest + progress) + progress ** 3 * toX);
    const backY =
      toY -
      (rest ** 3 * fromY +
        3 * rest ** 2 * progress * fromY +
        3 * rest * progress ** 2 * toY +
        progress ** 3 * toY);
    if (Math.hypot(backX, backY) >= HEAD_LENGTH_PX)
      return (Math.atan2(backY, backX) * 180) / Math.PI;
  }
  return 0;
};

export const Connector = (props: ConnectorProps) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const namesKey = props.names.join("\n");
  const outputLines = props.outputLines;

  useLayoutEffect(() => {
    const container = svgRef.current?.parentElement;
    const names = namesKey === "" ? [] : namesKey.split("\n");
    if (!container || names.length === 0) return setLinks([]);
    const update = () => {
      const origin = container.getBoundingClientRect();
      const sources = getBoxes(container, "source");
      const outputs = getBoxes(container, "output");
      const sourceView = container.querySelector('[data-pane="source"]')?.getBoundingClientRect();
      const outputView = container.querySelector('[data-pane="output"]')?.getBoundingClientRect();
      if (!sourceView || !outputView) return setLinks([]);
      const isStacked = outputView.top >= sourceView.bottom;
      const ends = names.flatMap((name) => {
        const source = sources.get(name);
        const line = outputLines.get(name);
        const output =
          outputs.get(name) ?? (line === undefined ? undefined : getOutOfViewBox(container, line));
        return source && output && (isStacked || !source.isClipped) ? { name, source, output } : [];
      });
      const laneGap = Math.min(LANE_GAP_PX, LANES_WIDTH_PX / Math.max(1, ends.length - 1));
      setLinks(
        ends.map((end, index) => {
          const fromY = end.source.middle - origin.top;
          const toY = end.output.middle - origin.top;
          if (isStacked) {
            const left = outputView.left - origin.left;
            const laneX = left + LANE_LEFT_PX + index * laneGap;
            const headX = left + LANE_HEAD_PX;
            const lane = `M ${headX} ${fromY} H ${laneX + LANE_CORNER_PX} Q ${laneX} ${fromY} ${laneX} ${fromY + LANE_CORNER_PX}`;
            const outputTop = outputView.top - origin.top;
            return toY < outputTop
              ? {
                  name: end.name,
                  path: `${lane} V ${outputTop + HEAD_LENGTH_PX + 2}`,
                  headX: laneX,
                  headY: outputTop + HEAD_LENGTH_PX + 2,
                  headAngle: 90,
                }
              : {
                  name: end.name,
                  path: `${lane} V ${toY - LANE_CORNER_PX} Q ${laneX} ${toY} ${laneX + LANE_CORNER_PX} ${toY} H ${headX}`,
                  headX,
                  headY: toY,
                  headAngle: 0,
                };
          }
          const fromX = end.source.right - origin.left + 6;
          const toX = end.output.left - origin.left + 10;
          const bendX = Math.max(fromX, toX - BEND_WIDTH_PX);
          return {
            name: end.name,
            path: `M ${fromX} ${fromY} H ${bendX} C ${(bendX + toX) / 2} ${fromY}, ${(bendX + toX) / 2} ${toY}, ${toX} ${toY}`,
            headX: toX,
            headY: toY,
            headAngle: getHeadAngle(bendX, fromY, toX, toY),
          };
        }),
      );
    };
    update();
    let frame = 0;
    const schedule = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const observer = new ResizeObserver(schedule);
    const observePanes = () => {
      observer.disconnect();
      observer.observe(container);
      for (const element of container.querySelectorAll("[data-pane], [data-pane] > *"))
        observer.observe(element);
    };
    observePanes();
    const lineObserver = new MutationObserver((changes) => {
      if (changes.every((change) => svgRef.current?.contains(change.target))) return;
      observePanes();
      schedule();
    });
    lineObserver.observe(container, { childList: true, subtree: true });
    addEventListener("scroll", schedule, { capture: true, passive: true });
    addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      lineObserver.disconnect();
      removeEventListener("scroll", schedule, { capture: true });
      removeEventListener("resize", schedule);
    };
  }, [namesKey, outputLines]);

  return (
    <svg
      ref={svgRef}
      aria-hidden
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="pointer-events-none absolute inset-0 z-10 size-full overflow-hidden"
    >
      {links.map((link) => (
        <g
          key={link.name}
          stroke={props.colors[link.name]}
          className={cn(
            "transition-opacity duration-150 ease-out starting:opacity-0",
            props.hoveredName !== undefined && props.hoveredName !== link.name && "opacity-15",
          )}
        >
          <path d={link.path} strokeWidth="1.5" />
          <path
            d={`M ${-HEAD_LENGTH_PX} -2.5 L 0 0 L ${-HEAD_LENGTH_PX} 2.5`}
            transform={`translate(${link.headX} ${link.headY}) rotate(${link.headAngle})`}
            strokeWidth="1.25"
          />
        </g>
      ))}
    </svg>
  );
};
