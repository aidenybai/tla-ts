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
  accent: Color;
}

const WHITE: Color = [0.97, 0.97, 1];
const GRAY: Color = [0.62, 0.64, 0.74];
const INK: Color = [0.07, 0.07, 0.12];
const RED: Color = [1, 0.2, 0.17];
const GOLD: Color = [1, 0.74, 0.12];
const WING: Color = [0.95, 0.97, 1];

const getPart = (spot: Vec3, size: Vec3, color: Color, options: PartOptions = {}): Part => ({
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
  return [
    getPart(vec(0, head, 0), vec(0.62, 0.52 * stretch, 0.52), WHITE, { round: 0.2 }),
    getPart(vec(look, head, -0.21), vec(0.5, 0.36, 0.14), INK, { round: 0.12 }),
    getPart(vec(look - 0.11, head + 0.01, -0.285), vec(0.085, eyeHeight, 0.02), pose.accent, {
      glow: 1,
    }),
    getPart(vec(look + 0.11, head + 0.01, -0.285), vec(0.085, eyeHeight, 0.02), pose.accent, {
      glow: 1,
    }),
    getPart(vec(-0.33, head, 0), vec(0.1, 0.22, 0.22), GRAY),
    getPart(vec(0.33, head, 0), vec(0.1, 0.22, 0.22), GRAY),
    getPart(vec(0, head + 0.35, 0.02), vec(0.04, 0.24, 0.04), GRAY, { pitch: 0.25 }),
    getPart(vec(0, head + 0.48, 0.06), vec(0.13, 0.13, 0.13), pose.accent, { glow: 0.9 }),
    getPart(vec(0, 0.47 + bob, 0), vec(0.38, 0.38, 0.3), WHITE, { round: 0.13 }),
    getPart(vec(0, 0.5 + bob, 0.19), vec(0.27, 0.27, 0.14), GRAY, { round: 0.06 }),
    getPart(vec(0, 0.5 + bob, 0.265), vec(0.12, 0.12, 0.03), pose.accent, { glow: 1 }),
    ...[-1, 1].flatMap((hand) => [
      getPart(
        vec(hand * 0.11, 0.2 + Math.max(0, hand * swing) * 0.07, hand * swing * 0.17),
        vec(0.15, 0.36, 0.16),
        GRAY,
        { pitch: hand * swing * 0.9 },
      ),
      getPart(
        vec(hand * 0.11, 0.08 + Math.max(0, hand * swing) * 0.16, hand * swing * 0.25 - 0.03),
        vec(0.17, 0.13, 0.27),
        WHITE,
        { round: 0.06, pitch: hand * swing * 0.6 },
      ),
      getPart(
        vec(
          hand * (pose.isAirborne ? 0.36 : 0.27),
          (pose.isAirborne ? 0.62 : 0.47) + bob,
          -hand * swing * 0.16,
        ),
        vec(0.12, 0.33, 0.13),
        WHITE,
        { pitch: -hand * swing * 1.2, roll: hand * (pose.isAirborne ? 2 : 0.3) },
      ),
    ]),
  ];
};

const getBugParts = (time: number, isGold: boolean, isFlying: boolean): Part[] => {
  const shell = isGold ? GOLD : RED;
  const lift = 0.33 + Math.abs(Math.sin(time * 5)) * 0.07;
  const glow = isGold ? 0.35 : 0.2;
  const eyes = [-1, 1].flatMap((hand) => [
    getPart(vec(hand * 0.13, lift + 0.12, -0.44), vec(0.19, 0.22, 0.14), WHITE, { glow: 0.5 }),
    getPart(vec(hand * 0.12, lift + 0.13, -0.51), vec(0.09, 0.12, 0.05), INK),
    getPart(vec(hand * 0.12, lift + 0.36, -0.45), vec(0.035, 0.26, 0.035), INK, {
      roll: -hand * 0.45,
      pitch: -0.4,
    }),
    getPart(vec(hand * 0.18, lift + 0.48, -0.5), vec(0.09, 0.09, 0.09), shell, { glow: 0.6 }),
    ...[-0.22, 0.04, 0.28].map((along, index) =>
      getPart(vec(hand * 0.37, lift - 0.17, along), vec(0.08, 0.34, 0.08), INK, {
        pitch: Math.sin(time * 18 + index * 2.1 + hand) * 0.5,
        roll: hand * 0.7,
      }),
    ),
    ...[vec(0.2, 0.2, -0.08), vec(0.24, 0.13, 0.2), vec(0.1, 0.21, 0.24)].map((dot) =>
      getPart(vec(hand * dot.x, lift + dot.y, dot.z), vec(0.15, 0.1, 0.15), INK, {
        roll: -hand * 0.6,
      }),
    ),
  ]);
  const wings = [-1, 1].map((hand) =>
    getPart(vec(hand * 0.5, lift + 0.3, 0.1), vec(0.75, 0.03, 0.4), WING, {
      glow: 0.5,
      roll: hand * (0.35 + Math.sin(time * 45) * 0.6),
    }),
  );
  return [
    getPart(vec(0, lift, 0.06), vec(0.72, 0.54, 0.8), shell, { glow }),
    getPart(vec(0, lift + 0.05, 0.08), vec(0.035, 0.47, 0.76), INK),
    getPart(vec(0, lift - 0.02, -0.32), vec(0.46, 0.38, 0.32), INK),
    ...eyes,
    ...(isFlying ? wings : []),
  ];
};

const getShieldParts = (accent: Color): Part[] => [
  getPart(vec(0, 0.4, 0), vec(0.8, 0.8, 0.16), accent, { glow: 0.55, round: 0.4 }),
  getPart(vec(-0.13, 0.34, 0.09), vec(0.1, 0.28, 0.08), WHITE, { glow: 1, roll: 0.75 }),
  getPart(vec(0.08, 0.4, 0.09), vec(0.1, 0.46, 0.08), WHITE, { glow: 1, roll: -0.6 }),
];

export const getItemParts = (
  kind: ItemKind,
  time: number,
  isFlying: boolean,
  accent: Color,
): Part[] => {
  if (kind === "pip")
    return [getPart(vec(0, 0, 0), vec(0.22, 0.22, 0.22), accent, { glow: 0.85, round: 0.05 })];
  if (kind === "shield") return getShieldParts(accent);
  return getBugParts(time, kind === "gold", isFlying);
};
