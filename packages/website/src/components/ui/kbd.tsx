import type { ReactNode } from "react";
import { cn } from "cn";

interface KbdProps {
  className?: string;
  children: ReactNode;
}

export const Kbd = (props: KbdProps) => (
  <kbd
    data-slot="kbd"
    className={cn(
      "pointer-events-none inline-flex h-7 w-fit min-w-7 items-center justify-center gap-1 rounded-lg border bg-muted px-2 font-sans text-sm text-foreground select-none",
      props.className,
    )}
  >
    {props.children}
  </kbd>
);
