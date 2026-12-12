import { cva } from "class-variance-authority";
import { cn } from "cn";

export const LINK_CLASS_NAME =
  "text-foreground underline decoration-faint decoration-dotted underline-offset-[3px] hover:text-primary hover:decoration-solid";

export const buttonVariants = cva(
  "relative isolate inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border font-pixel text-xs/4 uppercase whitespace-nowrap outline-none select-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-faint disabled:cursor-default disabled:opacity-50 aria-disabled:pointer-events-none pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-1/2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
        outline:
          "border-input bg-background text-foreground hover:border-primary hover:text-primary aria-expanded:text-primary",
        ghost:
          "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted aria-expanded:text-foreground",
        link: cn(
          LINK_CLASS_NAME,
          "inline rounded-xs border-transparent font-serif normal-case aria-pressed:no-underline",
        ),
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
