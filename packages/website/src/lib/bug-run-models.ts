import type { ItemKind } from "./bug-run";
import type { Color } from "./bug-run-renderer";
import { vec, type Vec3 } from "./sandbox-figure";

export interface Part {
  spot: Vec3;
  size: Vec3;
  color: Color;
  round: number;
  glow: number;
  /** How far the part leans back, in radians. */
  pitch: number;
  roll: number;
}

type PartOptions = Partial<Pick<Part, "glow" | "pitch" | "roll" | "round">>;

export interface Pose {
  /** Counts steps, in radians. */
  stride: number;
  isAirborne: boolean;
  climb: number;
  steer: number;
  time: number;
  body: Color;
}

const WHITE: Color = [0.96, 0.96, 0.96];
const INK: Color = [0.07, 0.07, 0.08];
const RED: Color = [0.8, 0.08, 0.06];
const DEEP_RED: Color = [0.5, 0.05, 0.04];

const getPart = (spot: Vec3, size: Vec3, color: Color, options: PartOptions): Part => ({
  spot,
  size,
  color,
  round: 1,
  glow: 0,
  pitch: 0,
  roll: 0,
  ...options,
});

export const getRunnerParts = (pose: Pose): Part[] => {
  const swing = pose.isAirborne ? 0.75 : Math.sin(pose.stride);
  const bob = pose.isAirborne ? 0.03 : Math.abs(Math.cos(pose.stride)) * 0.07;
  const stretch = pose.isAirborne
    ? 1 + Math.min(0.12, Math.abs(pose.climb) * 0.012)
    : 1 - bob * 0.5;
  const isBlinking = pose.time % 2.7 < 0.12;
  const look = pose.steer * 0.05;
  const eyeHeight = isBlinking ? 0.02 : 0.13;
  const head = 0.9 * stretch + bob;
  const isDark = pose.body[0] < 0.5;
  const face = isDark ? WHITE : INK;
  const eye = isDark ? INK : WHITE;
  const joint: Color = isDark ? [0.3, 0.3, 0.32] : [0.6, 0.6, 0.63];
  return [
    getPart(vec(0, head, 0), vec(0.62, 0.52 * stretch, 0.52), pose.body, { round: 0.07 }),
    getPart(vec(look, head, -0.21), vec(0.5, 0.36, 0.14), face, { round: 0.04 }),
    getPart(vec(look - 0.11, head + 0.01, -0.285), vec(0.085, eyeHeight, 0.02), eye, {
      glow: 1,
    }),
    getPart(vec(look + 0.11, head + 0.01, -0.285), vec(0.085, eyeHeight, 0.02), eye, {
      glow: 1,
    }),
    getPart(vec(-0.33, head, 0), vec(0.1, 0.2, 0.2), joint, { round: 0.03 }),
    getPart(vec(0.33, head, 0), vec(0.1, 0.2, 0.2), joint, { round: 0.03 }),
    getPart(vec(0, head + 0.35, 0.02), vec(0.04, 0.24, 0.04), joint, { pitch: 0.25 }),
    getPart(vec(0, head + 0.48, 0.06), vec(0.13, 0.13, 0.13), RED, { glow: 0.6, round: 0.02 }),
    getPart(vec(0, 0.47 + bob, 0), vec(0.38, 0.38, 0.3), pose.body, { round: 0.05 }),
    getPart(vec(0, 0.5 + bob, 0.19), vec(0.27, 0.27, 0.14), joint, { round: 0.06 }),
    getPart(vec(0, 0.5 + bob, 0.265), vec(0.12, 0.12, 0.03), RED, { glow: 1, round: 0.01 }),
    ...[-1, 1].flatMap((hand) => [
      getPart(
        vec(hand * 0.11, 0.2 + Math.max(0, hand * swing) * 0.07, hand * swing * 0.17),
        vec(0.15, 0.36, 0.16),
        joint,
        { round: 0.04, pitch: hand * swing * 0.9 },
      ),
      getPart(
        vec(hand * 0.11, 0.08 + Math.max(0, hand * swing) * 0.16, hand * swing * 0.25 - 0.03),
        vec(0.17, 0.13, 0.27),
        pose.body,
        { round: 0.06, pitch: hand * swing * 0.6 },
      ),
      getPart(
        vec(
          hand * (pose.isAirborne ? 0.36 : 0.27),
          (pose.isAirborne ? 0.62 : 0.47) + bob,
          -hand * swing * 0.16,
        ),
        vec(0.12, 0.33, 0.13),
        pose.body,
        { round: 0.04, pitch: -hand * swing * 1.2, roll: hand * (pose.isAirborne ? 2 : 0.3) },
      ),
    ]),
  ];
};

const getBugParts = (time: number, isFlying: boolean): Part[] => {
  const lift = 0.44 + Math.abs(Math.sin(time * 5)) * 0.07;
  const legs = [-1, 1].flatMap((hand) => [
    ...[-0.22, 0, 0.22].flatMap((along, index) => {
      const kick = Math.sin(time * 18 + index * 2.1 + hand) * 0.4;
      return [
        getPart(vec(hand * 0.39, lift, along), vec(0.3, 0.035, 0.035), DEEP_RED, {
          round: 0,
          roll: hand * 0.5,
          pitch: kick,
        }),
        getPart(vec(hand * 0.56, lift - 0.17, along + kick * 0.1), vec(0.035, 0.46, 0.035), RED, {
          round: 0,
          roll: hand * 0.25,
          pitch: kick,
        }),
      ];
    }),
    getPart(vec(hand * 0.12, lift + 0.08, -0.29), vec(0.1, 0.13, 0.03), WHITE, {
      glow: 1,
      round: 0,
    }),
    getPart(vec(hand * 0.16, lift + 0.4, -0.27), vec(0.03, 0.3, 0.03), RED, {
      round: 0,
      roll: -hand * 0.35,
      pitch: -0.4,
    }),
    getPart(vec(hand * 0.21, lift + 0.55, -0.33), vec(0.09, 0.09, 0.09), RED, {
      round: 0,
      glow: 0.6,
    }),
  ]);
  const wings = [-1, 1].map((hand) =>
    getPart(vec(hand * 0.5, lift + 0.3, 0.05), vec(0.7, 0.02, 0.32), WHITE, {
      round: 0,
      glow: 0.6,
      roll: hand * (0.35 + Math.sin(time * 45) * 0.6),
    }),
  );
  return [
    getPart(vec(0, lift, 0), vec(0.56, 0.56, 0.56), RED, { round: 0.03, glow: 0.12 }),
    ...legs,
    ...(isFlying ? wings : []),
  ];
};

const getShieldParts = (body: Color): Part[] => [
  getPart(vec(0, 0.4, 0), vec(0.8, 0.8, 0.14), body, { round: 0.04 }),
  getPart(vec(-0.15, 0.32, 0.08), vec(0.1, 0.28, 0.06), RED, { glow: 1, roll: 0.75, round: 0 }),
  getPart(vec(0.08, 0.4, 0.08), vec(0.1, 0.46, 0.06), RED, { glow: 1, roll: -0.6, round: 0 }),
];

export const getItemParts = (
  kind: ItemKind,
  time: number,
  isFlying: boolean,
  body: Color,
): Part[] => {
  if (kind === "pip") return [getPart(vec(0, 0, 0), vec(0.2, 0.2, 0.2), body, { round: 0.01 })];
  if (kind === "shield") return getShieldParts(body);
  return getBugParts(time, isFlying);
};
