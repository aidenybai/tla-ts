import type { ReactNode } from "react";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { usePlaygroundView } from "@/lib/playground-view";
import { cn } from "cn";
import {
  playgroundContext,
  useIsResultOpen,
  usePlayground,
  usePlaygroundState,
} from "./playground-context";
import {
  PlaygroundFiles,
  PlaygroundHeader,
  PlaygroundRun,
  PlaygroundSettings,
} from "./playground-header";
import {
  PlaygroundArrows,
  PlaygroundOutput,
  PlaygroundPanes,
  PlaygroundSource,
} from "./playground-panes";
import { PlaygroundChart, PlaygroundCode } from "./playground-chart";
import { PlaygroundResult } from "./playground-result";

const SHARED_SCRIPT = `if (/[#&](file|code)=/.test(location.hash)) document.documentElement.dataset.shared = "";`;

interface PartProps {
  children: ReactNode;
}

const PlaygroundRoot = (props: PartProps) => {
  const isHydrated = useIsHydrated();
  return (
    <playgroundContext.PartsContext value={usePlaygroundState()}>
      <div className="flex h-dvh flex-col font-sans text-prose">
        {!isHydrated && <script dangerouslySetInnerHTML={{ __html: SHARED_SCRIPT }} />}
        {props.children}
      </div>
    </playgroundContext.PartsContext>
  );
};

const PlaygroundWorkspace = (props: PartProps) => {
  const playground = usePlayground();
  const isHoveringName = usePlaygroundView((view) => view.hoveredName !== undefined);
  const isResultOpen = useIsResultOpen();
  return (
    <main
      id="content"
      ref={playground.workspaceRef}
      data-hovering-name={isHoveringName ? "" : undefined}
      className={cn("relative min-h-0 flex-1 overflow-hidden", isResultOpen && "lg:pr-88")}
    >
      {props.children}
    </main>
  );
};

export const Playground = {
  Root: PlaygroundRoot,
  Header: PlaygroundHeader,
  Settings: PlaygroundSettings,
  Files: PlaygroundFiles,
  Run: PlaygroundRun,
  Workspace: PlaygroundWorkspace,
  Result: PlaygroundResult,
  Code: PlaygroundCode,
  Chart: PlaygroundChart,
  Arrows: PlaygroundArrows,
  Panes: PlaygroundPanes,
  Source: PlaygroundSource,
  Output: PlaygroundOutput,
};
