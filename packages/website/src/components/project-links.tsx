import { IconBrandGithub, IconTriangleFill } from "@pierre/icons";
import { buttonVariants } from "@/components/ui/button-variants";

export const PlaygroundLink = () => (
  <a href="/playground" className={buttonVariants()}>
    <IconTriangleFill data-icon="inline-start" className="size-2.5 rotate-90" />
    Playground
  </a>
);

export const ProjectLinks = () => (
  <div className="flex gap-2">
    <a
      href="https://github.com/aidenybai/tla-ts"
      className={buttonVariants({ variant: "default" })}
    >
      <IconBrandGithub aria-hidden data-icon="inline-start" className="size-4" />
      GitHub
    </a>
    <PlaygroundLink />
  </div>
);
