import type { ReactNode } from "react";
import { Logo } from "./logo";

interface PartProps {
  children: ReactNode;
}

const HeroRule = (props: { children?: string }) => (
  <div
    aria-hidden
    className="my-8 flex items-center gap-4 font-pixel text-[11px] text-faint uppercase sm:my-10"
  >
    <span className="pixel-rule" />
    {props.children && (
      <>
        {props.children}
        <span className="pixel-rule" />
      </>
    )}
  </div>
);

const HeroRoot = (props: PartProps) => (
  <header>
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      {props.children}
    </div>
    <HeroRule />
  </header>
);

interface TitleProps extends PartProps {
  isDancing?: boolean;
}

const HeroTitle = (props: TitleProps) => (
  <h1 className="group/logo flex items-center gap-[0.22em] font-pixel text-[min(calc((100vw-2rem)/4.9),6rem)]/none whitespace-nowrap text-primary uppercase sm:text-[clamp(2.5rem,5vw,5rem)]">
    <Logo isDancing={props.isDancing} className="size-[0.79em]" />
    {props.children}
  </h1>
);

const HeroBody = (props: PartProps) => (
  <div className="text-pretty sm:text-right lg:text-base/[1.8]">{props.children}</div>
);

const HeroLinks = () => (
  <nav
    aria-label="Main"
    className="flex flex-wrap gap-x-4 font-semibold sm:justify-end [&_a]:hover:text-primary [&_a]:hover:underline pointer-coarse:[&_a]:py-2"
  >
    <a href="/docs">Docs</a>
    <a href="/playground">Playground</a>
    <a href="/blog">Blog</a>
    <a href="https://github.com/aidenybai/tla-ts">GitHub</a>
  </nav>
);

export const Hero = {
  Root: HeroRoot,
  Title: HeroTitle,
  Body: HeroBody,
  Links: HeroLinks,
  Rule: HeroRule,
};
