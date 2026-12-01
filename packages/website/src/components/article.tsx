import { ArrowLeft } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { getSectionId } from "@/lib/section-id";

const NAVIGATION_LINK_CLASS_NAME =
  "rounded-xs text-sm text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:py-1.5";

interface PartProps {
  children: ReactNode;
}

const ArticleRoot = (props: PartProps) => (
  <main className="mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28">{props.children}</main>
);

const ArticleNavigation = (props: PartProps) => (
  <aside
    aria-label="Page navigation"
    className="flex flex-col gap-6 max-xl:mb-8 xl:fixed xl:top-28 xl:left-[calc(50%+370px)] xl:w-48"
  >
    {props.children}
  </aside>
);

const ArticleHome = () => (
  <a href="/" className={cn(NAVIGATION_LINK_CLASS_NAME, "flex items-center gap-1.5 self-start")}>
    <ArrowLeft />
    Home
  </a>
);

const ArticleContents = (props: PartProps) => (
  <nav aria-label="Table of contents" className="max-xl:hidden">
    <ol className="flex flex-col gap-2">{props.children}</ol>
  </nav>
);

interface ContentsLinkProps {
  children: string;
}

const ArticleContentsLink = (props: ContentsLinkProps) => (
  <li>
    <a href={`#${getSectionId(props.children)}`} className={NAVIGATION_LINK_CLASS_NAME}>
      {props.children}
    </a>
  </li>
);

const ArticleTitle = (props: PartProps) => (
  <h1 className="font-pixel text-[22px]/8 text-foreground">{props.children}</h1>
);

const ArticleBody = (props: PartProps) => (
  <div className="mt-4 flex flex-col gap-4">{props.children}</div>
);

export const Article = {
  Root: ArticleRoot,
  Navigation: ArticleNavigation,
  Home: ArticleHome,
  Contents: ArticleContents,
  ContentsLink: ArticleContentsLink,
  Title: ArticleTitle,
  Body: ArticleBody,
};
