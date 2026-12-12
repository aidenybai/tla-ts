import type { ReactNode } from "react";

interface InlineCodeProps {
  children: ReactNode;
}

export const InlineCode = (props: InlineCodeProps) => (
  <code className="rounded-sm border bg-accent px-1 py-px text-[0.8125rem] wrap-anywhere text-foreground">
    {props.children}
  </code>
);
