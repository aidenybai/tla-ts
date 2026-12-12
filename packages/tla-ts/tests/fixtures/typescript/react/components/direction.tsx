import * as React from "react";

type Direction = "ltr" | "rtl";

const DirectionPrimitive = ({ dir, children }: { dir: Direction; children?: React.ReactNode }) => (
  <div dir={dir.toLowerCase()}>{children}</div>
);

export function DirectionProvider({
  dir,
  direction,
  children,
}: React.ComponentProps<typeof DirectionPrimitive> & {
  direction?: React.ComponentProps<typeof DirectionPrimitive>["dir"];
}) {
  return <DirectionPrimitive dir={direction ?? dir}>{children}</DirectionPrimitive>;
}
