import { createMemo, createResource, createRoot, createSignal } from "solid-js";

interface Request {
  resolve: (value: number) => void;
  reject: (error: Error) => void;
  isSettled: boolean;
}

const requests: Request[] = [];
let moves = 0;
const [source, setSource] = createSignal<number | null>(0);
let resource: () => number | undefined = () => undefined;
let refetchResource = () => {};
let view = () => "";

const describe = () => {
  try {
    return `value ${resource()}`;
  } catch (error) {
    return `error ${error instanceof Error ? error.message : error}`;
  }
};

createRoot(() => {
  const [read, actions] = createResource(
    source,
    () =>
      new Promise<number>((resolve, reject) => {
        requests.push({ resolve, reject, isSettled: false });
      }),
  );
  resource = read;
  refetchResource = () => void actions.refetch();
  view = createMemo(describe);
});

export const set = (value: 0 | 1 | 2) => {
  if (moves === 4) return;
  moves += 1;
  setSource(value === 2 ? null : value);
};

export const refetch = () => {
  if (moves === 4) return;
  moves += 1;
  refetchResource();
};

export const settle = (index: 0 | 1 | 2, isError: boolean) => {
  const request = requests[index];
  if (!request || request.isSettled) return;
  request.isSettled = true;
  if (isError) request.reject(new Error("offline"));
  else request.resolve(index);
};

export const viewIsCurrent = () => view() === describe();
