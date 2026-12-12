import type { ReactNode } from "react";

interface InlineCodeProps {
  children: ReactNode;
}

export const InlineCode = (props: InlineCodeProps) => (
  <code className="rounded-md border bg-card px-1 py-0.5 text-[0.8125rem] break-words text-foreground sm:whitespace-nowrap">
    {props.children}
  </code>
);
