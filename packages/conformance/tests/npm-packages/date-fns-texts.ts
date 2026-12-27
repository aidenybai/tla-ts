import {
  addDays,
  addHours,
  format,
  formatDate,
  formatDistance,
  formatDistanceStrict,
  formatDuration,
  formatISO,
  formatISO9075,
  formatISODuration,
  formatRelative,
  formatRFC3339,
  formatRFC7231,
  formatters,
  getYear,
  intlFormat,
  intlFormatDistance,
  isEqual,
  isValid,
  lightFormat,
  lightFormatters,
  longFormatters,
  parse,
  parseISO,
  parseJSON,
  parsers,
} from "date-fns";
import { enUS } from "date-fns/locale";

type Day = "2024-01-31" | "2024-02-29" | "2024-12-30" | "2025-03-09";

const checkTexts = (date: Date) =>
  format(date, "yyyy-MM-dd") === date.toISOString().slice(0, 10) &&
  formatDate(date, "EEEE do MMMM") === format(date, "EEEE do MMMM") &&
  lightFormat(date, "yyyy/MM/dd HH:mm:ss") === format(date, "yyyy/MM/dd HH:mm:ss") &&
  formatISO(date, { representation: "date" }) === format(date, "yyyy-MM-dd") &&
  formatISO9075(date) === format(date, "yyyy-MM-dd HH:mm:ss") &&
  formatRFC3339(date) === `${format(date, "yyyy-MM-dd")}T00:00:00Z` &&
  formatRFC7231(date) === date.toUTCString() &&
  formatDistance(addDays(date, 3), date) === "3 days" &&
  formatDistance(addDays(date, 3), date, { addSuffix: true }) === "in 3 days" &&
  formatDistanceStrict(addHours(date, 90), date, { unit: "hour" }) === "90 hours" &&
  formatDuration({ hours: 2, minutes: 1 }) === "2 hours 1 minute" &&
  formatISODuration({ hours: 2, minutes: 1 }) === "P0Y0M0DT2H1M0S" &&
  formatRelative(addDays(date, 1), date) === "tomorrow at 12:00 AM" &&
  intlFormat(date, { year: "numeric" }, { locale: "en-US" }) === String(getYear(date)) &&
  intlFormatDistance(addDays(date, 1), date) === "tomorrow";

const checkReadings = (date: Date) =>
  isEqual(parse(format(date, "yyyy-MM-dd"), "yyyy-MM-dd", date), date) &&
  isEqual(parse(format(date, "PPPP"), "PPPP", date), date) &&
  !isValid(parse("a", "yyyy", date)) &&
  isEqual(parseISO(formatISO(date)), date) &&
  isEqual(parseJSON(JSON.stringify(date).slice(1, -1)), date) &&
  formatters.y(date, "yyyy", enUS.localize, {
    locale: enUS,
    weekStartsOn: 0,
    firstWeekContainsDate: 1,
  }) === format(date, "yyyy") &&
  lightFormatters.d(date, "dd") === format(date, "dd") &&
  longFormatters.p("p", enUS.formatLong) === "h:mm a" &&
  parsers.y.priority > parsers.M.priority;

let day: Day = "2024-01-31";
let isTextsRight = checkTexts(new Date(day));
let isReadingsRight = checkReadings(new Date(day));

export const readTexts = (next: Day) => {
  day = next;
  isTextsRight = checkTexts(new Date(next));
};

export const readReadings = (next: Day) => {
  day = next;
  isReadingsRight = checkReadings(new Date(next));
};

export const isDayKnown = () => day.startsWith("202") && isValid(new Date(day));

export const areTextsRight = () => isTextsRight;

export const areReadingsRight = () => isReadingsRight;
