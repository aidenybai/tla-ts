const SLOTS = 256;
const MAXIMUM_STEPS = SLOTS / 2;

/** Finds the steps of a state with the same action and hash as an earlier one, among those it was asked about. */
export class RepeatedSteps {
  private readonly slots: Int32Array;
  private isUsed: boolean;

  constructor() {
    this.slots = new Int32Array(SLOTS);
    this.isUsed = false;
  }

  start(count: number) {
    this.isUsed = count > 1 && count <= MAXIMUM_STEPS;
    if (this.isUsed) this.slots.fill(0);
  }

  has(hashes: Int32Array, actions: Int32Array, index: number) {
    if (!this.isUsed) return false;
    const slots = this.slots;
    const low = hashes[index << 1] | 0;
    const high = hashes[(index << 1) | 1] | 0;
    const action = actions[index] | 0;
    for (let slot = (low ^ action) & (SLOTS - 1); ; slot = (slot + 1) & (SLOTS - 1)) {
      const entry = (slots[slot] - 1) | 0;
      if (entry < 0) {
        slots[slot] = index + 1;
        return false;
      }
      if (
        hashes[entry << 1] === low &&
        hashes[(entry << 1) | 1] === high &&
        actions[entry] === action
      ) {
        return true;
      }
    }
  }
}
