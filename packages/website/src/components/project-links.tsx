import { IconArrowRightShort, IconBrandGithub, IconTriangleFill } from "@pierre/icons";
import { prompt } from "virtual:site-data";
import { CopyIcon } from "@/components/copy-icon";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { COPY_STATUS_TEXT, useCopy } from "@/hooks/use-copy";
import { BUGS_ROUTE } from "@/router";

interface CopyPromptProps {
  text: string;
}

export const CopyPrompt = (props: CopyPromptProps) => {
  const copy = useCopy(props.text);
  return (
    <>
      <Button variant="default" onClick={copy.copy}>
        <span data-icon="inline-start">
          <CopyIcon status={copy.status} />
        </span>
        Copy agent prompt
      </Button>
      <span role="status" className="sr-only">
        {COPY_STATUS_TEXT[copy.status]}
      </span>
    </>
  );
};

export const ProjectLinks = () => (
  <div className="flex flex-wrap gap-2">
    <CopyPrompt text={prompt} />
    <a href="https://github.com/aidenybai/tla-ts" className={buttonVariants()}>
      <IconBrandGithub aria-hidden data-icon="inline-start" className="size-4" />
      GitHub
    </a>
  </div>
);

const ARROW_LINK_CLASS_NAME =
  "relative flex w-fit items-center gap-1 rounded-xs text-sm text-muted-foreground transition-colors hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3";

export const ExamplesLink = () => (
  <a href="/playground" className={ARROW_LINK_CLASS_NAME}>
    View more examples in the playground
    <IconArrowRightShort aria-hidden className="size-3.5" />
  </a>
);

export const BugsButton = () => (
  <a href={BUGS_ROUTE} className={buttonVariants({ className: "w-fit" })}>
    View all bugs
    <IconArrowRightShort aria-hidden className="size-3.5" />
  </a>
);

interface BugsLinkProps {
  count: number;
}

export const BugsLink = (props: BugsLinkProps) => (
  <a href={BUGS_ROUTE} className={ARROW_LINK_CLASS_NAME}>
    View {props.count} more bugs
    <IconArrowRightShort aria-hidden className="size-3.5" />
  </a>
);

export const DocsLink = () => (
  <a href="/docs" className={ARROW_LINK_CLASS_NAME}>
    Read the docs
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
