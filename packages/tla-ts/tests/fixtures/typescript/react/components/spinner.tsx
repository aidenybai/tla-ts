import * as React from "react";

const cn = (...names: (string | undefined)[]) => names.filter(Boolean).join(" ");

export function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <svg
      role="status"
      aria-label="Loading"
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}
