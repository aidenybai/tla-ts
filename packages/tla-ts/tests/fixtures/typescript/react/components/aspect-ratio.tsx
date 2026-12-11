import * as React from "react";

const AspectRatioPrimitive = ({
  ratio = 1,
  style,
  ...props
}: React.ComponentProps<"div"> & { ratio?: number }) => (
  <div style={{ position: "relative", width: "100%", paddingBottom: `${100 / ratio}%` }}>
    <div {...props} style={{ ...style, position: "absolute", inset: 0 }} />
  </div>
);

export function AspectRatio({ ...props }: React.ComponentProps<typeof AspectRatioPrimitive>) {
  return <AspectRatioPrimitive data-slot="aspect-ratio" {...props} />;
}
