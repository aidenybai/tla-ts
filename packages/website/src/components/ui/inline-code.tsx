import { cn } from "cn";

interface InlineCodeProps {
  children: string;
}

export const InlineCode = (props: InlineCodeProps) => (
  <code
    className={cn(
      "rounded-sm border bg-accent px-1 py-px text-[0.8125rem] wrap-anywhere text-foreground",
      /^-\S+$/.test(props.children) && "whitespace-nowrap",
    )}
  >
    {props.children}
  </code>
);
