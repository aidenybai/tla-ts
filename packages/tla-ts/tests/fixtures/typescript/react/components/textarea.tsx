import * as React from "react";

const cn = (...names: (string | undefined)[]) => names.filter(Boolean).join(" ");

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea data-slot="textarea" className={cn("flex min-h-16 w-full", className)} {...props} />
  );
}
