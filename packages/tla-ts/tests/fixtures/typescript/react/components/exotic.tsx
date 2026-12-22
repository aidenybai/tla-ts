import React, { forwardRef, lazy } from "react";
export const Forwarded = forwardRef<HTMLParagraphElement, { label: "a" | "b" }>(
  ({ label }, ref) => <p ref={ref}>{label}</p>,
);
const Late = lazy(async () => ({ default: () => <p>late</p> }));
export { Late };
export class Clicker extends React.Component<{}, { on: boolean }> {
  state = { on: false };
  render() {
    return (
      <button onClick={() => this.setState({ on: !this.state.on })}>{String(this.state.on)}</button>
    );
  }
}
export default React.memo(() => <p>nameless</p>);
