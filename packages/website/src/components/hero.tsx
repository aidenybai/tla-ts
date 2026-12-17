import type { ReactNode } from "react";
import { Logo } from "./logo";

interface PartProps {
  children: ReactNode;
}

const HeroRoot = (props: PartProps) => (
  <header className="flex flex-col gap-4">{props.children}</header>
);

interface TitleProps extends PartProps {
  isDancing?: boolean;
}

const HeroTitle = (props: TitleProps) => (
  <h1 className="group/logo flex items-center gap-2.5 font-serif text-[30px]/9 font-light tracking-[-0.01em] text-foreground">
    <Logo isDancing={props.isDancing} />
    {props.children}
  </h1>
);

const HeroBody = (props: PartProps) => (
  <div className="flex flex-col gap-3 text-pretty">{props.children}</div>
);

export const Hero = {
  Root: HeroRoot,
  Title: HeroTitle,
  Body: HeroBody,
};
