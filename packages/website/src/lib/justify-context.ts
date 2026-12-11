import { createContext, type ReactNode } from "react";

export type Justify = (children: ReactNode, scope: string, isItalic: boolean) => string;

export const justifyContext = createContext<Justify | undefined>(undefined);
