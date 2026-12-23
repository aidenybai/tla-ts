import type { RunInput } from "./bug-run";
import { clamp } from "./sandbox-figure";

const FULL_STEER_PX = 38;
const DEAD_STEER_PX = 6;
const SWIPE_PX = 26;
const TAP_MS = 200;
const TAP_JUMP_MS = 320;
const LEFT_KEYS = ["ArrowLeft", "KeyA"];
const RIGHT_KEYS = ["ArrowRight", "KeyD"];
const JUMP_KEYS = ["Space", "ArrowUp", "KeyW"];

export interface Touch {
  id: number;
  left: number;
  top: number;
  time: number;
}

interface Finger {
  id: number;
  startedAt: number;
  left: number;
  top: number;
  steer: number;
  isSwiped: boolean;
  isDragged: boolean;
}

export const createRunInput = () => {
  const keys = new Set<string>();
  let finger: Finger | undefined;
  let jumpFinger: number | undefined;
  let jumpUntil = 0;
  const isHeld = (names: string[]) => names.some((name) => keys.has(name));

  return {
    press: (code: string) => {
      if (![...LEFT_KEYS, ...RIGHT_KEYS, ...JUMP_KEYS].includes(code)) return false;
      keys.add(code);
      return true;
    },
    release: (code: string) => keys.delete(code),
    startTouch: (touch: Touch) => {
      if (finger) {
        jumpFinger = touch.id;
        return;
      }
      finger = {
        id: touch.id,
        startedAt: touch.time,
        left: touch.left,
        top: touch.top,
        steer: 0,
        isSwiped: false,
        isDragged: false,
      };
    },
    moveTouch: (touch: Touch) => {
      if (finger?.id !== touch.id) return;
      const across = touch.left - finger.left;
      if (Math.abs(across) > FULL_STEER_PX)
        finger.left = touch.left - Math.sign(across) * FULL_STEER_PX;
      if (Math.abs(across) > DEAD_STEER_PX) finger.isDragged = true;
      finger.steer = Math.abs(across) > DEAD_STEER_PX ? clamp(across / FULL_STEER_PX, -1, 1) : 0;
      if (finger.top - touch.top > SWIPE_PX) finger.isSwiped = true;
      if (touch.top > finger.top) {
        finger.top = touch.top;
        finger.isSwiped = false;
      }
      if (finger.isSwiped) finger.top = Math.min(finger.top, touch.top + SWIPE_PX);
    },
    endTouch: (touch: Touch) => {
      if (jumpFinger === touch.id) jumpFinger = undefined;
      if (finger?.id !== touch.id) return;
      if (!finger.isDragged && !finger.isSwiped && touch.time - finger.startedAt < TAP_MS)
        jumpUntil = touch.time + TAP_JUMP_MS;
      finger = undefined;
    },
    clear: () => {
      keys.clear();
      finger = undefined;
      jumpFinger = undefined;
    },
    read: (time: number): RunInput => ({
      steer: clamp(
        Number(isHeld(RIGHT_KEYS)) - Number(isHeld(LEFT_KEYS)) + (finger?.steer ?? 0),
        -1,
        1,
      ),
      isJumping:
        isHeld(JUMP_KEYS) ||
        jumpFinger !== undefined ||
        Boolean(finger?.isSwiped) ||
        time < jumpUntil,
    }),
  };
};
