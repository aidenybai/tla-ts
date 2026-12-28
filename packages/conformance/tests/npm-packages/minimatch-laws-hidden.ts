import "#fixed-host";
import { minimatch } from "minimatch";
import { TLA } from "tla";

TLA.forall(TLA.values(0, 7), TLA.values(true, false), (count: number, isHidden: boolean) =>
  minimatch(`${isHidden ? "." : ""}v${Math.abs(count)}.ts`, "*.ts"),
);
