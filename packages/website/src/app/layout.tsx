import { LazyMotion, MotionConfig } from "motion/react";
import { StrictMode, type ReactNode } from "react";

const INTERACTION_EVENTS = ["pointermove", "pointerdown", "keydown", "scroll", "focusin"];

const loadMotionFeatures = () =>
  new Promise((resolve) => {
    const controller = new AbortController();
    const start = () => {
      controller.abort();
      resolve(undefined);
    };
    for (const type of INTERACTION_EVENTS) {
      addEventListener(type, start, { passive: true, signal: controller.signal });
    }
  })
    .then(() => import("@/lib/motion-features"))
    .then((loaded) => loaded.domMax);

interface LayoutProps {
  children: ReactNode;
}

const Layout = (props: LayoutProps) => (
  <StrictMode>
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">{props.children}</MotionConfig>
    </LazyMotion>
  </StrictMode>
);

export default Layout;
