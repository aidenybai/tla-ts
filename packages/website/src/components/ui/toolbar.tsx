import { Toolbar } from "@base-ui/react/toolbar";
import type { ReactNode, Ref } from "react";
import { cn } from "cn";
import { createPartsContext } from "@/lib/utils";
import { Tooltip } from "./tooltip";

type ToolbarOrientation = "horizontal" | "vertical";

const toolbarContext = createPartsContext<ToolbarOrientation>("ToolbarRoot");

interface ToolbarRootProps {
  label: string;
  orientation: ToolbarOrientation;
  className?: string;
  children: ReactNode;
}

export const ToolbarRoot = (props: ToolbarRootProps) => (
  <toolbarContext.PartsContext value={props.orientation}>
    <Toolbar.Root
      data-slot="toolbar"
      aria-label={props.label}
      orientation={props.orientation}
      className={cn(
        "flex w-fit items-center gap-0.5 rounded-full border border-transparent bg-popover p-1 text-muted-foreground shadow-md ring-1 ring-foreground/10 data-[orientation=vertical]:flex-col",
        props.className,
      )}
    >
      {props.children}
    </Toolbar.Root>
  </toolbarContext.PartsContext>
);

interface ToolbarButtonProps {
  label: string;
  isDisabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}

export const ToolbarButton = (props: ToolbarButtonProps) => {
  const orientation = toolbarContext.useParts();
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        closeOnClick={false}
        render={
          <Toolbar.Button
            ref={props.ref}
            data-slot="toolbar-button"
            aria-label={props.label}
            disabled={props.isDisabled}
            onClick={props.onClick}
            className={cn(
              "relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none transition-[scale] duration-150 ease-(--ease-out) select-none not-data-disabled:hover:bg-muted not-data-disabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-faint data-disabled:cursor-default data-disabled:opacity-50 motion-safe:not-data-disabled:active:scale-[0.96] pointer-coarse:size-11 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
              props.className,
            )}
          />
        }
      >
        {props.children}
      </Tooltip.Trigger>
      <Tooltip.Content side={orientation === "vertical" ? "right" : "top"}>
        {props.label}
      </Tooltip.Content>
    </Tooltip.Root>
  );
};
