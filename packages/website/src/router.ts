export const NOT_FOUND_ROUTE = "/404";

const BOOK_ROUTE = "/book";

export interface PageProps {
  route: string;
}

export const getPageFile = (route: string) =>
  `./app${route === "/" ? "" : route.startsWith(`${BOOK_ROUTE}/`) ? BOOK_ROUTE : route}/page.tsx`;
