export const NOT_FOUND_ROUTE = "/404";

const DOCS_ROUTE = "/docs";

export interface PageProps {
  route: string;
}

export const getPageFile = (route: string) =>
  `./app${route === "/" ? "" : route.startsWith(`${DOCS_ROUTE}/`) ? DOCS_ROUTE : route}/page.tsx`;
