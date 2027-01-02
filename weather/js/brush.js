// Textures for the base map, drawn by hand-made chance.

/** Random numbers that come out the same on every visit. */
export function dice(seed) {
  let s = seed;
  return () => { s = Math.imul(s ^ s >>> 15, s | 1); s ^= s + Math.imul(s ^ s >>> 7, s | 61); return ((s ^ s >>> 14) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- textures for the base map

/**
 * A square of `size` screen pixels that repeats without a seam: round strokes on `ground`. `mark` gives one after
 * the other: ink (red, green, blue, strength), half the length, the way it runs, and width. Painted as numbers,
 * because the map waits for this and a canvas to read from takes Chrome 30 ms to set up.
 */
function tile(ground, size, step, seed, mark) {
  const n = size * 2, data = new Uint8ClampedArray(n * n * 4), roll = dice(seed); // two pixels for each on the screen
  for (let i = 0; i < data.length; i += 4) { data[i] = ground[0]; data[i + 1] = ground[1]; data[i + 2] = ground[2]; data[i + 3] = 255; }
  for (let row = 0; row < size; row += step) for (let column = 0; column < size; column += step) {
    const cx = 2 * (column + (roll() - 0.5) * step), cy = 2 * (row + (roll() - 0.5) * step), [[r, g, b, strength = 1], half, way, wide] = mark(roll);
    const long = 2 * half, dx = Math.cos(way), dy = Math.sin(way), w = Math.abs(dx) * long + wide + 1, h = Math.abs(dy) * long + wide + 1;
    for (let y = Math.floor(cy - h); y <= cy + h; y++) for (let x = Math.floor(cx - w); x <= cx + w; x++) {
      const px = x + 0.5 - cx, py = y + 0.5 - cy, along = Math.max(-long, Math.min(long, px * dx + py * dy)), cover = strength * Math.min(1, wide + 0.5 - Math.hypot(px - along * dx, py - along * dy));
      if (cover <= 0) continue;
      const i = 4 * ((y + n) % n * n + (x + n) % n); // what crosses an edge comes in again on the other side
      data[i] += (r - data[i]) * cover; data[i + 1] += (g - data[i + 1]) * cover; data[i + 2] += (b - data[i + 2]) * cover;
    }
  }
  return { width: n, height: n, data };
}

const pick = (list, roll) => list[Math.floor(roll() * list.length)];

const LIGHTS = [[58, 104, 238, 0.85], [58, 104, 238, 0.6], [33, 81, 208, 0.9], [5, 16, 74, 0.7], [214, 72, 96, 0.75], [120, 98, 214, 0.8]];
const FIRES = [[255, 122, 36], [255, 197, 51], [236, 47, 21]], WALL = [[44, 32, 80], [36, 26, 66], [28, 58, 52], [22, 48, 38], [58, 35, 70], [10, 7, 22]];

const TILES = {
  /** The sea: cobalt, with a stipple of lights. */
  sea: () => tile([16, 47, 141], 64, 4, 11, (roll) => [pick(LIGHTS, roll), 0, 0, 0.9 + roll() * 0.7]),
  /** Dry land at night: a black wall in violet and green strokes, with a few lights. */
  land: () => tile([18, 13, 31], 96, 4.6, 23, (roll) => (roll() < 0.03 ? [pick(FIRES, roll), 0, 0, 1.5] : [pick(WALL, roll), 1.2 + roll() * 1.8, 1.45 + (roll() - 0.5) * 0.5, 1.1])),
};

/** Give the map its textures. */
export function addTiles(map) {
  for (const [name, make] of Object.entries(TILES)) if (!map.hasImage(name)) map.addImage(name, make(), { pixelRatio: 2 });
}
