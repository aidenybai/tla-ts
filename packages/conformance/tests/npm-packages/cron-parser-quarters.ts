import { CronExpressionParser } from "cron-parser";

let minute = 0;

export const waitForNext = () => {
  const schedule = CronExpressionParser.parse("*/15 * * * *", {
    currentDate: new Date(Date.UTC(2024, 0, 1, 0, minute)),
    tz: "UTC",
  });
  minute = schedule.next().toDate().getUTCMinutes();
};

export const isOnQuarter = () => minute % 15 === 0;
