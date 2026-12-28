import { TLA } from "tla";
import { int, object, optional, string, ZodError } from "zod";

const Server = object({ port: int().min(1).max(3), host: optional(string()) });

TLA.forall((port: 0 | 1 | 3 | 4) => {
  const result = Server.safeParse({ port });
  return result.success ? TLA.eq(result.data, { port }) : port < 1 || port > 3;
});

TLA.forall((port: number) => {
  try {
    return Server.parse({ port }).port === port && port >= 1 && port <= 3;
  } catch (error) {
    return error instanceof ZodError && (port < 1 || port > 3);
  }
});
