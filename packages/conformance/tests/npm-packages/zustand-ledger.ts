import { createStore } from "zustand/vanilla";

const account = createStore<{ balance: number; isOpen: boolean }>()(() => ({
  balance: 0,
  isOpen: true,
}));
const history = createStore<{ deposited: number; withdrawn: number }>()(() => ({
  deposited: 0,
  withdrawn: 0,
}));

export const deposit = (amount: number) => {
  if (!account.getState().isOpen || amount <= 0) return;
  account.setState((state) => ({ balance: state.balance + amount }));
  history.setState((state) => ({ deposited: state.deposited + amount }));
};

export const withdraw = (amount: number) => {
  if (amount <= 0 || amount > account.getState().balance) return;
  account.setState((state) => ({ balance: state.balance - amount }));
  history.setState((state) => ({ withdrawn: state.withdrawn + amount }));
};

export const toggle = () => {
  account.setState((state) => ({ isOpen: !state.isOpen }));
};

export const isNeverOverdrawn = () => account.getState().balance >= 0;

export const isHistoryBalanced = () =>
  history.getState().deposited - history.getState().withdrawn === account.getState().balance;
