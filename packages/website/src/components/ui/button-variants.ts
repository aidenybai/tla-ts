import { cva } from "class-variance-authority";
import { cn } from "cn";

export const LINK_CLASS_NAME =
  "text-foreground underline decoration-input decoration-dotted decoration-[1.5px] underline-offset-[3px] hover:decoration-faint";

export const buttonVariants = cva(
  "relative isolate inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-sm whitespace-nowrap outline-none select-none before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:transition-[scale,filter,box-shadow,background-color] before:duration-200 before:ease-(--ease-raise) focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50 aria-disabled:pointer-events-none not-disabled:active:not-aria-haspopup:before:scale-[0.985] motion-reduce:before:transition-none motion-reduce:active:before:scale-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-[7px] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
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
        icon: "size-8",
        inline: "h-auto p-0 text-[length:inherit]",
      },
    },
    defaultVariants: { variant: "outline", size: "default" },
  },
);
