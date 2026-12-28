import { LOGO_PATH } from "@/lib/logo";

export const Lockup = () => (
  <p className="flex w-fit items-baseline font-serif motion-safe:animate-open-lockup text-[clamp(3.25rem,13vw,6.5rem)]/none text-foreground">
    <svg
      aria-hidden
      viewBox="0 0 9 9"
      shapeRendering="crispEdges"
      className="size-[0.722em] shrink-0 overflow-visible fill-current motion-safe:animate-verify"
    >
      <path d={LOGO_PATH} />
    </svg>
    <span className="pl-[0.2em] whitespace-nowrap motion-safe:animate-open-word">TLA-ts</span>
  </p>
);
