export const NOT_FOUND_ROUTE = "/404";

export const BUGS_ROUTE = "/bugs";

export const getCurrentRoute = () =>
  location.pathname.replace(/(?:\/index\.html|\.html|\/)$/, "") || "/";

export const getBugPatchRoute = (slug: string) => `${BUGS_ROUTE}/${slug}#the-fix`;

const SHELL_ROUTES = ["/docs", BUGS_ROUTE];

export interface PageProps {
  route: string;
}

export const getShellRoute = (route: string) =>
  SHELL_ROUTES.find((shell) => route.startsWith(`${shell}/`)) ?? route;

export const getPageFile = (route: string) =>
  `./app${route === "/" ? "" : getShellRoute(route)}/page.tsx`;
