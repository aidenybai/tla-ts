import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { LOGO_PARTS } from "@/lib/logo";

const HOVER_DANCE = {
  body: "motion-safe:group-hover/logo:animate-logo-body",
  leftArm: "motion-safe:group-hover/logo:animate-logo-left-arm",
  rightArm: "motion-safe:group-hover/logo:animate-logo-right-arm",
  toe: "motion-safe:group-hover/logo:animate-logo-toe",
};

const DANCE = {
  body: "motion-safe:animate-logo-body",
  leftArm: "motion-safe:animate-logo-left-arm",
  rightArm: "motion-safe:animate-logo-right-arm",
  toe: "motion-safe:animate-logo-toe",
};

const FLIP = {
  body: "motion-safe:animate-logo-flip-body",
  leftArm: "motion-safe:animate-logo-flip-left-arm",
  rightArm: "motion-safe:animate-logo-flip-right-arm",
  toe: "motion-safe:animate-logo-flip-toe",
};

interface LogoProps {
  isDancing?: boolean;
  className?: string;
}

export const Logo = (props: LogoProps) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [isFlipping, setIsFlipping] = useState(false);
  useEffect(() => {
    const group = svgRef.current?.closest(".group\\/logo");
    const flip = () => setIsFlipping(!matchMedia("(prefers-reduced-motion: reduce)").matches);
    group?.addEventListener("click", flip);
    return () => group?.removeEventListener("click", flip);
  }, []);
  const animation = isFlipping ? FLIP : props.isDancing ? DANCE : HOVER_DANCE;
  return (
    <svg
      ref={svgRef}
      aria-hidden
      viewBox="0 0 9 9"
      fill="currentColor"
      shapeRendering="crispEdges"
      className={cn("size-[18px] overflow-visible", props.className)}
    >
      <g
        onAnimationEnd={() => setIsFlipping(false)}
        className={cn("origin-[4.5px_4.5px]", animation.body)}
      >
        <path d={LOGO_PARTS.body} />
        <path d={LOGO_PARTS.leftArm} className={animation.leftArm} />
        <path d={LOGO_PARTS.rightArm} className={animation.rightArm} />
        <path d={LOGO_PARTS.toe} className={animation.toe} />
      </g>
    </svg>
  );
};

export const HomeLink = () => (
  <a
    href="/"
    className="group/logo -mx-2 inline-flex min-h-8 shrink-0 items-center gap-2 px-2 font-pixel text-base text-primary uppercase hover:underline pointer-coarse:min-h-11"
  >
    <Logo className="size-3.5" />
    TLA-ts
  </a>
);
