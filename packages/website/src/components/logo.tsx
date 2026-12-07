import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { LOGO_PARTS } from "@/lib/logo";

const HOVER_DANCE = {
  body: "group-hover/logo:animate-logo-body",
  leftArm: "group-hover/logo:animate-logo-left-arm",
  rightArm: "group-hover/logo:animate-logo-right-arm",
  toe: "group-hover/logo:animate-logo-toe",
};

const DANCE = {
  body: "animate-logo-body",
  leftArm: "animate-logo-left-arm",
  rightArm: "animate-logo-right-arm",
  toe: "animate-logo-toe",
};

const FLIP = {
  body: "animate-logo-flip-body",
  leftArm: "animate-logo-flip-left-arm",
  rightArm: "animate-logo-flip-right-arm",
  toe: "animate-logo-flip-toe",
};

interface LogoProps {
  isDancing?: boolean;
}

export const Logo = (props: LogoProps) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [isFlipping, setIsFlipping] = useState(false);
  useEffect(() => {
    const group = svgRef.current?.closest(".group\\/logo");
    const flip = () => setIsFlipping(true);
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
      className="size-[18px] overflow-visible"
    >
      <g
        onAnimationEnd={() => setIsFlipping(false)}
        className={cn("origin-[4.5px_4.5px] motion-reduce:animate-none", animation.body)}
      >
        <path d={LOGO_PARTS.body} />
        <path
          d={LOGO_PARTS.leftArm}
          className={cn("motion-reduce:animate-none", animation.leftArm)}
        />
        <path
          d={LOGO_PARTS.rightArm}
          className={cn("motion-reduce:animate-none", animation.rightArm)}
        />
        <path d={LOGO_PARTS.toe} className={cn("motion-reduce:animate-none", animation.toe)} />
      </g>
    </svg>
  );
};
