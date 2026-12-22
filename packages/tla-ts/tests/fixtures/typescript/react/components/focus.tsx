import { useRef, useState } from "react";

export const Finder = () => {
  const input = useRef<HTMLInputElement>(null);
  const [isFocused, setIsFocused] = useState(false);
  return (
    <div>
      <input
        ref={input}
        readOnly
        value=""
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
      />
      <button onClick={() => input.current?.focus()}>{isFocused ? "focused" : "blurred"}</button>
    </div>
  );
};
