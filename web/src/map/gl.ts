export interface Program {
  id: WebGLProgram;
  uniform: (name: string) => WebGLUniformLocation | null;
}

export function buildProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string, attributes: string[] = []): Program {
  const id = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ].map(([type, source]) => {
    const shader = gl.createShader(type as number)!;
    gl.shaderSource(shader, `#version 300 es\n${source as string}`);
    gl.compileShader(shader);
    gl.attachShader(id, shader);
    return shader;
  });
  attributes.forEach((name, i) => gl.bindAttribLocation(id, i, name));
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error([gl.getProgramInfoLog(id), ...shaders.map((s) => gl.getShaderInfoLog(s))].filter(Boolean).join('\n'));
  }
  shaders.forEach((s) => gl.deleteShader(s));
  const known = new Map<string, WebGLUniformLocation | null>();
  return {
    id,
    uniform: (name) => {
      if (!known.has(name)) known.set(name, gl.getUniformLocation(id, name));
      return known.get(name)!;
    },
  };
}

/**
 * Matriz de mercator a clip con el origen corrido a (x, y): con coordenadas chicas
 * los float de 32 bits de la placa alcanzan a zoom alto sin que tiemblen los trazos.
 */
export function shifted(matrix: ArrayLike<number>, x: number, y: number): Float32Array {
  const out = Float32Array.from(matrix);
  for (let k = 0; k < 4; k++) out[12 + k] = matrix[k] * x + matrix[4 + k] * y + matrix[12 + k];
  return out;
}
