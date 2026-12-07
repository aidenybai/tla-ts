export const NOT_FOUND_ROUTE = "/404";

export const getPageFile = (route: string) => `./app${route === "/" ? "" : route}/page.tsx`;
