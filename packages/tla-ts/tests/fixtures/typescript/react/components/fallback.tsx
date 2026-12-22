import { Component, type ReactNode } from "react";

class Boundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? <p>failed</p> : this.props.children;
  }
}

const Broken = () => {
  if (typeof document !== "undefined") throw new Error("broken");
  return <p>fine</p>;
};

export const App = () => (
  <Boundary>
    <Broken />
  </Boundary>
);
