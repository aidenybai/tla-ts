import { Toggle } from "@base-ui/react/toggle";
import { cva } from "class-variance-authority";
import { useId, type ReactNode } from "react";
import { cn } from "cn";
import { useMotion } from "@/hooks/use-motion";
import { createPartsContext } from "@/lib/utils";
import { Tooltip } from "./tooltip";

type ToggleGroupVariant = "tabs" | "outline";

interface ToggleGroupState {
  value: string;
  variant: ToggleGroupVariant;
  indicatorId: string;
  onValueChange: (value: string) => void;
}

const toggleGroupContext = createPartsContext<ToggleGroupState>("ToggleGroup");

const rootVariants = cva("flex w-fit shrink-0 items-center", {
  variants: {
    variant: {
      tabs: "gap-0.5",
      outline: "rounded-lg",
    },
  },
});

const itemVariants = cva(
  "relative inline-flex h-7 shrink-0 cursor-pointer items-center justify-center outline-none focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-faint disabled:cursor-default forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid forced-colors:aria-pressed:-outline-offset-2 forced-colors:aria-pressed:outline-[Highlight] pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:top-1/2 pointer-coarse:after:h-11 pointer-coarse:after:-translate-y-1/2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        tabs: "rounded-lg px-2 font-pixel text-[11px] uppercase text-muted-foreground hover:text-foreground aria-pressed:text-primary disabled:not-aria-pressed:opacity-50",
        outline:
          "min-w-7 border border-s-0 border-input px-1.5 text-muted-foreground first:rounded-s-lg first:border-s last:rounded-e-lg hover:bg-muted hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary pointer-coarse:min-w-11",
      },
    },
  },
);

interface ToggleGroupProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  variant: ToggleGroupVariant;
  className?: string;
  children: ReactNode;
}

const ToggleGroupRoot = (props: ToggleGroupProps) => {
  const indicatorId = useId();
  return (
    <toggleGroupContext.PartsContext
      value={{
        value: props.value,
        variant: props.variant,
        indicatorId,
        onValueChange: props.onValueChange,
      }}
    >
      <div
        role="group"
        aria-label={props.label}
        data-slot="toggle-group"
        className={cn(rootVariants({ variant: props.variant }), props.className)}
      >
        {props.children}
      </div>
    </toggleGroupContext.PartsContext>
  );
};

interface ToggleGroupItemProps {
  value: string;
  label?: string;
  children: ReactNode;
}

const INDICATOR_CLASS = "absolute inset-x-2 bottom-0 h-px bg-primary";

const ToggleGroupItem = (props: ToggleGroupItemProps) => {
  const motion = useMotion();
  const group = toggleGroupContext.useParts();
  const isPressed = group.value === props.value;
  return (
    <Tooltip.Root disabled={props.label === undefined}>
      <Tooltip.Trigger
        render={
          <Toggle
            data-slot="toggle-group-item"
            data-value={props.value}
            suppressHydrationWarning
            pressed={isPressed}
            onPressedChange={() => group.onValueChange(props.value)}
            aria-label={props.label}
            className={itemVariants({ variant: group.variant })}
          />
        }
      >
        {group.variant === "tabs" &&
          isPressed &&
          (motion === undefined ? (
            <span className={INDICATOR_CLASS} />
          ) : (
            <motion.MotionScope>
              <motion.m.span
                layoutId={group.indicatorId}
                layoutDependency={group.value}
                transition={{ type: "spring", duration: 0.25, bounce: 0 }}
                className={INDICATOR_CLASS}
              />
            </motion.MotionScope>
          ))}
        <span className="relative flex">{props.children}</span>
      </Tooltip.Trigger>
      <Tooltip.Content>{props.label}</Tooltip.Content>
    </Tooltip.Root>
  );
};

export const ToggleGroup = {
  Root: ToggleGroupRoot,
  Item: ToggleGroupItem,
};
