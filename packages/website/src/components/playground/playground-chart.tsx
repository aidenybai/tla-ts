import { useEffect, useEffectEvent, type ReactNode } from "react";
import { Statechart } from "@/components/statechart";
import { usePlaygroundView } from "@/lib/playground-view";
import { usePlayground } from "./playground-context";

interface CodeProps {
  children: ReactNode;
}

export const PlaygroundCode = (props: CodeProps) => {
  const mode = usePlaygroundView((view) => view.mode);
  return (
    <div hidden={mode !== "code"} className="contents">
      {props.children}
    </div>
  );
};

interface NoteProps {
  children: ReactNode;
}

const ChartNote = (props: NoteProps) => (
  <p
    role="status"
    className="grid size-full place-items-center px-6 text-center text-sm text-faint"
  >
    {props.children}
  </p>
);

export const PlaygroundChart = () => {
  const playground = usePlayground();
  const mode = usePlaygroundView((view) => view.mode);
  const hoverState = usePlaygroundView((view) => view.hoverState);
  const isShown = mode === "statechart";
  const isWaiting = isShown && !playground.isRunning && playground.result === undefined;
  const runWhenShown = useEffectEvent(() => playground.run());
  useEffect(() => {
    if (isWaiting && playground.canRun) runWhenShown();
  }, [isWaiting, playground.canRun]);
  if (!isShown) return null;
  const result = playground.result;
  const search = result?.search;
  if (playground.error) return <ChartNote>{playground.error}</ChartNote>;
  if (result === undefined) return <ChartNote>Checking…</ChartNote>;
  if (search === undefined || search.listedStates.length === 0) {
    return (
      <ChartNote>
        {result.graphOmittedPast === undefined
          ? result.title
          : `The statechart is omitted past ${result.graphOmittedPast.toLocaleString()} states.`}
      </ChartNote>
    );
  }
  return (
    <Statechart.Root search={search} onHover={hoverState}>
      <Statechart.Canvas />
      <Statechart.Controls />
      <Statechart.Minimap />
    </Statechart.Root>
  );
};
