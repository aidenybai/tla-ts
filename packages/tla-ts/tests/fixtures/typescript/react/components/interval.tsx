import { useEffect, useState } from "react";

export const Clock = () => {
  const [tick, setTick] = useState(0);
  const [isRunning, setIsRunning] = useState(true);
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => setTick((previous) => (previous + 1) % 3), 1000);
    return () => clearInterval(timer);
  }, [isRunning]);
  return <button onClick={() => setIsRunning(!isRunning)}>{tick}</button>;
};
