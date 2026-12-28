// An effect either succeeds with a value or fails with an error code.
export type Status = "succeed" | "fail";

export interface Effect {
  status: Status;
  value: number;
}

export const succeed = (value: number): Effect => ({ status: "succeed", value });

export const isSuccess = (effect: Effect) => effect.status === "succeed";
