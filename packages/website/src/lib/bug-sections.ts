import { createContext } from "react";
import type { ContentSection } from "@/lib/site-data";

export const bugSectionsContext = createContext<ContentSection[] | undefined>(undefined);
