import { IconCheck, IconChevronSm } from "@pierre/icons";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cn } from "cn";

const SelectRoot = <Value,>(props: SelectPrimitive.Root.Props<Value>) => (
  <SelectPrimitive.Root data-slot="select" {...props} />
);

interface TriggerProps extends Omit<SelectPrimitive.Trigger.Props, "className"> {
  className?: string;
}

const SelectTrigger = (props: TriggerProps) => {
  const { className, children, ...triggerProps } = props;
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      {...triggerProps}
      className={cn(
        "relative flex h-8 cursor-pointer items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent ps-2.5 pe-2 font-mono text-xs whitespace-nowrap text-foreground outline-none select-none transition-colors duration-150 ease-out hover:bg-foreground/4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-faint data-popup-open:bg-foreground/4 motion-reduce:transition-none pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-1.5 dark:bg-input/30 dark:hover:bg-input/50 dark:data-popup-open:bg-input/50",
        className,
      )}
    >
      {children}
      <SelectPrimitive.Icon className="flex shrink-0 text-muted-foreground">
        <IconChevronSm className="size-4" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
};

const SelectContent = (props: Omit<SelectPrimitive.Popup.Props, "className">) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Positioner sideOffset={6} className="isolate z-50 outline-none">
      <SelectPrimitive.Popup
        data-slot="select-content"
        {...props}
        className="max-h-[min(var(--available-height),20rem)] min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-xl bg-popover p-1.5 text-popover-foreground shadow-sm ring-1 ring-border outline-none transition-[opacity,scale] duration-150 ease-(--ease-out) data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:ease-(--ease-exit) data-instant:transition-none data-starting-style:scale-95 data-starting-style:opacity-0 data-[side=none]:data-starting-style:scale-100 data-[side=none]:data-ending-style:scale-100 motion-reduce:transition-none"
      />
    </SelectPrimitive.Positioner>
  </SelectPrimitive.Portal>
);

const SelectItem = (props: Omit<SelectPrimitive.Item.Props, "className">) => {
  const { children, ...itemProps } = props;
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      {...itemProps}
      className="relative flex w-full cursor-default items-center rounded-lg py-1.5 ps-2.5 pe-8 font-mono text-xs outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-primary/10 data-highlighted:text-primary pointer-coarse:py-3"
    >
      <SelectPrimitive.ItemText className="flex-1 whitespace-nowrap">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="pointer-events-none absolute end-2 flex size-4 items-center justify-center">
        <IconCheck className="size-4" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
};

export const Select = {
  Root: SelectRoot,
  Trigger: SelectTrigger,
  Content: SelectContent,
  Item: SelectItem,
};
