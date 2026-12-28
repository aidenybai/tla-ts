import { cva } from "class-variance-authority";
import { cn } from "cn";

export const LINK_CLASS_NAME =
  "text-foreground underline decoration-input decoration-dotted decoration-[1.5px] underline-offset-[3px] hover:decoration-faint";

export const buttonVariants = cva(
  "relative isolate inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-transparent font-sans text-sm whitespace-nowrap outline-none select-none before:pointer-events-none before:absolute before:-inset-px before:-z-10 before:rounded-[inherit] before:transition-[scale] before:duration-200 before:ease-(--ease-raise) focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-faint disabled:cursor-default disabled:opacity-50 aria-disabled:pointer-events-none motion-safe:not-disabled:active:not-[[aria-haspopup]]:before:scale-[0.985] pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-1/2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "raised raised-primary text-primary-foreground",
        outline: "raised raised-outline text-foreground",
        success: "raised raised-success text-white",
        ghost:
          "text-muted-foreground hover:text-foreground hover:before:bg-muted aria-expanded:text-foreground",
        link: cn(LINK_CLASS_NAME, "inline rounded-xs aria-pressed:no-underline"),
      },
      size: {
        default: "h-8 px-2.5 has-data-[icon=inline-start]:ps-2",
        lg: "h-9 gap-2 px-4 has-data-[icon=inline-start]:ps-3",
        icon: "size-8 pointer-coarse:w-9",
        inline: "h-auto p-0 text-[length:inherit]",
      },
    },
    defaultVariants: { variant: "outline", size: "default" },
  },
);
