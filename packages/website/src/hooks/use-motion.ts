import { createContext, use } from "react";

export type Motion = typeof import("@/lib/motion");

export const MotionContext = createContext<Motion | undefined>(undefined);

export const useMotion = () => use(MotionContext);
