import { BOOK_ROUTE, BOOK_SLUGS, getBookSlug } from "./lib/book";

export const NOT_FOUND_ROUTE = "/404";

export interface PageProps {
  route: string;
}

export const getPageFile = (route: string) => {
  if (!route.startsWith(`${BOOK_ROUTE}/`)) return `./app${route === "/" ? "" : route}/page.tsx`;
  return `./app${BOOK_SLUGS.includes(getBookSlug(route)) ? BOOK_ROUTE : NOT_FOUND_ROUTE}/page.tsx`;
};
