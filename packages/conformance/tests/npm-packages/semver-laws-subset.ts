import semver from "semver";
import { TLA } from "tla";

TLA.forall(TLA.values(0, 1), (patch: 0 | 1) => semver.subset(`~0.0.${patch}`, "*"));
