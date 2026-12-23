import type { CustomLayerInterface, CustomRenderMethodInput, Map as GlMap } from 'maplibre-gl';
import type { Field } from '../contract';
import { clamp, latOf, mercX, mercY } from './geodesy';
import { buildProgram, shifted, type Program } from './gl';
import type { Rasters } from './raster';

/** Posiciones guardadas por partícula y segundos entre una y la siguiente. */
const SLOTS = 26;
const STEP = 0.06;
/** Las posiciones van en una textura de COLUMNS de ancho, con ROWS filas por ranura. */
const COLUMNS = 1024;
const ROWS = 5;
const CAPACITY = COLUMNS * ROWS;
const DEAD = -1;

/*
 * Una cinta por partícula, sin atributos: cada vértice deduce de su número qué punto del historial le toca. Donde el historial
 * cambia de vida el ancho cae a cero, y así el salto entre una vida y la siguiente no pinta nada.
 */
const VERTEX = `
precision highp float;
precision highp sampler2D;
uniform sampler2D u_points;
uniform mat4 u_matrix;
uniform vec2 u_half;
uniform int u_head;
uniform float u_phase;
uniform float u_width;
uniform float u_ratio;
out float v_side;
out float v_reach;
out float v_alpha;

const int SLOTS = ${SLOTS};

vec4 point(int particle, int back) {
  int slot = (u_head - back + SLOTS) % SLOTS;
  return texelFetch(u_points, ivec2(particle % ${COLUMNS}, slot * ${ROWS} + particle / ${COLUMNS}), 0);
}
vec2 pixel(vec4 p) {
  vec4 clip = u_matrix * vec4(p.xy, 0.0, 1.0);
  return clip.xy / clip.w * u_half;
}
vec2 heading(vec2 d) {
  float l = length(d);
  return l > 1e-3 ? d / l : vec2(0.0);
}

void main() {
  int particle = gl_VertexID / (2 * SLOTS);
  int back = (gl_VertexID / 2) % SLOTS;
  float side = (gl_VertexID & 1) == 1 ? 1.0 : -1.0;
  vec4 self = point(particle, back);
  vec4 older = back < SLOTS - 1 ? point(particle, back + 1) : self;
  vec4 newer = back > 0 ? point(particle, back - 1) : self;
  bool whole = self.z >= 0.0 && older.z == self.z && newer.z == self.z;
  vec2 at = pixel(self);
  vec2 along = heading(heading(pixel(newer) - at) + heading(at - pixel(older)));
  float age = back == 0 ? 0.0 : (float(back) - 1.0 + u_phase) / float(SLOTS - 2);
  float fade = clamp(1.0 - age, 0.0, 1.0);
  float core = 0.5 * u_width * mix(0.5, 1.0, fade);
  float reach = whole ? core + 1.1 * u_ratio + 0.5 : 0.0;
  at += vec2(-along.y, along.x) * side * reach;
  gl_Position = vec4(at / u_half, 0.0, 1.0);
  v_side = side * reach;
  v_reach = core;
  v_alpha = whole ? pow(fade, 1.6) * self.w : 0.0;
}`;

/* Trazo casi blanco con un filo oscuro muy tenue: sobre las paletas claras se lee por el filo, sobre las oscuras por el centro. */
const FRAGMENT = `
precision highp float;
in float v_side;
in float v_reach;
in float v_alpha;
uniform float u_ratio;
out vec4 color;
void main() {
  float d = abs(v_side);
  float core = v_alpha * clamp(v_reach - d + 0.5, 0.0, 1.0);
  float edge = 0.42 * v_alpha * clamp((v_reach + 1.1 * u_ratio - d) / (1.1 * u_ratio), 0.0, 1.0);
  color = vec4(vec3(0.97, 1.0, 0.95) * core, core + edge * (1.0 - core));
}`;

/** Largo relativo de las estelas: de lejos, más cortas para que no crucen un remolino entero. */
const stretch = (zoom: number): number => clamp(0.5 + (zoom - 3.5) * 0.16, 0.5, 1.15);

const wrap = (v: number, lo: number, hi: number): number => (v < lo || v > hi ? lo + ((((v - lo) % (hi - lo)) + hi - lo) % (hi - lo)) : v);

/** Corriente lista para muestrear en mercator. */
class Stream {
  readonly west: number;
  readonly east: number;
  readonly north: number;
  readonly south: number;
  private readonly u = new Float32Array(256);
  private readonly v = new Float32Array(256);
  private readonly rows = new Float32Array(1025);
  private readonly nx: number;
  private readonly ny: number;
  /** resultado de la última llamada a at() */
  vx = 0;
  vy = 0;

  constructor(
    field: Field,
    private readonly data: Uint8Array,
  ) {
    this.nx = field.nx;
    this.ny = field.ny;
    this.west = mercX(field.lon0 - field.dlon / 2);
    this.east = mercX(field.lon0 + (field.nx - 0.5) * field.dlon);
    this.north = mercY(field.lat0 - field.dlat / 2);
    this.south = mercY(field.lat0 + (field.ny - 0.5) * field.dlat);
    for (let i = 0; i <= 1024; i++) {
      this.rows[i] = (latOf(this.north + (i / 1024) * (this.south - this.north)) - field.lat0) / field.dlat;
    }
    for (const [name, table] of [['u', this.u], ['v', this.v]] as const) {
      const band = field.bands.find((b) => b.name === name)!;
      for (let q = 0; q < 256; q++) table[q] = band.min + ((q - 1) / 254) * (band.max - band.min);
    }
  }

  /** Deja la velocidad en vx y vy. Falso si la celda más cercana no tiene dato. */
  at(x: number, y: number): boolean {
    const col = ((x - this.west) / (this.east - this.west)) * this.nx - 0.5;
    const k = ((y - this.north) / (this.south - this.north)) * 1024;
    if (!(col >= -0.5 && col < this.nx - 0.5 && k >= 0 && k < 1024)) return false;
    const n = k | 0;
    const row = this.rows[n] + (k - n) * (this.rows[n + 1] - this.rows[n]);
    const i = Math.floor(col);
    const j = Math.floor(row);
    const fx = col - i;
    const fy = row - j;
    if (!this.data[2 * this.cell(fx < 0.5 ? i : i + 1, fy < 0.5 ? j : j + 1)]) return false;
    let su = 0;
    let sv = 0;
    let weight = 0;
    for (let c = 0; c < 4; c++) {
      const q = 2 * this.cell(i + (c & 1), j + (c >> 1));
      if (!this.data[q]) continue;
      const w = (c & 1 ? fx : 1 - fx) * (c >> 1 ? fy : 1 - fy);
      su += w * this.u[this.data[q]];
      sv += w * this.v[this.data[q + 1]];
      weight += w;
    }
    this.vx = su / weight;
    this.vy = sv / weight;
    return weight > 0;
  }

  private cell(i: number, j: number): number {
    return clamp(j, 0, this.ny - 1) * this.nx + clamp(i, 0, this.nx - 1);
  }
}

interface View {
  west: number;
  east: number;
  north: number;
  south: number;
  /** unidades mercator por px CSS */
  px: number;
  area: number;
  zoom: number;
}

/**
 * Estelas de corriente. Cada partícula guarda sus últimas posiciones en mercator en una cola circular que vive en la placa:
 * por cuadro solo se sube la más nueva y las estelas quedan pegadas al mapa aunque se mueva.
 */
export class FlowLayer implements CustomLayerInterface {
  readonly id = 'flow';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;

  private map: GlMap | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: Program | null = null;
  private points: WebGLTexture | null = null;
  private indices: WebGLBuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;

  private field: Field | null = null;
  private stream: Stream | null = null;
  private readonly origin: [number, number];

  private readonly x = new Float64Array(CAPACITY);
  private readonly y = new Float64Array(CAPACITY);
  private readonly left = new Float32Array(CAPACITY).fill(0);
  private readonly life = new Int16Array(CAPACITY).fill(DEAD);
  private readonly glow = new Float32Array(CAPACITY);
  /** x, y, vida a la que pertenece el punto, intensidad */
  private readonly slot = new Float32Array(CAPACITY * 4);
  private head = 0;
  private phase = 0;
  private count = 0;
  private target = 0;
  private births = 0;
  /** segundos desde que sobran partículas al final de la lista */
  private surplus = 0;

  private last = 0;
  /** encuadre del último recuento */
  private view: View | null = null;
  private scale = 0;
  private pace = 16;
  private slow = 0;
  private fluid = 0;
  private quality = 1;
  private ceiling = 1;

  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  private stale = true;
  private blank = true;
  private readonly wake = (): void => {
    if (!document.hidden && this.stream) this.map?.triggerRepaint();
  };
  private readonly restart = (): void => {
    this.reset();
    this.wake();
  };
  private readonly settle = (): void => {
    this.stale = true;
    this.wake();
  };

  constructor(
    private readonly rasters: Rasters,
    region: [number, number, number, number],
  ) {
    this.origin = [(mercX(region[0]) + mercX(region[2])) / 2, (mercY(region[1]) + mercY(region[3])) / 2];
  }

  show(field: Field | null): void {
    if (field === this.field) return;
    const first = !this.stream;
    this.field = field;
    this.load();
    if (first) this.reset();
    this.settle();
    if (!this.stream) this.map?.triggerRepaint();
  }

  refresh(): void {
    this.load();
    this.settle();
  }

  private load(): void {
    const raster = this.field && this.rasters.get(this.field, 'speed');
    this.stream = raster ? new Stream(this.field!, raster.levels[0].data) : null;
    this.view = null;
  }

  onAdd(map: GlMap, context: WebGLRenderingContext | WebGL2RenderingContext): void {
    const gl = context as WebGL2RenderingContext;
    this.map = map;
    this.gl = gl;
    this.program = buildProgram(gl, VERTEX, FRAGMENT);
    this.points = null;
    this.reset();
    map.on('moveend', this.settle);
    document.addEventListener('visibilitychange', this.wake);
    this.calm.addEventListener('change', this.restart);
  }

  onRemove(map: GlMap): void {
    map.off('moveend', this.settle);
    document.removeEventListener('visibilitychange', this.wake);
    this.calm.removeEventListener('change', this.restart);
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      gl.deleteTexture(this.points);
      gl.deleteBuffer(this.indices);
      gl.deleteVertexArray(this.vao);
      if (this.program) gl.deleteProgram(this.program.id);
    }
    this.map = null;
    this.gl = null;
    this.program = null;
  }

  render(context: WebGLRenderingContext | WebGL2RenderingContext, { defaultProjectionData }: CustomRenderMethodInput): void {
    const gl = context as WebGL2RenderingContext;
    if (!this.map || !this.program || !this.stream) return;
    gl.activeTexture(gl.TEXTURE0);
    if (!this.points) this.allocate(gl);
    gl.bindTexture(gl.TEXTURE_2D, this.points);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (this.blank) {
      const all = new Float32Array(CAPACITY * SLOTS * 4).fill(DEAD);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, COLUMNS, ROWS * SLOTS, gl.RGBA, gl.FLOAT, all);
      this.blank = false;
    }
    if (this.calm.matches) this.still(gl);
    else this.advance(gl);
    if (this.count) this.draw(gl, defaultProjectionData.mainMatrix);
    if (!this.calm.matches && !document.hidden) this.map.triggerRepaint();
  }

  private allocate(gl: WebGL2RenderingContext): void {
    this.points = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.points);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, COLUMNS, ROWS * SLOTS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const quads = new Uint32Array(CAPACITY * (SLOTS - 1) * 6);
    let k = 0;
    for (let i = 0; i < CAPACITY; i++) {
      for (let s = 0; s < SLOTS - 1; s++) {
        const v = (i * SLOTS + s) * 2;
        for (const corner of [v, v + 1, v + 2, v + 2, v + 1, v + 3]) quads[k++] = corner;
      }
    }
    this.vao = gl.createVertexArray();
    this.indices = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quads, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  private reset(): void {
    this.life.fill(DEAD);
    this.count = 0;
    this.phase = 0;
    this.head = 0;
    this.last = 0;
    this.view = null;
    this.stale = true;
    this.blank = true;
  }

  private look(): View {
    const map = this.map!;
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    const px = 1 / (512 * 2 ** map.getZoom());
    const a = map.unproject([0, 0]);
    const b = map.unproject([width, height]);
    const s = this.stream!;
    const west = Math.max(s.west, mercX(a.lng));
    const east = Math.min(s.east, mercX(b.lng));
    const north = Math.max(s.north, mercY(a.lat));
    const south = Math.min(s.south, mercY(b.lat));
    const area = Math.max(0, east - west) * Math.max(0, south - north);
    return { west, east, north, south, px, area: area / (px * px), zoom: map.getZoom() };
  }

  /** Cuántas partículas corresponden al agua visible. */
  private census(view: View): number {
    if (!view.area) return 0;
    let water = 0;
    for (let k = 0; k < 400; k++) {
      const x = view.west + (((k % 20) + 0.5) / 20) * (view.east - view.west);
      const y = view.north + ((Math.floor(k / 20) + 0.5) / 20) * (view.south - view.north);
      if (this.stream!.at(x, y)) water++;
    }
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    // De cerca las estelas son más largas: con menos alcanza para cubrir lo mismo sin tapar el campo.
    const room = (small ? 380 : 330) * stretch(view.zoom) ** 1.3;
    return Math.min(CAPACITY, Math.round((view.area * (water / 400) * this.quality) / room));
  }

  /** Rapidez en pantalla, en px/s. La potencia levanta las corrientes flojas de plataforma sin que el talud se dispare. */
  private rate(speed: number, zoom: number): number {
    return 66 * stretch(zoom) * (Math.min(speed, 2.5) / 0.5) ** 0.62;
  }

  private spawn(i: number, view: View, x?: number, y?: number): boolean {
    for (let k = 0; k < 8; k++) {
      x ??= view.west + Math.random() * (view.east - view.west);
      y ??= view.north + Math.random() * (view.south - view.north);
      if (!this.stream!.at(x, y)) {
        x = y = undefined;
        continue;
      }
      this.x[i] = x;
      this.y[i] = y;
      this.left[i] = 2.5 + Math.random() * 4;
      this.life[i] = this.births = (this.births + 1) % 32000;
      return true;
    }
    return false;
  }

  private move(i: number, dt: number, view: View): boolean {
    const s = this.stream!;
    if (!s.at(this.x[i], this.y[i])) return false;
    let speed = Math.hypot(s.vx, s.vy);
    let k = speed > 1e-4 ? (this.rate(speed, view.zoom) / speed) * view.px * dt : 0;
    if (!s.at(this.x[i] + 0.5 * k * s.vx, this.y[i] - 0.5 * k * s.vy)) return false;
    speed = Math.hypot(s.vx, s.vy);
    k = speed > 1e-4 ? (this.rate(speed, view.zoom) / speed) * view.px * dt : 0;
    this.x[i] += k * s.vx;
    this.y[i] -= k * s.vy;
    this.glow[i] = clamp(0.42 + 1.1 * speed, 0.42, 0.95);
    return true;
  }

  private store(gl: WebGL2RenderingContext): void {
    const { slot, x, y, life, glow } = this;
    for (let i = 0; i < this.count; i++) {
      const at = i * 4;
      slot[at] = x[i] - this.origin[0];
      slot[at + 1] = y[i] - this.origin[1];
      slot[at + 2] = life[i];
      slot[at + 3] = glow[i];
    }
    const rows = Math.ceil(this.count / COLUMNS);
    if (rows) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.head * ROWS, COLUMNS, rows, gl.RGBA, gl.FLOAT, slot);
  }

  private advance(gl: WebGL2RenderingContext): void {
    const now = performance.now();
    const gap = this.last ? now - this.last : 16;
    this.last = now;
    const dt = clamp(gap, 1, 50) / 1000;
    this.watch(gap);

    const view = this.look();
    const old = this.view;
    if (!old || this.stale || Math.abs(old.zoom - view.zoom) > 0.2) {
      this.target = this.census(view);
      // Al alejarse, el centro queda apretado y los bordes vacíos: una parte se muda enseguida.
      if (old && view.area && old.zoom > view.zoom + 0.02) {
        const spare = 1 - 4 ** (view.zoom - old.zoom);
        for (let i = 0; i < this.count; i++) if (Math.random() < spare) this.left[i] = Math.min(this.left[i], Math.random() * 0.5);
      }
      this.view = view;
      this.stale = false;
    }

    const { left, life } = this;
    const fresh = !this.count;
    const zooming = view.px !== this.scale;
    this.scale = view.px;
    this.count = Math.max(this.count, this.target);
    let used = this.target;
    for (let i = 0; i < this.count; i++) {
      let x: number | undefined;
      let y: number | undefined;
      if (life[i] !== DEAD) {
        left[i] -= dt;
        x = wrap(this.x[i], view.west, view.east);
        y = wrap(this.y[i], view.north, view.south);
        const inside = x === this.x[i] && y === this.y[i];
        if (left[i] > 0 && inside && this.move(i, dt, view)) {
          used = Math.max(used, i + 1);
          continue;
        }
        // La que sale por un borde entra por el opuesto y así, al arrastrar el mapa, la densidad sigue pareja.
        // Con zoom no sirve: se amontonarían contra los bordes.
        if (inside || zooming) x = y = undefined;
        life[i] = DEAD;
      }
      if (i < this.target && this.spawn(i, view, x, y) && fresh) left[i] *= Math.random();
    }
    this.surplus = this.count > used ? this.surplus + dt : 0;
    if (this.surplus > (SLOTS + 1) * STEP) this.count = used;

    this.phase += dt / STEP;
    // La cabeza se escribe en cada cuadro; al cumplirse el paso queda fija y la siguiente ranura toma su lugar.
    this.store(gl);
    if (this.phase >= 1) {
      this.phase %= 1;
      this.head = (this.head + 1) % SLOTS;
      this.store(gl);
    }
  }

  /** Sin animación: trazos parejos sobre una grilla con algo de azar, recalculados al terminar cada movimiento. */
  private still(gl: WebGL2RenderingContext): void {
    if (!this.stale) return;
    this.stale = false;
    const view = this.look();
    const pitch = 30 * view.px;
    let n = 0;
    for (let row = Math.floor(view.north / pitch); row * pitch < view.south; row++) {
      for (let col = Math.floor(view.west / pitch); col * pitch < view.east && n < CAPACITY; col++) {
        const jitter = (k: number) => {
          const s = Math.sin(row * 127.1 + col * 311.7 + k * 74.7) * 43758.5453;
          return s - Math.floor(s);
        };
        this.x[n] = (col + jitter(1)) * pitch;
        this.y[n] = (row + jitter(2)) * pitch;
        if (this.stream!.at(this.x[n], this.y[n])) this.life[n++] = 0;
      }
    }
    this.count = n;
    this.phase = 0;
    for (this.head = 0; this.head < SLOTS; this.head++) {
      for (let i = 0; i < n; i++) if (this.life[i] !== DEAD && !this.move(i, STEP * 0.8, view)) this.life[i] = DEAD;
      this.store(gl);
    }
    this.head = SLOTS - 1;
  }

  /** Menos partículas si el equipo no llega; se recuperan de a poco, sin volver al nivel que ya falló. */
  private watch(gap: number): void {
    if (gap > 250) return;
    this.pace += 0.08 * (gap - this.pace);
    this.slow = this.pace > 20 ? this.slow + gap : 0;
    this.fluid = this.pace < 17.5 ? this.fluid + gap : 0;
    if (this.slow > 1500 && this.quality > 0.35) {
      this.quality = Math.max(0.35, this.quality * 0.78);
      this.ceiling = this.quality;
      this.slow = 0;
      this.stale = true;
    } else if (this.fluid > 8000 && this.quality < Math.min(1, this.ceiling * 1.25)) {
      this.quality = Math.min(1, this.quality * 1.12);
      this.fluid = 0;
      this.stale = true;
    }
  }

  private draw(gl: WebGL2RenderingContext, matrix: ArrayLike<number>): void {
    const { id, uniform } = this.program!;
    const ratio = this.map!.getPixelRatio();
    gl.useProgram(id);
    gl.uniformMatrix4fv(uniform('u_matrix'), false, shifted(matrix, ...this.origin));
    gl.uniform2f(uniform('u_half'), gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2);
    gl.uniform1f(uniform('u_width'), 1.45 * ratio);
    gl.uniform1f(uniform('u_ratio'), ratio);
    gl.uniform1i(uniform('u_points'), 0);
    gl.uniform1i(uniform('u_head'), this.head);
    gl.uniform1f(uniform('u_phase'), this.phase);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.count * (SLOTS - 1) * 6, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }
}
