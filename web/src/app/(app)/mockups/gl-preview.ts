import { fitScale, slotMesh, type Slot } from "@/lib/mockup";

const QUAD_VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;
const QUAD_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
out vec4 o;
void main() { o = texture(u_tex, v_uv); }`;

/** Thiết kế trên lưới vùng: cách đặt (cover/contain/fill), đổ bóng theo độ sáng nền, mặt nạ. Xuất màu nhân sẵn alpha. */
const SLOT_VS = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
uniform vec2 u_size;
out vec2 v_uv;
out vec2 v_screen;
void main() {
  v_uv = a_uv;
  v_screen = a_pos / u_size;
  gl_Position = vec4(a_pos.x / u_size.x * 2.0 - 1.0, 1.0 - a_pos.y / u_size.y * 2.0, 0.0, 1.0);
}`;
const SLOT_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_screen;
uniform sampler2D u_design;
uniform sampler2D u_base;
uniform sampler2D u_mask;
uniform vec2 u_fit;
uniform float u_shading;
uniform float u_white;
out vec4 o;
void main() {
  vec2 d = (v_uv - 0.5) * u_fit + 0.5;
  vec4 c = (d.x < 0.0 || d.y < 0.0 || d.x > 1.0 || d.y > 1.0) ? vec4(1.0) : texture(u_design, d);
  float l = dot(texture(u_base, v_screen).rgb, vec3(0.2126, 0.7152, 0.0722));
  float shade = 1.0 - u_shading * (1.0 - clamp(l / u_white, 0.0, 1.0));
  float a = c.a * texture(u_mask, v_screen).r;
  o = vec4(c.rgb * shade * a, a);
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
  return p;
}

interface Tex {
  tex: WebGLTexture;
  w: number;
  h: number;
}

/** Xem trước mockup bằng WebGL2: nền → các vùng thiết kế → lớp phủ. Toạ độ theo điểm ảnh của ảnh nền. */
export class MockupGL {
  private readonly gl: WebGL2RenderingContext;
  private readonly quad: WebGLProgram;
  private readonly slotProg: WebGLProgram;
  private readonly quadBuf: WebGLBuffer;
  private readonly meshBuf: WebGLBuffer;
  private readonly indexBuf: WebGLBuffer;
  private readonly white: WebGLTexture;
  private base: Tex | null = null;
  private mask: Tex | null = null;
  private overlay: Tex | null = null;
  private designs: (Tex | null)[] = [];
  W = 1;
  H = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error("Trình duyệt không hỗ trợ WebGL2");
    this.gl = gl;
    this.quad = compile(gl, QUAD_VS, QUAD_FS);
    this.slotProg = compile(gl, SLOT_VS, SLOT_FS);
    this.quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.meshBuf = gl.createBuffer()!;
    this.indexBuf = gl.createBuffer()!;
    this.white = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  }

  private upload(img: ImageBitmap, prev: Tex | null): Tex {
    const gl = this.gl;
    if (prev) gl.deleteTexture(prev.tex);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { tex, w: img.width, h: img.height };
  }

  /** Ảnh nền; W, H là cỡ thật (toạ độ vùng). Bộ đệm vẽ tối đa 3000 px cạnh dài. */
  setBase(img: ImageBitmap, W: number, H: number) {
    this.W = W;
    this.H = H;
    const s = Math.min(1, 3000 / Math.max(W, H));
    this.canvas.width = Math.round(W * s);
    this.canvas.height = Math.round(H * s);
    this.base = this.upload(img, this.base);
  }
  setMask(img: ImageBitmap | null) {
    if (this.mask) this.gl.deleteTexture(this.mask.tex);
    this.mask = img ? this.upload(img, null) : null;
  }
  setOverlay(img: ImageBitmap | null) {
    if (this.overlay) this.gl.deleteTexture(this.overlay.tex);
    this.overlay = img ? this.upload(img, null) : null;
  }
  setDesigns(imgs: (ImageBitmap | null)[]) {
    for (const d of this.designs) if (d) this.gl.deleteTexture(d.tex);
    this.designs = imgs.map((i) => (i ? this.upload(i, null) : null));
  }

  private drawQuad(tex: WebGLTexture) {
    const gl = this.gl;
    gl.useProgram(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    const loc = gl.getAttribLocation(this.quad, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(this.quad, "u_tex"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(loc);
  }

  /** whites: điểm trắng đã tính cho từng vùng (tự động hoặc đặt tay). */
  render(slots: Slot[], whites: number[], showDesigns = true) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.clearColor(0.95, 0.95, 0.94, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.base) return;
    this.drawQuad(this.base.tex);
    if (showDesigns) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const p = this.slotProg;
      gl.useProgram(p);
      gl.uniform2f(gl.getUniformLocation(p, "u_size"), this.W, this.H);
      gl.uniform1i(gl.getUniformLocation(p, "u_design"), 0);
      gl.uniform1i(gl.getUniformLocation(p, "u_base"), 1);
      gl.uniform1i(gl.getUniformLocation(p, "u_mask"), 2);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.base.tex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.mask?.tex ?? this.white);
      const aPos = gl.getAttribLocation(p, "a_pos");
      const aUv = gl.getAttribLocation(p, "a_uv");
      slots.forEach((slot, i) => {
        const design = this.designs[slot.design] ?? this.designs[0];
        if (!design) return;
        const mesh = slotMesh(slot);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.index, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(aUv);
        gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);
        const [fx, fy] = fitScale(slot.fit, slot.aspect, design.w / design.h);
        gl.uniform2f(gl.getUniformLocation(p, "u_fit"), fx, fy);
        gl.uniform1f(gl.getUniformLocation(p, "u_shading"), slot.shading);
        gl.uniform1f(gl.getUniformLocation(p, "u_white"), Math.max(0.05, whites[i] ?? 1));
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, design.tex);
        gl.drawElements(gl.TRIANGLES, mesh.index.length, gl.UNSIGNED_SHORT, 0);
      });
      gl.disableVertexAttribArray(aPos);
      gl.disableVertexAttribArray(aUv);
    }
    if (this.overlay) {
      gl.enable(gl.BLEND);
      // Giữ alpha bộ đệm = 1 (ảnh nền đục), chỉ trộn màu.
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.drawQuad(this.overlay.tex);
    }
  }

  dispose() {
    const gl = this.gl;
    for (const t of [this.base, this.mask, this.overlay, ...this.designs]) if (t) gl.deleteTexture(t.tex);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
