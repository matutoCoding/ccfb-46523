import { getPalette } from './palettes';

export type RenderMode = 'thermal' | 'delta';

export interface RenderOptions {
  mode: RenderMode;
  center: number;   // 温窗中心 °C（thermal 模式）
  width: number;    // 温窗宽度 K
  deltaWidth: number; // delta 模式满量程 K（双向）
  paletteId: string;
}

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTemp;
uniform sampler2D uLut;
uniform int uMode;       // 0=thermal 1=delta
uniform float uCenter;
uniform float uWidth;
uniform float uDeltaWidth;
uniform vec2 uGrid;      // nx, ny

// R32F 只能 NEAREST，手动双线性
float sampleTemp(vec2 uv) {
  vec2 g = uGrid - 1.0;
  vec2 fp = uv * g;
  vec2 i0 = floor(fp);
  vec2 f = fp - i0;
  float t00 = texelFetch(uTemp, ivec2(i0), 0).r;
  float t10 = texelFetch(uTemp, ivec2(min(i0.x + 1.0, g.x), i0.y), 0).r;
  float t01 = texelFetch(uTemp, ivec2(i0.x, min(i0.y + 1.0, g.y)), 0).r;
  float t11 = texelFetch(uTemp, ivec2(min(i0.x + 1.0, g.x), min(i0.y + 1.0, g.y)), 0).r;
  return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
}

void main() {
  float t = sampleTemp(vUv);
  if (isnan(t)) {
    // 窗洞：深蓝灰玻璃
    fragColor = vec4(0.08, 0.12, 0.18, 1.0);
    return;
  }
  float n;
  if (uMode == 0) {
    n = (t - uCenter) / uWidth + 0.5;
  } else {
    n = t / uDeltaWidth + 0.5;
  }
  n = clamp(n, 0.0, 1.0);
  fragColor = texture(uLut, vec2(n, 0.5));
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('Shader 编译失败: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

export class ThermalRenderer {
  readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private tempTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private vao: WebGLVertexArrayObject;
  private nx = 0;
  private ny = 0;
  private curPalette = '';

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('Program 链接失败: ' + gl.getProgramInfoLog(p));
    }
    this.program = p;

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.tempTex = gl.createTexture()!;
    this.lutTex = gl.createTexture()!;
  }

  private ensureTempTexture(nx: number, ny: number) {
    const gl = this.gl;
    if (this.nx === nx && this.ny === ny) return;
    this.nx = nx;
    this.ny = ny;
    gl.bindTexture(gl.TEXTURE_2D, this.tempTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, nx, ny, 0, gl.RED, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private ensureLut(paletteId: string) {
    if (this.curPalette === paletteId) return;
    this.curPalette = paletteId;
    const gl = this.gl;
    const pal = getPalette(paletteId);
    const rgba = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      rgba[i * 4] = pal.lut[i * 3];
      rgba[i * 4 + 1] = pal.lut[i * 3 + 1];
      rgba[i * 4 + 2] = pal.lut[i * 3 + 3];
      rgba[i * 4 + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /**
   * 上传并渲染一帧
   * @param field 温度/温差场（行优先，y 自下而上）
   * @param solid 墙体掩膜
   */
  render(
    field: Float32Array,
    solid: Uint8Array,
    nx: number,
    ny: number,
    opts: RenderOptions,
    viewport: { x: number; y: number; w: number; h: number }
  ) {
    const gl = this.gl;
    this.ensureTempTexture(nx, ny);
    this.ensureLut(opts.paletteId);

    // 窗洞置 NaN，shader 中渲染为玻璃色
    const upload = new Float32Array(field.length);
    for (let i = 0; i < field.length; i++) upload[i] = solid[i] ? field[i] : NaN;
    gl.bindTexture(gl.TEXTURE_2D, this.tempTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, nx, ny, gl.RED, gl.FLOAT, upload);

    gl.viewport(viewport.x, viewport.y, viewport.w, viewport.h);
    gl.clearColor(0.05, 0.06, 0.09, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tempTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    const u = (name: string) => gl.getUniformLocation(this.program, name);
    gl.uniform1i(u('uTemp'), 0);
    gl.uniform1i(u('uLut'), 1);
    gl.uniform1i(u('uMode'), opts.mode === 'delta' ? 1 : 0);
    gl.uniform1f(u('uCenter'), opts.center);
    gl.uniform1f(u('uWidth'), Math.max(0.1, opts.width));
    gl.uniform1f(u('uDeltaWidth'), Math.max(0.1, opts.deltaWidth));
    gl.uniform2f(u('uGrid'), nx, ny);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
