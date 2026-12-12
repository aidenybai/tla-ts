import { IconCheck, IconInfo, IconX } from "@pierre/icons";
import { cn } from "cn";
import type { RunResult } from "@/lib/run-worker";

const TONES = {
  passed: { Icon: IconCheck, className: "text-success" },
  failed: { Icon: IconX, className: "text-destructive" },
  unchecked: { Icon: IconInfo, className: "text-muted-foreground" },
};

interface VerdictProps {
  result: RunResult;
}

export const Verdict = (props: VerdictProps) => {
  const tone = TONES[props.result.status];
  return (
    <span className="flex min-w-0 items-start gap-1.5 transition-opacity duration-200 ease-out starting:opacity-0">
      <tone.Icon className={cn("mt-[0.3em] shrink-0", tone.className)} />
      <span
        className={cn(
          "min-w-0 wrap-anywhere whitespace-pre-line max-sm:leading-tight",
          tone.className,
        )}
      >
        {props.result.title}
      </span>
    </span>
  );
};
