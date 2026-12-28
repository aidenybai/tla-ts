import { getView } from "./view.tsx";

const seen = getView("x");
if (seen !== "jsx:b(children=x)") throw new Error("seen " + seen);
