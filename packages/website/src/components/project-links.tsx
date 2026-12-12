import { IconArrowRightShort, IconBrandGithub, IconTriangleFill } from "@pierre/icons";
import { maze, prompt } from "virtual:site-data";
import { CopyIcon } from "@/components/copy-icon";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { COPY_STATUS_TEXT, useCopy } from "@/hooks/use-copy";

export const ProjectLinks = () => {
  const copy = useCopy(prompt);
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="default" onClick={copy.copy}>
        <span data-icon="inline-start">
          <CopyIcon status={copy.status} />
        </span>
        Copy agent prompt
      </Button>
      <span role="status" className="sr-only">
        {COPY_STATUS_TEXT[copy.status]}
      </span>
      <a href="https://github.com/aidenybai/tla-ts" className={buttonVariants()}>
        <IconBrandGithub aria-hidden data-icon="inline-start" className="size-4" />
        GitHub
      </a>
    </div>
  );
};

const ARROW_LINK_CLASS_NAME =
  "relative flex w-fit items-center gap-1 rounded-xs text-sm text-foreground underline decoration-faint decoration-dotted underline-offset-4 hover:text-primary pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3";

export const MazeLink = () => (
  <a href={`/playground#file=${maze.fileName}`} className={ARROW_LINK_CLASS_NAME}>
    Edit the maze in the playground
    <IconArrowRightShort aria-hidden className="size-3.5" />
  </a>
);

export const BlogLink = () => (
  <a href="/blog" className={ARROW_LINK_CLASS_NAME}>
    Read blog post
    <IconArrowRightShort aria-hidden className="size-3.5" />
  </a>
);

export const PlaygroundLink = () => (
  <a href="/playground" className={buttonVariants()}>
    <IconTriangleFill data-icon="inline-start" className="size-2.5 rotate-90" />
    Playground
  </a>
);
