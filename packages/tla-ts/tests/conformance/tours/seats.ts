const CAPACITY = 2;
let taken = 0;

export const reserve = () => {
  if (taken < CAPACITY) taken += 1;
};

export const release = () => {
  if (taken > 0) taken -= 1;
};

export const isWithinCapacity = () => taken >= 0 && taken <= CAPACITY;

export const getTaken = () => taken;
