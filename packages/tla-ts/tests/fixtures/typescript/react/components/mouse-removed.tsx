import { useState } from "react";

export function Menu() {
  const [isOpen, setOpen] = useState(true);
  const [isSaved, setSaved] = useState(false);
  return (
    <div onMouseUp={() => setSaved(true)}>
      {isOpen ? <button onPointerDown={() => setOpen(false)}>Close</button> : null}
      <i>{isSaved ? "saved" : "kept"}</i>
    </div>
  );
}
