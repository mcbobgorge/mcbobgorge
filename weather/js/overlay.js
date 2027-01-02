// Paints the weather onto the map, beneath the coastlines and names, in separate brush strokes. The graphics
// chip does all the work: for every pixel it finds the stroke on top, looks up the true value at the centre of
// that stroke, and gives the whole stroke the colour the legend has for it. Strokes lie along the wind, or
// along the lines of equal temperature. Rain falls in streaks, snow lies in dabs, clouds are round.

import { addTiles, dice } from './brush.js';
import { FIRST_LINE } from './mapstyle.js';
import { LAYERS } from './scales.js';

const WIND = 0, CONTOUR = 1, FALL = 2, PUFF = 3, PHOTO = 4;
const HOW = { wind: WIND, gust: CONTOUR, temp: CONTOUR, waves: CONTOUR, smoke: CONTOUR, rain: FALL, radar: FALL, cloud: PUFF, satellite: PHOTO };

const NUMBERS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D now, next;
uniform vec2 cells, grid, unpack;
uniform vec4 scale; // lowest value, steps per unit, and the rows of the ramp and of the one for snow
uniform float mixing;
uniform int kind;
const float NONE = -1e6;
ivec2 cellAt(vec2 p) { return ivec2(clamp(p * cells, vec2(0.), cells - 1.)); }
bool missing(float v) { return (floatBitsToUint(v) & 0x7fffffffu) > 0x7f800000u; }
float value(vec2 p) {
  ivec2 c = cellAt(p);
  float v = texelFetch(now, c, 0).r;
  if (missing(v)) return NONE;
  if (mixing > 0.) { float w = texelFetch(next, c, 0).r; if (missing(w)) return NONE; v += (w - v) * mixing; }
  return v * unpack.x + unpack.y;
}`;

const VERTEX = `${NUMBERS}
uniform mat4 matrix; uniform vec4 box; uniform float world;
in vec2 corner; out vec2 at, lie;
float smoothed(vec2 p) {
  vec2 q = p * cells - .5, f = fract(q), o = (floor(q) + .5) / cells, e = 1. / cells;
  return mix(mix(value(o), value(o + vec2(e.x, 0.)), f.x), mix(value(o + vec2(0., e.y)), value(o + e), f.x), f.y);
}
void main() {
  at = corner; lie = vec2(1., 0.);
  if (kind == ${CONTOUR}) { // across the slope, the way a contour line runs; where it is level, all strokes lean the same way
    vec2 e = 9. / grid, level = vec2(.86, -.5);
    vec2 g = vec2(smoothed(at + vec2(e.x, 0.)) - smoothed(at - vec2(e.x, 0.)), smoothed(at + vec2(0., e.y)) - smoothed(at - vec2(0., e.y))) * scale.y;
    vec2 d = length(g) > 2. ? level : vec2(-g.y, g.x); // more than the whole scale: next to a place without numbers
    d = normalize(dot(d, level) < 0. ? level * .004 - d : level * .004 + d);
    lie = vec2(d.x * d.x - d.y * d.y, 2. * d.x * d.y); // twice the angle: a stroke has no front end, and this way neighbours can be averaged
  }
  gl_Position = matrix * vec4(mix(box.xy, box.zw, corner) + vec2(world, 0.), 0., 1.);
}`;

const FRAGMENT = `${NUMBERS}
in vec2 at, lie; out vec4 ink;
uniform sampler2D east, east2, north, north2, flakes, ramps, chance, photo;
uniform vec2 start, shape, lean;
uniform ivec2 first;
uniform float pixel;
vec4 colour(float v, float tone, float row) {
  float n = (v - scale.x) * scale.y * (1. + tone * lean.x) + tone * lean.y;
  return texelFetch(ramps, ivec2(clamp(n, 0., 1.) * 1023., row), 0);
}
vec2 way(float v, bool snow) {
  if (kind == ${WIND}) {
    ivec2 c = cellAt(at);
    vec2 d = vec2(texelFetch(east, c, 0).r, texelFetch(north, c, 0).r);
    if (mixing > 0.) d = mix(d, vec2(texelFetch(east2, c, 0).r, texelFetch(north2, c, 0).r), mixing);
    float l = length(d);
    return l > .05 ? vec2(d.x, -d.y) / l : vec2(1., 0.);
  }
  if (kind == ${FALL}) return normalize(vec2(-.3, 1.));
  if (kind == ${CONTOUR}) { vec2 l = normalize(lie); return normalize(l.x > -.5 ? vec2(1. + l.x, l.y) : vec2(l.y, 1. - l.x)); } // half the angle again
  return normalize(vec2(1., -.22));
}
vec3 sky(vec3 photo) { // from blue nights through lavender to clouds in cream, and the ground keeps its own hue
  float l = dot(photo, vec3(.3, .59, .11));
  vec3 c = mix(mix(vec3(.04, .06, .24), vec3(.15, .27, .72), l / .3), vec3(.57, .54, .9), smoothstep(.26, .52, l));
  c = mix(mix(c, vec3(.97, .8, .78), smoothstep(.5, .72, l)), vec3(1., .97, .88), smoothstep(.68, .9, l));
  return clamp(c + (photo - l) * 1.7, 0., 1.);
}
void main() {
  float here = kind == ${PHOTO} ? 0. : value(at);
  bool snow = scale.w >= 0. && texelFetch(flakes, cellAt(at), 0).r > .5;
  vec2 g = at * grid + start, home = floor(g), d = way(here, snow), side = vec2(-d.y, d.x);
  float top = -1., tone = 0., edge = 0., reach = shape.x;
  vec2 centre = at;
  if (kind == ${WIND}) reach *= .45 + .75 * smoothstep(0., .22, (here - scale.x) * scale.y);
  if (snow) reach = 0.;
  float broad = snow ? .36 : shape.y;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = home + vec2(i, j);
    vec4 r = texelFetch(chance, (ivec2(c) + first) & 63, 0);
    vec2 o = c + .5 + (r.xy - .5) * .9, q = g - o;
    float along = max(abs(dot(q, d)) - reach * (.7 + .3 * r.z), 0.), off = length(vec2(along, dot(q, side))) - broad * (.8 + .3 * r.x);
    if (off < 0. && r.w > top) { top = r.w; centre = (o - start) / grid; tone = r.z * 2. - 1.; edge = -off; }
  }
  bool under = top < 0.;
  if (kind == ${PHOTO}) {
    vec3 p = texture(photo, at).rgb, s = texture(photo, centre).rgb;
    vec3 c = under ? sky(p) * vec3(.66, .58, .8) : sky(s) * (1. + tone * .15);
    ink = vec4(mix(c * .8, c, under ? 1. : smoothstep(0., pixel * 1.3, edge)), 1.);
    return;
  }
  float v = under ? here : value(centre);
  if (v == NONE) { v = here; under = true; }
  if (v == NONE) { ink = vec4(0.); return; }
  float row = snow ? scale.w : scale.z;
  vec4 c = colour(v, under ? -.6 : tone, row);
  if (under) c = vec4(c.rgb * (kind == ${PUFF} ? vec3(.6, .55, .78) : vec3(.62)), c.a * (kind == ${FALL} ? .62 : 1.));
  else c.rgb *= mix(.66, 1., smoothstep(0., pixel * 1.3, edge)) * (1. + tone * .13);
  ink = vec4(min(c.rgb, 1.) * c.a, c.a);
}`;

// A finished picture, moved along with the map.
const SLIDE = `#version 300 es
uniform vec4 from, to; in vec2 corner; out vec2 at;
void main() { at = mix(from.xy, from.zw, corner); gl_Position = vec4(mix(to.xy, to.zw, corner), 0., 1.); }`;
const COPY = `#version 300 es
precision highp float; uniform sampler2D sheet; in vec2 at; out vec4 ink;
void main() { ink = texture(sheet, at); }`;

const NET = 96; // the contour strokes get their direction at the knots of a net of this many meshes each way

const RAMPS = [...new Set(Object.values(LAYERS).flatMap(({ ramp, snow }) => [ramp, snow]))].filter(Boolean);

/** Hand the painter's two programs to the compiler of the graphics chip. That works beside the page, so this comes early and the question for the result late. */
const compile = (gl) => [[VERTEX, FRAGMENT], [SLIDE, COPY]].map((code) => {
  const program = gl.createProgram();
  code.forEach((text, i) => {
    const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  });
  gl.bindAttribLocation(program, 0, 'corner');
  gl.linkProgram(program);
  return program;
});

class Painter {
  constructor(gl, programs) {
    this.gl = gl;
    this.beside = gl.getExtension('KHR_parallel_shader_compile');
    [this.brush, this.slide] = programs.map((program) => ({ program, at: null }));
    this.quad = this.shape([0, 0, 1, 0, 0, 1, 1, 1], [0, 1, 2, 2, 1, 3]);
    this.sheets = []; // see `prepare`
    this.kept = new Map(); // numbers -> the texture that holds them
    const table = new Uint32Array(1024 * RAMPS.length);
    RAMPS.forEach((ramp, i) => table.set(ramp.table, 1024 * i));
    this.ramps = this.texture(1024, RAMPS.length, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(table.buffer));
    const roll = dice(4), chance = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < chance.length; i++) chance[i] = roll() * 256;
    this.chance = this.texture(64, 64, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, chance);
  }

  /** Is this program compiled? Without this question the page would stand still until it is. */
  able(tool) {
    const { gl, beside } = this, { program } = tool;
    if (tool.at) return true;
    if (gl.isContextLost() || (beside && !gl.getProgramParameter(program, beside.COMPLETION_STATUS_KHR))) return false;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || gl.getAttachedShaders(program).map((s) => gl.getShaderInfoLog(s)).join(' '));
    tool.at = {};
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const { name } = gl.getActiveUniform(program, i); tool.at[name] = gl.getUniformLocation(program, name); }
    return true;
  }

  /** The net for the contour strokes, made when the first such layer is shown. */
  get net() {
    if (!this.mesh) {
      const knots = [], meshes = [], row = NET + 1;
      for (let y = 0; y <= NET; y++) for (let x = 0; x <= NET; x++) {
        knots.push(x / NET, y / NET);
        if (x < NET && y < NET) { const k = y * row + x; meshes.push(k, k + 1, k + row, k + row, k + 1, k + row + 1); }
      }
      this.mesh = this.shape(knots, meshes);
    }
    return this.mesh;
  }

  shape(corners, triangles) {
    const { gl } = this, points = gl.createVertexArray();
    gl.bindVertexArray(points);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(triangles), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { points, n: triangles.length };
  }

  draw({ points, n }) {
    const { gl } = this;
    gl.bindVertexArray(points);
    gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  texture(w, h, inside, format, type, data, smooth = false) {
    const { gl } = this, texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [what, how] of [[gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, what, how);
    gl.texImage2D(gl.TEXTURE_2D, 0, inside, w, h, 0, format, type, data);
    return texture;
  }

  /** The texture that holds `numbers`. The last few are kept, so that going back an hour costs nothing. */
  hold(numbers, w, h) {
    const { gl, kept } = this, had = kept.get(numbers);
    if (had) { kept.delete(numbers); kept.set(numbers, had); return had; }
    const bytes = numbers instanceof Uint8Array, old = kept.size >= 16 ? kept.entries().next().value : null;
    let entry;
    if (old && old[1].w === w && old[1].h === h && old[1].bytes === bytes) { // write over the one that was used longest ago
      entry = old[1];
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, bytes ? gl.UNSIGNED_BYTE : gl.FLOAT, numbers);
    } else {
      if (old) gl.deleteTexture(old[1].texture);
      entry = { w, h, bytes, texture: bytes ? this.texture(w, h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, numbers) : this.texture(w, h, gl.R32F, gl.RED, gl.FLOAT, numbers) };
    }
    if (old) kept.delete(old[0]);
    kept.set(numbers, entry);
    return entry;
  }

  /** Get everything ready to paint `scene` with `matrix` from `box` to where it goes, with strokes `fine` pixels long. */
  dip(scene, matrix, box, fine) {
    const { gl, brush: { program, at } } = this, { view, w, h, layer, level, a, b, f = 0, codes, photo, stroke } = scene, kind = HOW[layer], { ramp, snow, lean: [share, amount] = [0, 0] } = LAYERS[layer];
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.useProgram(program);
    let unit = 0;
    const put = (name, texture) => { if (!at[name]) return; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(at[name], unit++); };
    gl.activeTexture(gl.TEXTURE0);
    const empty = this.ramps, tex = (numbers) => (numbers ? this.hold(numbers, w, h).texture : empty);
    if (photo && scene.photo !== this.photoOf) {
      if (this.photo) gl.deleteTexture(this.photo);
      this.photo = this.texture(photo.width, photo.height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, true);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, photo);
      this.photoOf = photo;
    }
    const held = [a?.value ?? codes, b?.value, a?.u, b?.u, a?.v, b?.v, a?.snow && (b?.snow && f > 0.5 ? b.snow : a.snow)].map(tex); // all uploads first: they use the first unit
    ['now', 'next', 'east', 'east2', 'north', 'north2', 'flakes'].forEach((name, i) => put(name, held[i]));
    put('ramps', this.ramps); put('chance', this.chance); put('photo', this.photo ?? empty);
    const world = 512 * 2 ** view.zoom / stroke, sx = view.x0 * world, sy = view.y0 * world;
    gl.uniformMatrix4fv(at.matrix, false, matrix);
    gl.uniform4f(at.box, ...box);
    gl.uniform1f(at.world, 0);
    gl.uniform2f(at.cells, w, h);
    gl.uniform2f(at.grid, (view.x1 - view.x0) * world, (view.y1 - view.y0) * world);
    gl.uniform2f(at.start, sx - Math.floor(sx), sy - Math.floor(sy));
    gl.uniform2i(at.first, Math.floor(sx) & 63, Math.floor(sy) & 63);
    gl.uniform2f(at.shape, ...({ [FALL]: [0.9, 0.2], [PUFF]: [0.42, 0.42], [PHOTO]: [0.75, 0.3] }[kind] ?? [0.95, 0.27]));
    gl.uniform1f(at.pixel, 1 / fine);
    gl.uniform1f(at.mixing, b ? f : 0);
    gl.uniform1i(at.kind, kind);
    if (ramp) {
      const steps = ramp.scale / 1023;
      gl.uniform4f(at.scale, ramp.min, steps, RAMPS.indexOf(ramp), a?.snow ? RAMPS.indexOf(snow) : -1);
      gl.uniform2f(at.lean, share, amount * steps * (level ? 2.6 : 1));
      gl.uniform2f(at.unpack, codes ? 127.5 : 1, codes ? -0.5 : 0); // radar comes in half steps, plus one
    }
    return kind === CONTOUR ? this.net : this.quad;
  }

  /** Where `view` is on the screen, in its pixels: once, or more than once when the map is zoomed out so far that the world repeats. */
  spots({ x0, x1, y0, y1 }, m) {
    const { drawingBufferWidth: w, drawingBufferHeight: h } = this.gl, kx = m[0] / m[15] * w / 2, ky = -m[5] / m[15] * h / 2;
    const left = (m[12] / m[15] + 1) * w / 2 + x0 * kx, top = (1 - m[13] / m[15]) * h / 2 + y0 * ky, wide = (x1 - x0) * kx, high = (y1 - y0) * ky;
    return [-1, 0, 1].map((turn) => ({ turn, left: left + turn * kx, top, wide, high })).filter((s) => s.left < w && s.left + wide > 0);
  }

  /**
   * Before the map draws: if this picture was on the screen already, only the map moves. Then the strokes need
   * not be painted again for every step: they go onto a sheet that slides and stretches along with the map, and
   * get only the strip added that comes into view. When the map rests, the sheet is painted anew to fit its pixels.
   * Pictures `in a rush`, one after the other, are painted a little coarser, on a sheet of their own.
   */
  prepare(scene, matrix, moving) {
    this.ready = null;
    const rush = scene?.rush ? Math.min(1, 1.34 / devicePixelRatio) : 1, pile = rush < 1 ? 1 : 0;
    if (!scene || (scene !== this.last && !pile) || !this.able(this.brush) || !this.able(this.slide)) return;
    const spots = this.spots(scene.view, matrix), { gl } = this, { drawingBufferWidth: w, drawingBufferHeight: h } = gl, [spot] = spots;
    if (spots.length !== 1) return;
    const shown = (s) => { // the part of the sheet that can be seen
      const kx = s.wide / spot.wide, ky = s.high / spot.high;
      return [s.x + Math.max(0, -spot.left) * kx, s.y + Math.max(0, -spot.top) * ky, s.x + Math.min(spot.wide, w - spot.left) * kx, s.y + Math.min(spot.high, h - spot.top) * ky];
    };
    const off = (x) => Math.abs(x - Math.round(x)) > 0.04, W = Math.ceil(w * rush * 1.2), H = Math.ceil(h * rush * 1.2);
    let sheet = this.sheets[pile], see = sheet && shown(sheet);
    const keep = see && sheet.scene === scene && sheet.w === W && sheet.h === H && see[0] >= 0 && see[1] >= 0 && see[2] <= W && see[3] <= H && spot.wide * rush < sheet.wide * 1.5
      && (moving || pile || !(Math.abs(spot.wide - sheet.wide) > 0.04 || off(spot.left - sheet.x) || off(spot.top - sheet.y)));
    if (!keep) {
      if (sheet?.w !== W || sheet.h !== H) {
        if (sheet) { gl.deleteTexture(sheet.texture); gl.deleteFramebuffer(sheet.frame); }
        sheet = this.sheets[pile] = { w: W, h: H, frame: gl.createFramebuffer(), texture: this.texture(W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, true) };
        gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.frame);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sheet.texture, 0);
      }
      Object.assign(sheet, { scene, done: null, x: spot.left * rush + Math.floor((W - w * rush) / 2), y: spot.top * rush + Math.floor((H - h * rush) / 2), wide: spot.wide * rush, high: spot.high * rush });
      see = shown(sheet);
    }
    const had = sheet.done, want = see.map((v, i) => (i < 2 ? Math.max(0, Math.floor(v / 64) * 64) : Math.min([W, H][i - 2], Math.ceil(v / 64) * 64))), strips = [];
    if (!had) strips.push(sheet.done = want);
    else if (want[0] < had[0] || want[1] < had[1] || want[2] > had[2] || want[3] > had[3]) {
      const [x0, y0, x1, y1] = sheet.done = had.map((v, i) => Math[i < 2 ? 'min' : 'max'](v, want[i]));
      strips.push([x0, y0, had[0], y1], [had[2], y0, x1, y1], [had[0], y0, had[2], had[1]], [had[0], had[3], had[2], y1]);
    }
    if (strips.length) {
      const { x, y, wide, high } = sheet, shape = this.dip(scene, [2 * wide / W, 0, 0, 0, 0, 2 * high / H, 0, 0, 0, 0, 1, 0, 2 * x / W - 1, 2 * y / H - 1, 0, 1], [0, 0, 1, 1], this.fineness(scene, wide));
      gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.frame);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      if (!had) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
      gl.enable(gl.SCISSOR_TEST);
      for (const [x0, y0, x1, y1] of strips) if (x1 > x0 && y1 > y0) { gl.scissor(x0, y0, x1 - x0, y1 - y0); this.draw(shape); }
      gl.disable(gl.SCISSOR_TEST);
    }
    this.ready = { sheet, spot };
  }

  /** How many pixels of the screen one stroke's room takes when the whole scene is `wide` pixels. */
  fineness({ view, stroke }, wide) { return wide / ((view.x1 - view.x0) * 512 * 2 ** view.zoom / stroke); }

  /** Paint `scene`. False while the programs are not compiled yet. */
  paint(scene, matrix) {
    const { gl, ready } = this, { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
    if (!this.able(this.brush)) return false;
    this.last = scene;
    if (ready) { // the sheet will do
      const { sheet, spot } = ready, { program, at } = this.slide, { done: [x0, y0, x1, y1], x, y, wide, high } = sheet, kx = spot.wide / wide, ky = spot.high / high;
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sheet.texture);
      gl.uniform1i(at.sheet, 0);
      gl.uniform4f(at.from, x0 / sheet.w, y0 / sheet.h, x1 / sheet.w, y1 / sheet.h);
      gl.uniform4f(at.to, (spot.left + (x0 - x) * kx) / w * 2 - 1, 1 - (spot.top + (y0 - y) * ky) / h * 2, (spot.left + (x1 - x) * kx) / w * 2 - 1, 1 - (spot.top + (y1 - y) * ky) / h * 2);
      this.draw(this.quad);
      return true;
    }
    const spots = this.spots(scene.view, matrix);
    if (!spots.length) return true;
    const { x0, y0, x1, y1 } = scene.view, shape = this.dip(scene, matrix, [x0, y0, x1, y1], this.fineness(scene, spots[0].wide));
    for (const { turn } of spots) { gl.uniform1f(this.brush.at.world, turn); this.draw(shape); }
    return true;
  }
}

/** One picture pinned to the map. It can be chosen before the map is there. */
export class Overlay {
  scene = null;
  /** Settled when the first picture is on the map. */
  first = new Promise((resolve) => { this.painted = resolve; });

  /** As soon as there is a map, long before it has its style: get the painter's programs compiled. */
  begin(map) { this.programs = compile(map.getCanvas().getContext('webgl2')); }

  /** For every `style.load`: a phone that took the graphics memory of a page in the background gives it back empty, and the map then loads its style anew. */
  attach(map) {
    let painter;
    if (this.map !== map) map.on('moveend', () => map.triggerRepaint()); // at rest the picture is painted anew, to fit the pixels
    this.map = map;
    addTiles(map);
    map.addLayer({
      id: 'weather', type: 'custom',
      onAdd: (_, gl) => { painter = new Painter(gl, this.programs?.every((p) => gl.isProgram(p)) ? this.programs : compile(gl)); this.programs = null; },
      prerender: (_, { defaultProjectionData: { mainMatrix } }) => painter.prepare(this.scene, mainMatrix, map.isMoving()),
      render: (_, { defaultProjectionData: { mainMatrix } }) => {
        if (!this.scene) return;
        if (painter.paint(this.scene, mainMatrix)) this.painted(); else map.triggerRepaint();
      },
    }, FIRST_LINE);
  }

  /** Show `scene`: { view, w, h, layer, stroke } and its numbers: `a`, `b` and `f`, or `codes` (radar), or a `photo`. `rush` says that the next one will follow at once. */
  show(scene) {
    clearTimeout(this.calm);
    if (scene?.rush) this.calm = setTimeout(() => { scene.rush = false; this.map?.triggerRepaint(); }, 250); // unless it was the last
    if (this.scene?.photo !== scene?.photo) this.scene?.photo?.close(); // megabytes each, and a loop shows many
    this.scene = scene;
    this.map?.triggerRepaint();
  }

  clear() { this.show(null); }
}
