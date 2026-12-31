import { match } from "path-to-regexp";

const matchUser = match<{ name: string }>("/users/:name");

let path = "/users/ada";

export const visit = (next: "/users/ada" | "/users/ada/") => {
  path = next;
};

export const isPathCanonical = () => {
  const found = matchUser(path);
  return found === false || path === `/users/${found.params.name}`;
};
