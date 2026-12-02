import { Tabs } from "@base-ui/react/tabs";
import type { ReactNode } from "react";
import { cn } from "cn";

interface TabsListProps {
  label: string;
  value: string;
  onValueChange: (value: unknown) => void;
  className?: string;
  children: ReactNode;
}

export const TabsList = (props: TabsListProps) => (
  <Tabs.Root data-slot="tabs" value={props.value} onValueChange={props.onValueChange}>
    <Tabs.List
      data-slot="tabs-list"
      aria-label={props.label}
      className={cn(
        "relative isolate inline-flex w-fit shrink-0 items-center rounded-full bg-muted p-0.5",
        props.className,
      )}
    >
      {props.children}
      <Tabs.Indicator
        data-slot="tabs-indicator"
        renderBeforeHydration
        className="absolute top-(--active-tab-top) left-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) rounded-full bg-background shadow-sm ring-1 ring-black/5 transition-[translate,width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-input dark:ring-white/10"
      />
    </Tabs.List>
  </Tabs.Root>
);

interface TabsTriggerProps {
  value: string;
  isDisabled?: boolean;
  children: ReactNode;
}

export const TabsTrigger = (props: TabsTriggerProps) => (
  <Tabs.Tab
    data-slot="tabs-trigger"
    value={props.value}
    disabled={props.isDisabled}
    className="relative z-10 inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-full px-2.5 text-xs whitespace-nowrap text-foreground/80 outline-none transition-[scale,color] duration-150 ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:not-data-active:scale-[0.985] data-active:text-foreground data-disabled:cursor-default data-disabled:not-data-active:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 dark:text-muted-foreground pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2"
  >
    {props.children}
  </Tabs.Tab>
);
