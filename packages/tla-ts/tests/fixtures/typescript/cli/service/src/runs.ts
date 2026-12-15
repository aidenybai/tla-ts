import { isCompletedKept, select, update } from "../store.ts";

export const cancel = async (id: "a") => {
  const status = await select(id);
  if (status === "completed") throw new Error("The run is already complete");
  await update(id, "cancelling");
};

export const complete = async (id: "a") => {
  await update(id, "completed");
};

export const staysCompleted = () => isCompletedKept();
