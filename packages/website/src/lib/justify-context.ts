import { createContext, type ReactNode } from "react";

export type Justify = (children: ReactNode, isItalic: boolean) => string;

export const justifyContext = createContext<Justify | undefined>(undefined);
