export const listEnvironmentVariables = () =>
  Object.entries(process.env).flatMap((entry): [string, string][] =>
    entry[1] === undefined ? [] : [[entry[0], entry[1]]],
  );
