import { createContext, type ReactNode } from "react";

export type Render = (node: ReactNode) => string;

export const renderContext = createContext<Render | undefined>(undefined);
