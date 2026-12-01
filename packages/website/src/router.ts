export const getPageFile = (route: string) => `./app${route === "/" ? "" : route}/page.tsx`;
