import { StrictMode, type ReactNode, useEffect, useState } from "react";
import { useSystemTheme } from "@/components/theme-switcher";
import { type Motion, MotionContext } from "@/hooks/use-motion";

const INTERACTION_EVENTS = ["pointermove", "pointerdown", "keydown", "scroll", "focusin"];

interface LayoutProps {
  children: ReactNode;
}

const Layout = (props: LayoutProps) => {
  useSystemTheme();
  const [motion, setMotion] = useState<Motion>();
  useEffect(() => {
    const controller = new AbortController();
    const load = () => {
      controller.abort();
      void import("@/lib/motion").then(setMotion);
    };
    for (const type of INTERACTION_EVENTS) {
      addEventListener(type, load, { passive: true, signal: controller.signal });
    }
    return () => controller.abort();
  }, []);
  return (
    <StrictMode>
      <MotionContext value={motion}>
        <a
          href="#content"
          className="fixed top-4 left-4 z-50 -translate-y-16 rounded-lg bg-card px-2.5 py-1.5 text-sm text-foreground shadow-raised focus-visible:translate-y-0"
        >
          Skip to content
        </a>
        {props.children}
      </MotionContext>
    </StrictMode>
  );
};

export default Layout;
