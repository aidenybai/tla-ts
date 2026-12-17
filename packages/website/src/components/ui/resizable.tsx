import { cn } from "cn";
import { Group, Panel, Separator, type GroupProps, type PanelProps } from "react-resizable-panels";

interface ResizablePanelGroupProps extends Omit<GroupProps, "className"> {
  className?: string;
}

const ResizablePanelGroup = (props: ResizablePanelGroupProps) => (
  <Group
    data-slot="resizable-panel-group"
    {...props}
    className={cn("flex size-full aria-[orientation=vertical]:flex-col", props.className)}
  />
);

const ResizablePanel = (props: PanelProps) => <Panel data-slot="resizable-panel" {...props} />;

const ResizableHandle = () => (
  <Separator
    data-slot="resizable-handle"
    aria-label="Resize panes"
    className="relative flex w-px items-center justify-center bg-border outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-2 after:-translate-x-1/2 hover:bg-input focus-visible:bg-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-faint data-[separator=active]:bg-ring pointer-coarse:after:w-11 aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:inset-x-0 aria-[orientation=horizontal]:after:inset-y-auto aria-[orientation=horizontal]:after:top-1/2 aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:h-2 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 pointer-coarse:aria-[orientation=horizontal]:after:h-11"
  />
);

export const Resizable = {
  Group: ResizablePanelGroup,
  Panel: ResizablePanel,
  Handle: ResizableHandle,
};
