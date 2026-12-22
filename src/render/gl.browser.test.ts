import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTarget, DataTexture, deleteTarget, FullscreenTriangle, Program, ShaderError } from "./gl.ts";
import type { Target, UniformValue } from "./gl.ts";

let gl: WebGL2RenderingContext;
let tri: FullscreenTriangle;
let target: Target;

beforeAll(() => {
  gl = document.createElement("canvas").getContext("webgl2")!;
  tri = new FullscreenTriangle(gl);
  target = createTarget(gl, 2, 2, false);
});

const shader = (uniform: string, color: string): string =>
  `#version 300 es\nprecision highp float;\nin vec2 vUv;\nout vec4 o;\n${uniform}\nvoid main() { o = ${color}; }`;

function drawn(program: Program, values: Record<string, UniformValue>): number[] {
  program.use();
  program.setAll(values);
  tri.draw(target);
  const px = new Uint8Array(4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  expect(gl.getError()).toBe(gl.NO_ERROR);
  return [...px];
}

describe("Program", () => {
  it.each<[string, string, string, UniformValue, number[]]>([
    ["float", "uniform float u;", "vec4(u, 0, 0, 1)", 1, [255, 0, 0, 255]],
    ["vec2", "uniform vec2 u;", "vec4(u, 0, 1)", [0, 1], [0, 255, 0, 255]],
    ["vec3", "uniform vec3 u;", "vec4(u, 1)", [1, 0, 1], [255, 0, 255, 255]],
    ["vec4", "uniform vec4 u;", "u", new Float32Array([0, 1, 1, 0]), [0, 255, 255, 0]],
    ["int", "uniform int u;", "vec4(u == 3, 0, 0, 1)", 3, [255, 0, 0, 255]],
    ["bool", "uniform bool u;", "vec4(u, 0, 0, 1)", true, [255, 0, 0, 255]],
    ["float array", "uniform float u[3];", "vec4(u[0], u[1], u[2], 1)", [0, 1, 0], [0, 255, 0, 255]],
  ])("sends a %s uniform to the shader", (label, uniform, color, value, expected) => {
    expect(drawn(new Program(gl, shader(uniform, color), label), { u: value, unknown: 1 })).toEqual(expected);
  });

  it("doesn't wait for the compiler until it's first used", () => {
    const waits = [vi.spyOn(gl, "getShaderParameter"), vi.spyOn(gl, "getProgramParameter")];
    const program = new Program(gl, shader("uniform float u;", "vec4(u, 0, 0, 1)"), "lazy");
    for (const wait of waits) expect(wait).not.toHaveBeenCalled();
    expect(drawn(program, { u: 1 })).toEqual([255, 0, 0, 255]);
    for (const wait of waits) wait.mockRestore();
  });

  it("binds each texture to its own unit", () => {
    const texture = (value: number): WebGLTexture => {
      const t = new DataTexture(gl, 1, 1);
      t.upload(new Float32Array([value]));
      return t.texture;
    };
    const program = new Program(gl, shader("uniform sampler2D a; uniform sampler2D b;", "vec4(texture(a, vUv).r, texture(b, vUv).r, 0, 1)"), "textures");
    expect(drawn(program, { a: texture(1), b: texture(0) })).toEqual([255, 0, 0, 255]);
    expect(program.has("a")).toBe(true);
    expect(program.has("c")).toBe(false);
  });

  it("rejects a uniform type it can't send", () => {
    const program = new Program(gl, shader("uniform mat2 u;", "vec4(u[0], u[1])"), "matrix");
    program.use();
    expect(() => program.set("u", [1, 0, 0, 1])).toThrow("uniform u: unsupported type");
  });

  it.each([
    ["a shader that doesn't compile, with its line", shader("", "nonsense"), /^broken: ERROR: 0:6:.*nonsense/s],
    ["one that doesn't link", "#version 300 es\nprecision highp float;\nin vec3 missing;\nout vec4 o;\nvoid main() { o = vec4(missing, 1); }", /^broken: link failed/],
  ])("names %s", (_what, source, message) => {
    const create = (): void => new Program(gl, source, "broken").use();
    expect(create).toThrow(ShaderError);
    expect(create).toThrow(message);
  });
});

it("keeps exact, unfiltered records when asked", () => {
  const records = new DataTexture(gl, 2, 1, true);
  records.upload(new Float32Array([0, 1, 0, 1, 1, 0, 1, 1]));
  const program = new Program(gl, shader("uniform sampler2D u;", "texelFetch(u, ivec2(1, 0), 0)"), "records");
  expect(drawn(program, { u: records.texture })).toEqual([255, 0, 255, 255]);
});

it("frees a target's texture and framebuffer", () => {
  const t = createTarget(gl, 4, 4, true);
  expect(gl.isTexture(t.texture) && gl.isFramebuffer(t.framebuffer)).toBe(true);
  deleteTarget(gl, t);
  expect(gl.isTexture(t.texture) || gl.isFramebuffer(t.framebuffer)).toBe(false);
});
