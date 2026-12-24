import { int, object, string, ZodError } from "zod";

const Server = object({ port: int().min(1).max(3), host: string().optional() });
let result = "";
let expected = "";

const readServer = (input: unknown) => {
  try {
    return `port ${Server.parse(input).port}`;
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    return error.issues.map((issue) => `${issue.code} at ${issue.path.join(".")}`).join();
  }
};

export const parsePort = (port: 0 | 1 | 3 | 4) => {
  result = readServer({ port });
  if (port < 1) expected = "too_small at port";
  else expected = port > 3 ? "too_big at port" : `port ${port}`;
};

export const parseText = () => {
  result = readServer({ port: "1", host: 1 });
  expected = "invalid_type at port,invalid_type at host";
};

export const isResultExpected = () => result === expected;
