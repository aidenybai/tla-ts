import { IconBrandGithub, IconTriangleFill } from "@pierre/icons";
import type { VariantProps } from "class-variance-authority";
import { prompt } from "virtual:site-data";
import { CopyIcon } from "@/components/copy-icon";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { useCopy } from "@/hooks/use-copy";

const GitHubLink = (props: VariantProps<typeof buttonVariants>) => (
  <a
    href="https://github.com/aidenybai/tla-ts"
    className={buttonVariants({ variant: props.variant })}
  >
    <IconBrandGithub aria-hidden data-icon="inline-start" className="size-4" />
    GitHub
  </a>
);

export const PlaygroundLink = () => (
  <a href="/playground" className={buttonVariants()}>
    <IconTriangleFill data-icon="inline-start" className="size-2.5 rotate-90" />
    Playground
  </a>
);

export const ProjectLinks = () => (
  <div className="flex gap-2">
    <GitHubLink variant="default" />
    <PlaygroundLink />
  </div>
);

export const PromptLinks = () => {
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
      <GitHubLink />
    </div>
  );
};
