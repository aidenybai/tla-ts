import { useState } from "react";
import { createPortal } from "react-dom";

let confirmed = 0;

export const Modal = () => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div>
      <button disabled={isOpen} onClick={() => setIsOpen(true)}>
        open
      </button>
      {isOpen
        ? createPortal(
            <button
              onClick={() => {
                confirmed += 1;
              }}
            >
              confirm
            </button>,
            document.body,
          )
        : null}
    </div>
  );
};

export const neverConfirmed = (): boolean => confirmed === 0;
