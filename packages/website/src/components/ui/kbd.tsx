import type { ReactNode } from "react";
import { cn } from "cn";

interface KbdProps {
  isInline?: boolean;
  suppressHydrationWarning?: boolean;
  className?: string;
  children: ReactNode;
}

export const Kbd = (props: KbdProps) => (
  <kbd
    data-slot="kbd"
    suppressHydrationWarning={props.suppressHydrationWarning}
    className={cn(
      "pointer-events-none inline-flex w-fit items-center justify-center gap-1 font-pixel select-none",
      props.isInline
        ? "h-5 min-w-5 rounded-md border border-current/40 px-1 text-xs"
        : "h-7 min-w-7 rounded-lg border bg-muted px-2 text-sm text-foreground",
      props.className,
    )}
  >
    {props.children}
  </kbd>
);
