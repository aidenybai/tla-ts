import { IconBrandGithub, IconTriangleFill } from "@pierre/icons";
import { prompt } from "virtual:site-data";
import { CopyIcon } from "@/components/copy-icon";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { useCopy } from "@/hooks/use-copy";

export const ProjectLinks = () => {
  const copy = useCopy(prompt);
  return (
    <div className="flex gap-2">
      <Button variant="default" onClick={copy.copy}>
        <span data-icon="inline-start">
          <CopyIcon isCopied={copy.isCopied} />
        </span>
        Copy agent prompt
        <span role="status" className="sr-only">
          {copy.isCopied ? "Copied" : ""}
        </span>
      </Button>
      <a href="https://github.com/aidenybai/tla-ts" className={buttonVariants()}>
        <IconBrandGithub aria-hidden data-icon="inline-start" className="size-4" />
        GitHub
      </a>
    </div>
  );
};

const ARROW_LINK_CLASS_NAME =
  "w-fit rounded-xs text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-faint pointer-coarse:py-1.5";

export const ExamplesLink = () => (
  <a href="/playground" className={ARROW_LINK_CLASS_NAME}>
    View more examples in Playground <span aria-hidden>→</span>
  </a>
);

export const BlogLink = () => (
  <a href="/blog" className={ARROW_LINK_CLASS_NAME}>
    Read blog post <span aria-hidden>→</span>
  </a>
);

export const PlaygroundLink = () => (
  <a href="/playground" className={buttonVariants()}>
    <IconTriangleFill data-icon="inline-start" className="size-2.5 rotate-90" />
    Playground
  </a>
);
