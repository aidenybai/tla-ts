export type Status = "queued" | "running" | "done";

export let status: Status = "queued";
export let runs = 0;

export const start = () => {
  if (status !== "queued") return;
  status = "running";
  runs += 1;
};

export const finish = () => {
  if (status === "running") status = "done";
};
