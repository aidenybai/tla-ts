import * as React from "react";

const cn = (...names: (string | undefined)[]) => names.filter(Boolean).join(" ");

const alertVariants = (options: { variant?: "default" | "destructive" | null }) =>
  options.variant === "destructive" ? "relative bg-card text-destructive" : "relative bg-card";

export function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & { variant?: "default" | "destructive" | null }) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

export function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="alert-title" className={cn("col-start-2 font-medium", className)} {...props} />
  );
}

export function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn("col-start-2 text-sm", className)}
      {...props}
    />
  );
}
