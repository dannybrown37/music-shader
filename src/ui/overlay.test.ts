import { describe, expect, it } from "vitest";
import { clock, titleAlpha } from "./overlay.ts";

describe("titleAlpha", () => {
  it.each([
    [0, 0],
    [0.6, 0],
    [1.2, 0.5],
    [1.8, 1],
    [5, 1],
    [6.5, 1],
    [7.5, 0.5],
    [8.5, 0],
    [30, 0],
  ])("at %f s is %f", (t, expected) => {
    expect(titleAlpha(t)).toBeCloseTo(expected, 6);
  });
});

describe("clock", () => {
  it.each([
    [0, "0:00"],
    [9.99, "0:09"],
    [61, "1:01"],
    [600, "10:00"],
    [-3, "0:00"],
  ])("%f s → %s", (t, expected) => {
    expect(clock(t)).toBe(expected);
  });
});
