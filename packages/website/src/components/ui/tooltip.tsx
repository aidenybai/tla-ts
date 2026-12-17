import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { cn } from "cn";

const CLOSE_DELAY_MS = 140;

const TooltipRoot = (props: TooltipPrimitive.Root.Props) => (
  <TooltipPrimitive.Root data-slot="tooltip" {...props} />
);

const TooltipTrigger = (props: TooltipPrimitive.Trigger.Props) => (
  <TooltipPrimitive.Trigger
    data-slot="tooltip-trigger"
    delay={0}
    closeDelay={CLOSE_DELAY_MS}
    {...props}
  />
);

interface ContentProps extends Omit<TooltipPrimitive.Popup.Props, "className"> {
  side?: TooltipPrimitive.Positioner.Props["side"];
  className?: string;
}

const TooltipContent = (props: ContentProps) => {
  const { side, className, ...popupProps } = props;
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner side={side} sideOffset={6} className="isolate z-50">
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          {...popupProps}
          className={cn(
            "inline-flex max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-lg bg-foreground px-2.5 py-1.5 font-sans has-data-[slot=kbd]:py-1 has-data-[slot=kbd]:pe-1 text-[0.8125rem] leading-tight text-background transition-[scale,opacity] duration-200 ease-(--ease-out) data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-ending-style:duration-100 data-ending-style:ease-(--ease-exit) data-instant:transition-none data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none dark:bg-popover dark:text-popover-foreground dark:shadow-[0_2px_8px_rgb(0_0_0/0.4)] dark:ring-1 dark:ring-white/15",
            className,
          )}
        />
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
};

export const Tooltip = {
  Root: TooltipRoot,
  Trigger: TooltipTrigger,
  Content: TooltipContent,
};
