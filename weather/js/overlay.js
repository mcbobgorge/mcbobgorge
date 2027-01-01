import { lonOf, latOf } from './grids.js';
import { FIRST_LINE } from './mapstyle.js';

const corners = ({ x0, x1, y0, y1 }) => {
  const w = lonOf(x0), e = lonOf(x1), n = latOf(y0), s = latOf(y1);
  return [[w, n], [e, n], [e, s], [w, s]];
};

const SOMEWHERE = { x0: 0.4, x1: 0.6, y0: 0.4, y1: 0.6 }; // for as long as there is nothing to see

/** One picture pinned to the map, beneath the coastlines and names. It can be painted before the map is there. */
export class Overlay {
  constructor() {
    this.canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
    this.ctx = this.canvas.getContext('2d');
    this.view = this.source = null;
  }

  attach(map) {
    map.addSource('weather', { type: 'canvas', canvas: this.canvas, animate: false, coordinates: corners(this.view ?? SOMEWHERE) });
    map.addLayer({ id: 'weather', type: 'raster', source: 'weather', paint: { 'raster-fade-duration': 0 } }, FIRST_LINE);
    this.source = map.getSource('weather');
  }

  /** Paint the picture with `fn(ctx)` and show it over `view`. */
  draw(view, w, h, fn) {
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h });
    fn(this.ctx);
    if (this.view !== view) {
      this.view = view;
      this.source?.setCoordinates(corners(view));
    }
    // The map copies a still canvas only when told to: play then pause uploads it once.
    this.source?.play();
    this.source?.pause();
  }

  clear() {
    const { width, height } = this.canvas;
    this.draw(this.view ?? SOMEWHERE, width, height, (ctx) => ctx.clearRect(0, 0, width, height));
  }
}
