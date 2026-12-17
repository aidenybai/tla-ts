import { Component, type ReactNode, useState } from "react";

let caught = 0;

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  state = { hasFailed: false };
  static getDerivedStateFromError() {
    return { hasFailed: true };
  }
  componentDidCatch() {
    caught += 1;
  }
  render() {
    return this.state.hasFailed ? <p>failed</p> : this.props.children;
  }
}

const Bomb = () => {
  throw new Error("boom");
};

export const Guarded = () => {
  const [isArmed, setIsArmed] = useState(false);
  return (
    <div>
      <button onClick={() => setIsArmed(true)}>arm</button>
      <Boundary>{isArmed ? <Bomb /> : <p>idle</p>}</Boundary>
    </div>
  );
};

export const neverCaught = (): boolean => caught === 0;
