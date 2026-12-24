import { addMonths, subMonths } from "date-fns";

let date = new Date(2024, 0, 1);

export const setDay = (day: 15 | 31) => {
  date = new Date(2024, 0, day);
};

export const doesSubtractingUndoAdding = () =>
  subMonths(addMonths(date, 1), 1).getTime() === date.getTime();
