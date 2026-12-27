import cronParser, {
  CronDate,
  CronDayOfMonth,
  CronDayOfWeek,
  CronExpression,
  CronExpressionParser,
  CronField,
  CronFieldCollection,
  CronFileParser,
  CronHour,
  CronMinute,
  CronMonth,
  CronSecond,
} from "cron-parser";

const TEXT = "0 0,30 6,18 1,29 2,3 *";
const START = Date.UTC(2024, 1, 28);
const FIRST = Date.UTC(2024, 1, 29, 6);
const END = Date.UTC(2024, 2, 1, 6);
const fields = new CronFieldCollection({
  second: new CronSecond([0]),
  minute: new CronMinute([0, 30]),
  hour: new CronHour([6, 18]),
  dayOfMonth: new CronDayOfMonth([1, 29]),
  month: new CronMonth([2, 3]),
  dayOfWeek: new CronDayOfWeek([0, 1, 2, 3, 4, 5, 6, 7]),
});
const OPTIONS = { currentDate: new Date(START), tz: "UTC", hashSeed: "seed" };

let time = START;
let isEveryTimeRight = true;
let isEveryTextRight = true;

const getOptions = () => ({ ...OPTIONS, currentDate: new Date(time) });

const isIncluded = (date: CronDate) =>
  fields.month.values.some((month) => month === date.getMonth() + 1) &&
  fields.dayOfMonth.values.some((day) => day === date.getDate()) &&
  fields.hour.values.some((hour) => hour === date.getHours()) &&
  fields.minute.values.some((minute) => minute === date.getMinutes()) &&
  date.getSeconds() === 0;

export const goNext = () => {
  if (time >= END) return;
  const schedule = CronExpression.fieldsToExpression(fields, getOptions());
  const next = schedule.next();
  isEveryTimeRight =
    next.getTime() > time &&
    isIncluded(next) &&
    schedule.includesDate(next) &&
    schedule.hasNext() &&
    schedule.hasPrev();
  time = next.getTime();
};

export const goBack = () => {
  if (time <= FIRST) return;
  const previous = CronExpressionParser.parse(TEXT, getOptions()).prev();
  isEveryTimeRight = previous.getTime() < time && isIncluded(previous);
  time = previous.getTime();
};

const MOVES = [
  ["addSecond", "subtractSecond"],
  ["addMinute", "subtractMinute"],
  ["addHour", "subtractHour"],
  ["addDay", "subtractDay"],
  ["addMonth", "subtractMonth"],
  ["addYear", "subtractYear"],
] as const;

const doesEveryUnitMove = () =>
  MOVES.every((names) => {
    const later = new CronDate(new Date(time), "UTC");
    later[names[0]]();
    const earlier = new CronDate(later);
    earlier[names[1]]();
    return later.getTime() > time && earlier.getTime() < later.getTime();
  });

export const readText = () => {
  isEveryTextRight =
    doesEveryUnitMove() &&
    fields.stringify(true) === TEXT &&
    CronExpressionParser.parse(TEXT, getOptions()).stringify(true) === TEXT &&
    Reflect.get(cronParser, "default") === CronExpressionParser &&
    fields.second instanceof CronField &&
    typeof CronFileParser.parseFileSync === "function";
};

export const isEveryTimeIncluded = () => isEveryTimeRight;

export const isEveryTextKept = () => isEveryTextRight;

export const isTimeOrdered = () => time === START || (time >= FIRST && time <= END);
