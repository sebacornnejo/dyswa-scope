import type { CustomLayerInterface, CustomRenderMethodInput, Map as GlMap } from 'maplibre-gl';
import type { Field, Transform, Variant } from '../contract';
import { colormap } from './colormap';
import { latOf, mercX, mercY } from './geodesy';
import { buildProgram, shifted, type Program } from './gl';
import type { Raster, Rasters } from './raster';

const FADE = 250;
const STRIPS = 160;

const TRANSFORMS: Record<Transform, number> = { lin: 0, log10: 1, l20: 2 };
const SCALES: Record<Variant['scale'], number> = { lin: 0, log: 1, l20: 2 };
const scaled: Record<Variant['scale'], (v: number) => number> = {
  lin: (v) => v,
  log: (v) => Math.log10(v),
  l20: (v) => Math.log1p(v / 20),
};

const MESH_VERTEX = `
in vec4 a_vertex;
uniform mat4 u_matrix;
out vec2 v_cell;
void main() {
  gl_Position = u_matrix * vec4(a_vertex.xy, 0.0, 1.0);
  v_cell = a_vertex.zw;
}`;

/*
 * Núcleo B-spline cuadrático de 3x3 con los pesos repartidos solo entre las celdas con dato. No tiene lóbulos negativos,
 * así que no inventa máximos ni halos. La suma de pesos sirve además de cobertura: su curva de nivel 0,45 pasa por el
 * borde entre celdas con y sin dato, pero redondeada, y con fwidth queda suavizada a cualquier zoom.
 */
const MESH_FRAGMENT = `
precision highp float;
precision highp sampler2D;
in vec2 v_cell;
uniform sampler2D u_data;
uniform sampler2D u_colors;
uniform ivec2 u_size;
uniform float u_shrink;
uniform vec2 u_low;
uniform vec2 u_step;
uniform int u_channels;
uniform int u_transform;
uniform int u_scale;
uniform vec2 u_range;
out vec4 color;

void main() {
  vec2 p = (v_cell + 0.5) * u_shrink - 0.5;
  vec2 center = floor(p + 0.5);
  vec2 d = p - center;
  vec3 wx = vec3(0.5 * (0.5 - d.x) * (0.5 - d.x), 0.75 - d.x * d.x, 0.5 * (0.5 + d.x) * (0.5 + d.x));
  vec3 wy = vec3(0.5 * (0.5 - d.y) * (0.5 - d.y), 0.75 - d.y * d.y, 0.5 * (0.5 + d.y) * (0.5 + d.y));
  vec2 sum = vec2(0.0);
  float weight = 0.0;
  for (int j = 0; j < 3; j++) {
    for (int i = 0; i < 3; i++) {
      vec2 q = texelFetch(u_data, clamp(ivec2(center) + ivec2(i - 1, j - 1), ivec2(0), u_size - 1), 0).rg * 255.0;
      float w = q.r > 0.5 ? wx[i] * wy[j] : 0.0;
      sum += w * q;
      weight += w;
    }
  }
  float cover = clamp((weight - 0.45) / max(fwidth(weight), 1e-4) + 0.5, 0.0, 1.0);
  if (cover <= 0.0 || weight <= 0.0) discard;
  vec2 t = u_low + (sum / weight - 1.0) * u_step;
  float value = u_channels == 2 ? length(t) : t.x;
  if (u_transform == 1) value = pow(10.0, value);
  else if (u_transform == 2) value = 20.0 * (exp(value) - 1.0);
  if (u_scale == 1) value = log(max(value, 1e-9)) / log(10.0);
  else if (u_scale == 2) value = log(1.0 + max(value, 0.0) / 20.0);
  float at = clamp((value - u_range.x) / (u_range.y - u_range.x), 0.0, 1.0);
  color = vec4(texture(u_colors, vec2((at * 255.0 + 0.5) / 256.0, 0.5)).rgb, 1.0) * cover;
}`;

const SCREEN_VERTEX = `
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`;

const EMPTY_FRAGMENT = `
precision mediump float;
out vec4 color;
void main() { color = vec4(0.0); }`;

const COPY_FRAGMENT = `
precision highp float;
uniform sampler2D u_image;
out vec4 color;
void main() { color = texelFetch(u_image, ivec2(gl_FragCoord.xy), 0); }`;

interface Gpu {
  levels: WebGLTexture[];
  colors: WebGLTexture;
  mesh: WebGLBuffer;
  vao: WebGLVertexArrayObject;
}

/** Un campo en pantalla; sin contenido es el vacío hacia el que se funde al apagar la capa. */
interface Sheet {
  content: { field: Field; variant: Variant; raster: Raster } | null;
  gpu: Gpu | null;
  since: number | null;
}

/**
 * Colorea el campo. El cálculo por píxel se hace una vez por encuadre, en una textura del tamaño de la pantalla,
 * y los cuadros en los que solo se mueven las partículas la copian.
 */
export class FieldLayer implements CustomLayerInterface {
  readonly id = 'field';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;

  private map: GlMap | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private programs: { mesh: Program; empty: Program; copy: Program } | null = null;
  private target: { frame: WebGLFramebuffer; image: WebGLTexture; width: number; height: number } | null = null;
  private blank: WebGLVertexArrayObject | null = null;
  private sheets: Sheet[] = [];
  private garbage: Gpu[] = [];
  private drawn = '';
  private readonly origin: [number, number];

  constructor(
    private readonly rasters: Rasters,
    region: [number, number, number, number],
  ) {
    this.origin = [(mercX(region[0]) + mercX(region[2])) / 2, (mercY(region[1]) + mercY(region[3])) / 2];
  }

  show(field: Field | null, variant: Variant | null): void {
    const top = this.sheets[this.sheets.length - 1];
    if (top?.content?.field === field && top?.content?.variant === variant) return;
    const raster = field && variant ? this.rasters.get(field, variant.band) : null;
    if (!raster && !top?.content) return;
    this.sheets.push({ content: raster ? { field: field!, variant: variant!, raster } : null, gpu: null, since: null });
    // Pasando días rápido se acumularían fundidos: con tres hojas alcanza.
    while (this.sheets.length > 3) this.drop(this.sheets.shift()!);
    this.map?.triggerRepaint();
  }

  /** Vuelve a preparar lo que está en pantalla, sin fundido. */
  refresh(): void {
    for (const sheet of this.sheets) {
      if (!sheet.content) continue;
      this.drop(sheet);
      const { field, variant } = sheet.content;
      sheet.content.raster = this.rasters.get(field, variant.band)!;
    }
    this.drawn = '';
    this.map?.triggerRepaint();
  }

  onAdd(map: GlMap, context: WebGLRenderingContext | WebGL2RenderingContext): void {
    const gl = context as WebGL2RenderingContext;
    this.map = map;
    this.gl = gl;
    this.programs = {
      mesh: buildProgram(gl, MESH_VERTEX, MESH_FRAGMENT, ['a_vertex']),
      empty: buildProgram(gl, SCREEN_VERTEX, EMPTY_FRAGMENT),
      copy: buildProgram(gl, SCREEN_VERTEX, COPY_FRAGMENT),
    };
    this.blank = gl.createVertexArray();
    // Tras perder el contexto los identificadores viejos ya no valen.
    this.garbage = [];
    this.target = null;
    this.drawn = '';
    this.sheets.forEach((s) => (s.gpu = null));
  }

  onRemove(): void {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      this.sheets.forEach((s) => this.drop(s));
      this.sweep(gl);
      this.freeTarget(gl);
      if (this.programs) Object.values(this.programs).forEach((p) => gl.deleteProgram(p.id));
      gl.deleteVertexArray(this.blank);
    }
    this.sheets.forEach((s) => (s.gpu = null));
    this.map = null;
    this.gl = null;
    this.programs = null;
    this.target = null;
  }

  prerender(context: WebGLRenderingContext | WebGL2RenderingContext, { defaultProjectionData }: CustomRenderMethodInput): void {
    const gl = context as WebGL2RenderingContext;
    this.sweep(gl);
    if (!this.map || !this.programs || !this.sheets.length) return;
    const now = performance.now();
    const share = this.sheets.map((s) => Math.min(1, (now - (s.since ??= now)) / FADE));
    const full = share.lastIndexOf(1);
    if (full > 0) {
      this.sheets.splice(0, full).forEach((s) => this.drop(s));
      share.splice(0, full);
      this.sweep(gl);
    }
    if (this.sheets.length === 1 && share[0] === 1 && !this.sheets[0].content) {
      this.sheets = [];
      return;
    }

    const matrix = defaultProjectionData.mainMatrix;
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const fading = share.some((t) => t < 1);
    const key = [width, height, matrix[0], matrix[5], matrix[12], matrix[13], matrix[15]].join();
    if (!fading && key === this.drawn) return;
    this.drawn = fading ? '' : key;
    if (fading) this.map.triggerRepaint();

    this.ensureTarget(gl, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target!.frame);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    this.sheets.forEach((sheet, i) => {
      // Mezcla exacta entre lo de abajo y la hoja: también se apaga lo viejo donde la nueva no tiene dato.
      gl.blendColor(0, 0, 0, share[i]);
      if (i > 0 || !sheet.content) {
        gl.blendFunc(gl.ZERO, gl.ONE_MINUS_CONSTANT_ALPHA);
        gl.useProgram(this.programs!.empty.id);
        gl.bindVertexArray(this.blank);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (sheet.content) {
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE);
        this.paint(gl, sheet, matrix);
      }
    });
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  render(context: WebGLRenderingContext | WebGL2RenderingContext): void {
    const gl = context as WebGL2RenderingContext;
    if (!this.programs || !this.target || !this.sheets.length) return;
    gl.useProgram(this.programs.copy.id);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.target.image);
    gl.uniform1i(this.programs.copy.uniform('u_image'), 0);
    // La prueba de profundidad queda como la deja MapLibre: la tierra, que es opaca, se dibuja antes y tiene que tapar al campo.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.blank);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  private paint(gl: WebGL2RenderingContext, sheet: Sheet, matrix: ArrayLike<number>): void {
    const { field, variant, raster } = sheet.content!;
    const gpu = (sheet.gpu ??= this.upload(gl, field, variant, raster));
    const cell = (Math.abs(field.dlon) / 360) * 512 * 2 ** this.map!.getZoom() * this.map!.getPixelRatio();
    const level = Math.min(raster.levels.length - 1, Math.max(0, Math.ceil(Math.log2(0.75 / cell))));
    const { id, uniform } = this.programs!.mesh;
    const [a, b = a] = raster.bands;
    const { scale, range } = variant;
    gl.useProgram(id);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gpu.colors);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gpu.levels[level]);
    gl.uniform1i(uniform('u_data'), 0);
    gl.uniform1i(uniform('u_colors'), 1);
    gl.uniformMatrix4fv(uniform('u_matrix'), false, shifted(matrix, ...this.origin));
    gl.uniform2i(uniform('u_size'), raster.levels[level].nx, raster.levels[level].ny);
    gl.uniform1f(uniform('u_shrink'), 0.5 ** level);
    gl.uniform2f(uniform('u_low'), a.min, b.min);
    gl.uniform2f(uniform('u_step'), (a.max - a.min) / 254, (b.max - b.min) / 254);
    gl.uniform1i(uniform('u_channels'), raster.channels);
    gl.uniform1i(uniform('u_transform'), TRANSFORMS[a.tf]);
    gl.uniform1i(uniform('u_scale'), SCALES[scale]);
    gl.uniform2f(uniform('u_range'), scaled[scale](range[0]), scaled[scale](range[1]));
    gl.bindVertexArray(gpu.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, (STRIPS + 1) * 2);
  }

  private upload(gl: WebGL2RenderingContext, field: Field, variant: Variant, raster: Raster): Gpu {
    const texture = (filter: number) => {
      const id = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, id);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return id;
    };
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const [inner, format] = raster.channels === 2 ? [gl.RG8, gl.RG] : [gl.R8, gl.RED];
    const levels = raster.levels.map(({ nx, ny, data }) => {
      const id = texture(gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, inner, nx, ny, 0, format, gl.UNSIGNED_BYTE, data);
      return id;
    });
    const colors = texture(gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, colormap(variant.palette));

    // Franjas parejas en mercator, con la fila exacta de la grilla en cada vértice.
    const west = field.lon0 - field.dlon / 2;
    const east = field.lon0 + (field.nx - 0.5) * field.dlon;
    const north = mercY(field.lat0 - field.dlat / 2);
    const south = mercY(field.lat0 + (field.ny - 0.5) * field.dlat);
    const vertices = new Float32Array((STRIPS + 1) * 8);
    for (let k = 0; k <= STRIPS; k++) {
      const y = north + (k / STRIPS) * (south - north);
      const row = (latOf(y) - field.lat0) / field.dlat;
      vertices.set([mercX(west) - this.origin[0], y - this.origin[1], -0.5, row], k * 8);
      vertices.set([mercX(east) - this.origin[0], y - this.origin[1], field.nx - 0.5, row], k * 8 + 4);
    }
    const vao = gl.createVertexArray()!;
    const mesh = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { levels, colors, mesh, vao };
  }

  private ensureTarget(gl: WebGL2RenderingContext, width: number, height: number): void {
    if (this.target?.width === width && this.target.height === height) return;
    this.freeTarget(gl);
    const image = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, image);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const frame = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image, 0);
    this.target = { frame, image, width, height };
  }

  private freeTarget(gl: WebGL2RenderingContext): void {
    if (!this.target) return;
    gl.deleteFramebuffer(this.target.frame);
    gl.deleteTexture(this.target.image);
    this.target = null;
  }

  private drop(sheet: Sheet): void {
    if (sheet.gpu) this.garbage.push(sheet.gpu);
    sheet.gpu = null;
  }

  private sweep(gl: WebGL2RenderingContext): void {
    for (const { levels, colors, mesh, vao } of this.garbage.splice(0)) {
      [...levels, colors].forEach((t) => gl.deleteTexture(t));
      gl.deleteBuffer(mesh);
      gl.deleteVertexArray(vao);
    }
  }
}
