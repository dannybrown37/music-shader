/** Thin WebGL2 helpers: programs with auto-typed uniforms, render targets, a fullscreen triangle. */

export type UniformValue = number | boolean | ArrayLike<number> | WebGLTexture;

const FULLSCREEN_VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export class ShaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShaderError";
  }
}

interface Stage {
  shader: WebGLShader;
  label: string;
}

function startCompile(gl: WebGL2RenderingContext, type: number, source: string, label: string): Stage {
  const shader = gl.createShader(type);
  if (!shader) throw new ShaderError(`${label}: could not create shader`);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return { shader, label };
}

interface UniformInfo {
  location: WebGLUniformLocation;
  type: number;
  size: number;
  unit: number;
}

/** Compiling starts at once, off this thread; only the first use waits for it, and throws ShaderError if it failed. */
export class Program {
  readonly gl: WebGL2RenderingContext;
  readonly program: WebGLProgram;
  private readonly label: string;
  private readonly stages: Stage[];
  private found: Map<string, UniformInfo> | null = null;

  constructor(gl: WebGL2RenderingContext, fragmentSource: string, label: string) {
    this.gl = gl;
    this.label = label;
    this.program = gl.createProgram();
    this.stages = [
      startCompile(gl, gl.VERTEX_SHADER, FULLSCREEN_VS, `${label} (vertex)`),
      startCompile(gl, gl.FRAGMENT_SHADER, fragmentSource, label),
    ];
    for (const { shader } of this.stages) gl.attachShader(this.program, shader);
    gl.bindAttribLocation(this.program, 0, "aPos");
    gl.linkProgram(this.program);
  }

  private get uniforms(): Map<string, UniformInfo> {
    this.found ??= this.finish();
    return this.found;
  }

  private finish(): Map<string, UniformInfo> {
    const { gl, program, label } = this;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      // Scene sources start with `#line 1`, so reported line numbers match the scene's .glsl file.
      const broken = this.stages.find(({ shader }) => !gl.getShaderParameter(shader, gl.COMPILE_STATUS));
      if (broken) throw new ShaderError(`${broken.label}: ${gl.getShaderInfoLog(broken.shader) ?? ""}`);
      throw new ShaderError(`${label}: link failed: ${gl.getProgramInfoLog(program)}`);
    }
    const uniforms = new Map<string, UniformInfo>();
    let unit = 0;
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (!info) continue;
      const name = info.name.replace(/\[0\]$/, "");
      const location = gl.getUniformLocation(program, info.name);
      if (!location) continue;
      const isSampler = info.type === gl.SAMPLER_2D;
      uniforms.set(name, { location, type: info.type, size: info.size, unit: isSampler ? unit++ : -1 });
    }
    return uniforms;
  }

  /** Waits for the compiler; throws ShaderError if the source is broken. */
  check(): void {
    void this.uniforms;
  }

  use(): void {
    this.check();
    this.gl.useProgram(this.program);
  }

  has(name: string): boolean {
    return this.uniforms.has(name);
  }

  /** Silently ignores names the shader doesn't use, so scenes only pay for what they read. */
  set(name: string, value: UniformValue): void {
    const u = this.uniforms.get(name);
    if (!u) return;
    const gl = this.gl;
    if (u.type === gl.SAMPLER_2D) {
      gl.activeTexture(gl.TEXTURE0 + u.unit);
      gl.bindTexture(gl.TEXTURE_2D, value as WebGLTexture);
      gl.uniform1i(u.location, u.unit);
      return;
    }
    const v = typeof value === "number" ? [value] : typeof value === "boolean" ? [value ? 1 : 0] : (value as ArrayLike<number>);
    const arr = v instanceof Float32Array ? v : Float32Array.from(v as ArrayLike<number>);
    switch (u.type) {
      case gl.FLOAT:
        gl.uniform1fv(u.location, arr);
        break;
      case gl.FLOAT_VEC2:
        gl.uniform2fv(u.location, arr);
        break;
      case gl.FLOAT_VEC3:
        gl.uniform3fv(u.location, arr);
        break;
      case gl.FLOAT_VEC4:
        gl.uniform4fv(u.location, arr);
        break;
      case gl.INT:
      case gl.BOOL:
        gl.uniform1i(u.location, arr[0]);
        break;
      default:
        throw new TypeError(`uniform ${name}: unsupported type 0x${u.type.toString(16)}`);
    }
  }

  setAll(values: Record<string, UniformValue>): void {
    for (const name in values) this.set(name, values[name]);
  }
}

export interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

export function createTarget(gl: WebGL2RenderingContext, width: number, height: number, hdr: boolean): Target {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? gl.RGBA16F : gl.RGBA8, width, height, 0, gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture, framebuffer, width, height };
}

export function deleteTarget(gl: WebGL2RenderingContext, t: Target): void {
  gl.deleteTexture(t.texture);
  gl.deleteFramebuffer(t.framebuffer);
}

/** Single-channel float data texture (spectrum, spectrogram). R16F is filterable everywhere WebGL2 runs. */
export class DataTexture {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  private readonly gl: WebGL2RenderingContext;
  private readonly format: GLenum;

  /** `records`: exact RGBA32F texels for texelFetch (no filtering) instead of a filtered single channel. */
  constructor(gl: WebGL2RenderingContext, width: number, height: number, records = false) {
    this.gl = gl;
    this.width = width;
    this.height = height;
    this.format = records ? gl.RGBA : gl.RED;
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, records ? gl.RGBA32F : gl.R16F, width, height, 0, this.format, gl.FLOAT, null);
    const filter = records ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  upload(data: Float32Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, this.format, gl.FLOAT, data);
  }
}

export class FullscreenTriangle {
  private readonly vao: WebGLVertexArrayObject;
  private readonly gl: WebGL2RenderingContext;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  draw(target: Target | null, viewport?: [number, number]): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
    const [w, h] = target ? [target.width, target.height] : (viewport ?? [gl.drawingBufferWidth, gl.drawingBufferHeight]);
    gl.viewport(0, 0, w, h);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
