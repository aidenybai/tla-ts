import { createContext, use } from "react";

const Theme = createContext<{ isDark: boolean } | undefined>({ isDark: false });

export const useIsDark = () => use(Theme)!.isDark;
