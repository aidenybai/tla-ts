import { createContext, type ReactNode } from "react";

export type Justify = (children: ReactNode, isItalic: boolean, id: string) => string;

export const justifyContext = createContext<Justify | undefined>(undefined);
