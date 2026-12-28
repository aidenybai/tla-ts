import { useSyncExternalStore } from "react";

const QUERY_EVENT = "tla-ts-query-change";

const subscribeToQuery = (onChange: () => void) => {
  addEventListener(QUERY_EVENT, onChange);
  addEventListener("popstate", onChange);
  return () => {
    removeEventListener(QUERY_EVENT, onChange);
    removeEventListener("popstate", onChange);
  };
};

const setParameter = (name: string, value: string | undefined) => {
  const url = new URL(location.href);
  if (value === undefined) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  history.replaceState(history.state, "", url);
  dispatchEvent(new Event(QUERY_EVENT));
};

export const useQuery = () => ({
  parameters: new URLSearchParams(
    useSyncExternalStore(
      subscribeToQuery,
      () => location.search,
      () => "",
    ),
  ),
  setParameter,
});
