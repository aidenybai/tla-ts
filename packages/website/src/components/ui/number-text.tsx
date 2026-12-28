import type { ReactNode } from "react";
import { cn } from "cn";

interface NumberTextProps {
  className?: string;
  children: ReactNode;
}

export const NumberText = (props: NumberTextProps) => (
  <span dir="ltr" className={cn("whitespace-nowrap", props.className)}>
    {props.children}
  </span>
);
