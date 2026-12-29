import { isMatch } from "date-fns";

class FixedDate extends Date {
  constructor(value: number | string | Date = 0) {
    super(value);
  }
}

Object.assign(globalThis, { Date: FixedDate });

const isDay = (text: string) => isMatch(text, "yyyy-MM-dd");

let day = "2024-02-29";

export const setDay = (next: "2024-02-29" | "2024-12-30" | "2023-02-29" | "a") => {
  if (isDay(next)) day = next;
};

export const isDayKept = () => isDay(day) && day.startsWith("2024");
