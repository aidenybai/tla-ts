const FIRST_REFERENCE_DAY = Date.UTC(1900, 0, 1) / 86_400_000;
const FIRST_LATER_REFERENCE_DAY = Date.UTC(1973, 0, 1) / 86_400_000;
const LAST_REFERENCE_DAY = Date.UTC(2035, 11, 31) / 86_400_000;

// https://tc39.es/proposal-intl-era-monthcode/#sup-temporal-nonisomonthdaytoisoreferencedate
export const getReferenceMonthDays = (sortedYears: number[][]) => {
  const days = Array.from<number | undefined>({ length: 24 * 30 });
  for (const [_year, start, leap, long] of sortedYears) {
    let date = start;
    for (let month = 1; month <= (leap === 0 ? 12 : 13); month++) {
      const code =
        month === leap ? 2 * month - 3 : 2 * (leap !== 0 && month > leap ? month - 2 : month - 1);
      const length = 29 + ((long >> (month - 1)) & 1);
      for (let day = 0; day < length; day++, date++) {
        if (date < FIRST_REFERENCE_DAY || date > LAST_REFERENCE_DAY) continue;
        if (date < FIRST_LATER_REFERENCE_DAY || days[code * 30 + day] === undefined)
          days[code * 30 + day] = date;
      }
    }
  }
  return days.map((date, index) => ({
    days: date ?? days[index - 30],
    isKept: date !== undefined,
  }));
};
