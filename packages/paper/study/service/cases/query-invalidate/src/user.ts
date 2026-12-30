import { QueryClient } from "@tanstack/query-core";
import { readName, writeName } from "#store";

const client = new QueryClient();
const queryKey = ["user"];

export const getName = () =>
  client.fetchQuery({ queryKey, queryFn: () => readName(), staleTime: Infinity });

export const rename = async () => {
  if (await writeName("b")) await client.invalidateQueries({ queryKey });
};
