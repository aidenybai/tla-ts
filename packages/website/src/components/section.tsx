import { IconLink } from "@pierre/icons";
import type { ReactNode } from "react";
import { getSectionId } from "@/lib/section-id";

interface RootProps {
  children: ReactNode;
}

const SectionRoot = (props: RootProps) => (
  <section className="flex flex-col gap-4">{props.children}</section>
);

interface TitleProps {
  count?: number;
  children: string;
}

const SectionTitle = (props: TitleProps) => {
  const id = getSectionId(props.children);
  const formerId = props.children.toLowerCase().replaceAll(" ", "-");
  return (
    <div className="group relative flex items-center gap-1">
      <h2 id={id} className="scroll-mt-4 font-serif text-[1.1875rem] text-balance text-foreground">
        {formerId !== id && <span id={formerId} />}
        {props.children
          .split("`")
          .map((part, index) => ({ part, order: index }))
          .map((piece) =>
            piece.order % 2 === 1 ? (
              <code key={piece.order} className="font-mono text-[0.9em]">
                {piece.part}
              </code>
            ) : (
              piece.part
            ),
          )}
        {props.count !== undefined && (
          <span className="font-normal text-faint tabular-nums"> {props.count}</span>
        )}
      </h2>
      <a
        href={`#${id}`}
        aria-label={`Link to ${props.children.replaceAll("`", "")}`}
        className="relative -my-1 flex size-7 shrink-0 items-center justify-center rounded-xs text-faint opacity-0 transition-opacity duration-200 ease-out group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-2 min-[652px]:absolute min-[652px]:top-1/2 min-[652px]:-left-7 min-[652px]:my-0 min-[652px]:-translate-y-1/2 min-[652px]:justify-start"
      >
        <IconLink />
      </a>
    </div>
  );
};

export const Section = {
  Root: SectionRoot,
  Title: SectionTitle,
};
