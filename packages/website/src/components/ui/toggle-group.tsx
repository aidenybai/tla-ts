import { Toggle } from "@base-ui/react/toggle";
import type { ReactNode } from "react";
import { cn } from "cn";
import { createPartsContext } from "@/lib/utils";

interface ToggleGroupState {
  value: string;
  onValueChange: (value: string) => void;
}

const toggleGroupContext = createPartsContext<ToggleGroupState>("ToggleGroup");

interface ToggleGroupProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
  children: ReactNode;
}

const ToggleGroupRoot = (props: ToggleGroupProps) => (
  <toggleGroupContext.PartsContext
    value={{ value: props.value, onValueChange: props.onValueChange }}
  >
    <div
      role="group"
      aria-label={props.label}
      data-slot="toggle-group"
      className={cn("flex w-fit shrink-0 items-center rounded-lg", props.className)}
    >
      {props.children}
    </div>
  </toggleGroupContext.PartsContext>
);

interface ToggleGroupItemProps {
  value: string;
  label: string;
  children: ReactNode;
}

const ToggleGroupItem = (props: ToggleGroupItemProps) => {
  const group = toggleGroupContext.useParts();
  return (
    <Toggle
      data-slot="toggle-group-item"
      pressed={group.value === props.value}
      onPressedChange={() => group.onValueChange(props.value)}
      aria-label={props.label}
      title={props.label}
      className="relative inline-flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center border border-s-0 border-input px-1.5 text-muted-foreground outline-none transition-[color,background-color,box-shadow] duration-150 ease-out [--toggle-on:color-mix(in_oklch,var(--muted),var(--foreground)_8%)] first:rounded-s-lg first:border-s last:rounded-e-lg hover:bg-muted hover:text-foreground focus-visible:z-10 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-pressed:bg-(--toggle-on) data-pressed:text-foreground dark:[--toggle-on:var(--input)] pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
    >
      {props.children}
    </Toggle>
  );
};

export const ToggleGroup = {
  Root: ToggleGroupRoot,
  Item: ToggleGroupItem,
};
