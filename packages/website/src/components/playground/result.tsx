import { IconX } from "@pierre/icons";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";

interface ResultRootProps {
  isOpen: boolean;
  children: ReactNode;
}

const ResultRoot = (props: ResultRootProps) => (
  <aside
    aria-label="Result"
    inert={!props.isOpen}
    className={cn(
      "absolute inset-y-0 right-0 z-20 flex w-88 max-w-full flex-col border-l bg-background text-sm transition-[translate,visibility] duration-200 ease-out motion-reduce:transition-none max-sm:w-full max-sm:border-l-0",
      !props.isOpen && "invisible translate-x-full",
    )}
  >
    {props.children}
  </aside>
);

interface ResultHeaderProps {
  onClose: () => void;
}

const ResultHeader = (props: ResultHeaderProps) => (
  <header className="flex h-11 shrink-0 items-center justify-between border-b pr-1.5 pl-4">
    <h2 className="font-pixel text-xs text-foreground uppercase">Result</h2>
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <Button variant="ghost" size="icon" aria-label="Hide result" onClick={props.onClose} />
        }
      >
        <IconX />
      </Tooltip.Trigger>
      <Tooltip.Content>Hide result</Tooltip.Content>
    </Tooltip.Root>
  </header>
);

interface ResultBodyProps {
  children: ReactNode;
}

const ResultBody = (props: ResultBodyProps) => (
  <div aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4">
    {props.children}
  </div>
);

interface ResultSectionProps {
  title: string;
  count?: number;
  className?: string;
  children: ReactNode;
}

const ResultSection = (props: ResultSectionProps) => (
  <section className={cn("grid shrink-0 gap-2", props.className)}>
    <header className="flex items-center justify-between gap-3">
      <h3 className="font-pixel text-[11px] text-muted-foreground uppercase">{props.title}</h3>
      {props.count !== undefined && (
        <span className="font-pixel text-[11px] text-muted-foreground">
          {props.count.toLocaleString("en-US")}
        </span>
      )}
    </header>
    {props.children}
  </section>
);

interface ResultSkeletonProps {
  status: string;
  children: ReactNode;
}

const SLOW_RUN_SECONDS = 3;

const ResultSkeleton = (props: ResultSkeletonProps) => {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((count) => count + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex flex-col gap-6 transition-opacity delay-150 duration-150 ease-out starting:opacity-0">
      <div className="grid gap-2">
        <span className="shimmer my-1 h-3 w-11 rounded-sm bg-border" />
        <span className="flex items-center justify-between gap-3 text-muted-foreground">
          <span role="status">{props.status}</span>
          {seconds >= SLOW_RUN_SECONDS && (
            <span aria-hidden className="tabular-nums">
              {seconds.toLocaleString("en-US")} s
            </span>
          )}
        </span>
      </div>
      <div aria-hidden className="shimmer grid gap-2">
        <span className="flex h-5 items-center justify-between">
          <span className="h-3 w-10 rounded-sm bg-border" />
          <span className="h-3 w-4 rounded-sm bg-border" />
        </span>
        {props.children}
      </div>
    </div>
  );
};

export const Result = {
  Root: ResultRoot,
  Header: ResultHeader,
  Body: ResultBody,
  Section: ResultSection,
  Skeleton: ResultSkeleton,
};
