import { TLA } from "tla";

interface State {
  big: number;
  small: number;
}

export const TypeOK = (s: State) =>
  TLA.isIn(s.small, TLA.range(0, 3)) && TLA.isIn(s.big, TLA.range(0, 5));

export const Init = (s: State) => s.big === 0 && s.small === 0;

export const FillSmallJug = (pre: State, post: State) => post.small === 3 && post.big === pre.big;

export const FillBigJug = (pre: State, post: State) => post.big === 5 && post.small === pre.small;

export const EmptySmallJug = (pre: State, post: State) => post.small === 0 && post.big === pre.big;

export const EmptyBigJug = (pre: State, post: State) => post.big === 0 && post.small === pre.small;

const Min = (m: number, n: number) => (m < n ? m : n);

export const SmallToBig = (pre: State, post: State) =>
  post.big === Min(pre.big + pre.small, 5) && post.small === pre.small - (post.big - pre.big);

export const BigToSmall = (pre: State, post: State) =>
  post.small === Min(pre.big + pre.small, 3) && post.big === pre.big - (post.small - pre.small);

export const Next = (pre: State, post: State) =>
  FillSmallJug(pre, post) ||
  FillBigJug(pre, post) ||
  EmptySmallJug(pre, post) ||
  EmptyBigJug(pre, post) ||
  SmallToBig(pre, post) ||
  BigToSmall(pre, post);

export const Spec = (s: State) => Init(s) && TLA.always(Next);

export const NotSolved = (s: State) => s.big !== 4;
