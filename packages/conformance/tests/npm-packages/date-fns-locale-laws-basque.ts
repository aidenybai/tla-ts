import { format, formatRelative } from "date-fns";
import { eu } from "date-fns/locale";
import { TLA } from "tla";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

TLA.forall(TLA.values(0, 1, 2), (hour: 0 | 1 | 2) => {
  const time = hour * HOUR;
  const written = format(time, "'joan den' eeee, p", { locale: eu });
  return formatRelative(time, 3 * DAY, { locale: eu }) === written;
});
