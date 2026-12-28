export class LimitError extends RangeError {}

const limits = new Map<string, number>();
limits.set("most", 5);

let calls = 0;

export let shown = 0;

export const add = (size: number) => {
  calls += 1;
  const most = limits.get("most") ?? 0;
  if (size > most) throw new LimitError("The size is too large");
  shown = Math.max(shown, size);
};

export const reset = () => {
  shown = 0;
};
