"""The drawings that are written into the page itself: one picture for every map layer, the weather signs and the button signs.   sprite.py PAGE.html"""
import math, sys
INK, NIGHT, CREAM, GOLD, SUN, ORANGE, FLAME, CRIMSON, WINE, PINK, TEAL, LIME, COBALT, NAVY, AZURE, LAV, VIOLET = '#0b0722', '#150e38', '#fff3d6', '#ffc233', '#ffdf5e', '#ff8a1f', '#f4451f', '#c8102e', '#6d0a1e', '#ff4d8d', '#17b3ac', '#b9e24a', '#1f51d0', '#102c8a', '#27a5ea', '#aab2f2', '#6b3fc4'
n = lambda x: f'{x:.1f}'.rstrip('0').rstrip('.')
def rings(cx, cy, *pairs): return ''.join(f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(r)}" fill="{c}"/>' for r, c in pairs)
def rect(x, y, w, h, c): return f'<path fill="{c}" d="M{n(x)} {n(y)}h{n(w)}v{n(h)}h{n(-w)}z"/>'
def lines(d, *pairs, cap='butt'): return ''.join(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{n(w)}"' + (f' stroke-linecap="{cap}"' if cap != 'butt' else '') + '/>' for w, c in pairs)
W, H = 60, 30
out = {}

# wind: three ribbons that curl at the end
def curl(y, x, r, up, *c):
    s = 0 if up else 1; d = f'M-3 {n(y)}H{n(x)}a{n(r)} {n(r)} 0 1 {s} {n(-r)} {n(-r if up else r)}'
    return lines(d, (c[0][0] + 2.6, INK), *c)
out['l-wind'] = rect(0, 0, W, H, COBALT) + lines('M30 1.5h32M44 28.5h18M-2 2h12', (1.4, '#6f95f2')) + curl(11.2, 33, 4.3, True, (3.6, ORANGE), (1.1, SUN)) + curl(23.6, 27, 0.01, True, (0, INK)) * 0 + curl(16.6, 47, 5.2, True, (3.6, CREAM), (1.1, LAV)) + curl(22, 31, 3, False, (3.4, PINK), (1, '#ffc1dc'))
# gusts: the same air in a hurry
def chev(x, k, *c): return lines(f'M{n(x - 7 * k)} {n(15 - 10.5 * k)}L{n(x + 4 * k)} 15L{n(x - 7 * k)} {n(15 + 10.5 * k)}', *c)
out['l-gust'] = rect(0, 0, W, H, '#a3145f') + lines('M0 5h9M2 11h12M0 15h17M2 19h12M0 25h9', (1.5, PINK)) + chev(23, .62, (7.4, INK), (4.6, ORANGE), (1.2, SUN)) + chev(35.5, .84, (8, INK), (5.2, GOLD), (1.4, CREAM)) + chev(50, 1.06, (8.6, INK), (5.8, CREAM), (1.6, PINK))
# rain on one side, snow on the other
drops = [(4, 3), (11, 1), (18, 4), (25, 0), (1, 13), (8, 12), (15, 14), (22, 11), (4, 23), (11, 22), (18, 24), (29, 7), (24.5, 21)]
flakes = [(36, 5, 2.1), (45, 3.4, 1.5), (54.5, 6.4, 2.2), (40.5, 12, 1.5), (49.4, 12.4, 2.2), (57.5, 15, 1.4), (35.4, 19.4, 2.1), (44, 20.6, 1.6), (52.6, 21.4, 2.1), (39, 26.4, 1.5), (47.4, 27.4, 1.5), (57.6, 27.4, 1.7)]
out['l-rain'] = rect(0, 0, W, H, '#0d5d73') + f'<path fill="#4b2aa0" d="M34 0h26v30H26z"/>' + ''.join(lines(f'M{n(x + 2.2)} {n(y)}l-2 6.4', (2.1, [LIME, '#37d6cf', SUN][i % 3]), cap='round') for i, (x, y) in enumerate(drops)) + lines('M35.5-2L27 32', (4.4, INK), (1.6, CREAM)) + ''.join(rings(x, y, (r, [CREAM, '#ffb9e0'][i % 2])) for i, (x, y, r) in enumerate(flakes))
# temperature: the whole scale, and a thermometer across it
bars = ['#3f1f96', '#2c46d8', '#3f8df0', '#1c8f68', '#8fc43e', '#ffdb3d', '#ff9c22', '#f4451f', '#b00f3c', '#6b0a52']
out['l-temp'] = ''.join(rect(i * 6, 0, 6.3, H, c) for i, c in enumerate(bars)) + lines('M14 15H52', (11, INK), (7.6, CREAM), cap='round') + lines('M12 15H38', (3.2, CRIMSON), cap='round') + lines('M26 11.4v2.6M32 11.4v2.6M38 11.4v2.6M44 11.4v2.6M50 11.4v2.6', (1, INK)) + rings(12, 15, (9, INK), (7.3, CREAM), (5.4, CRIMSON), (2.2, '#ff8a8a'))
# clouds, lit at the edges
puffs = lambda ps, c: ''.join(f'<circle cx="{n(x)}" cy="{n(y)}" r="{n(r)}" fill="{c}"/>' for x, y, r in ps)
far, near = [(40, 11, 5.4), (48, 9, 6.6), (56, 12, 5.6), (34, 14, 3.6), (48, 15, 6), (62, 16, 6)], [(7, 24, 7), (17, 18.4, 8.6), (28, 22, 7.6), (38, 26, 6.4), (-2, 29, 6), (47, 29, 5), (18, 29, 9)]
def cloud(ps, edge, fill, shade): return puffs([(x, y, r + 1.5) for x, y, r in ps], INK) + puffs([(x, y, r + .2) for x, y, r in ps], edge) + puffs([(x + .5, y + 1.3, r - .6) for x, y, r in ps], fill) + puffs([(x + 1.3, y + 3.4, r - 2.2) for x, y, r in ps], shade)
out['l-cloud'] = rect(0, 0, W, H, '#163aa8') + rings(9, 7, (1, CREAM)) + rings(21, 4, (.8, GOLD)) + cloud(far, LAV, '#6f83e6', '#5068d6') + cloud(near, GOLD, CREAM, '#dcd6f0')
# radar: rings like an eye, a sweep, and what it found
arc = lambda r, c, w: f'<circle cx="30" cy="31" r="{r}" fill="none" stroke="{c}" stroke-width="{w}"/>'
out['l-radar'] = rect(0, 0, W, H, NIGHT) + f'<path fill="#17b3ac" opacity=".55" d="M30 31L41.4-1.3A34 34 0 0 1 59 13.6z"/>' + ''.join(arc(r, c, 1.8) for r, c in [(33, '#2c2564'), (27, '#1c8f86'), (21, '#37d6cf'), (15, LIME), (9, SUN)]) + lines('M30 31L41.6-2', (1.8, CREAM)) + ''.join(rings(x, y, (r + .9, INK), (r, c)) for x, y, r, c in [(14, 12, 2.3, FLAME), (18.4, 8, 1.6, ORANGE), (47, 9.6, 2.6, PINK), (38.4, 15, 1.7, ORANGE)]) + rings(30, 31, (5, CREAM), (2.6, CRIMSON))
# satellite over the curve of the earth
stars = [(4, 4), (12, 9), (20, 3), (52, 4), (57, 11), (7, 15), (26, 8), (46, 13)]
sat = f'<g transform="rotate(-22 34 9)">' + rect(18.6, 5.4, 31, 7.2, INK) + ''.join(rect(x, 6.5, 2.7, 5, c) for x, c in [(19.8, TEAL), (23, GOLD), (26.2, TEAL), (39, TEAL), (42.2, GOLD), (45.4, TEAL)]) + rect(29.4, 3.6, 9.2, 10.8, INK) + rect(30.6, 4.8, 6.8, 8.4, CREAM) + rect(30.6, 9, 6.8, 1.8, CRIMSON) + '</g>'
out['l-satellite'] = rect(0, 0, W, H, NIGHT) + ''.join(rings(x, y, (.8 if i % 2 else 1.1, [CREAM, GOLD, PINK][i % 3])) for i, (x, y) in enumerate(stars)) + rings(30, 56, (35.6, INK), (34.2, AZURE), (32.4, COBALT)) + lines('M10 27.5c6-4 9 0 15-2s9 1 14-1', (2, CREAM), cap='round') + '<path fill="#3fa548" d="M34 27.5c4-3 9-2 13 1l3 3H31z"/>' + sat
# waves: the old pattern of arcs, with foam
def scale_(x, y): return rings(x, y, (10.3, INK), (9.2, CREAM), (7.6, AZURE), (5.9, CREAM), (4.5, COBALT), (2.6, '#9fd4ff'), (1.3, COBALT))
out['l-waves'] = rect(0, 0, W, H, '#0c4fb4') + ''.join(scale_(x + (10 if k % 2 else 0), 12 + k * 6.4) for k in range(5) for x in range(-10, 71, 20)) + ''
out['l-waves'] = rect(0, 0, W, H, '#ff9f5a') + rings(44, 9, (6, CREAM), (4.6, FLAME)) + ''.join(scale_(x + (10 if k % 2 else 0), 16.5 + k * 6.2) for k in range(4) for x in range(-10, 71, 20))
# smoke from a cone
plume = [(25, 13, 3), (28.6, 9.4, 4), (34, 7.4, 4.6), (40.5, 6.6, 5), (47.5, 6.4, 5.6), (55.5, 5, 6.2), (62, 4, 6)]
out['l-smoke'] = rect(0, 0, W, H, '#e0602c') + lines('M0 4h16M4 8.6h10M0 13h8M50 17h10M44 21.4h16', (1.5, '#ffa04a')) + puffs([(x, y, r + 1.3) for x, y, r in plume], INK) + puffs(plume, '#d7c3e4') + puffs([(x + .6, y + 1.5, r - 1.8) for x, y, r in plume], '#9a7fb8') + f'<path fill="{INK}" d="M-2 31L19.4 13.6h9.4L52 31z"/><path fill="#a5231f" d="M1.6 31L20 15.3h3.4L21 20l3 3-4.4 8z"/><path fill="{SUN}" d="M19.6 13.6h9l-2 2.2-2.4-.9-2.2 1.2z"/>'

# ---------------------------------------------------------------- the weather, on a 24 by 24 field
OUTLINE = ' fill="none" stroke="#0b0722" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" paint-order="stroke"'
WEATHER = ['sun', 'moon', 'cloud', 'partly', 'partly-night', 'fog', 'drizzle', 'rain', 'sleet', 'snow', 'thunder']
CL = 'M7.3 18.6h9.9a4.1 4.1 0 0 0 .7-8.1 6 6 0 0 0-11.5-.1 4.15 4.15 0 0 0 .9 8.2z'
def cloud24(dy=0, k=1): return f'<path fill="#fff3d6" d="{CL}"' + (f' transform="translate({n(12 - 12 * k)} {n(dy)}) scale({n(k)})"' if dy or k != 1 else '') + '/>'
def rays(cx, cy, a, b, count=8): return ''.join(f'M{n(cx + a * math.cos(t))} {n(cy + a * math.sin(t))}L{n(cx + b * math.cos(t))} {n(cy + b * math.sin(t))}' for t in (i * 2 * math.pi / count for i in range(count)))
def sun(cx, cy, r, a, b): return f'<path stroke="#ffc233" stroke-width="1.9" d="{rays(cx, cy, a, b)}"/><circle fill="#ffc233" cx="{n(cx)}" cy="{n(cy)}" r="{n(r)}"/><circle fill="#ff8a1f" stroke="none" cx="{n(cx)}" cy="{n(cy)}" r="{n(r * .5)}"/>'
MOON = 'M15.4 3.4a8.8 8.8 0 1 0 5.4 12.9A7.6 7.6 0 0 1 15.4 3.4z'
low = lambda d: f'<path fill="#fff3d6" d="M7.3 {n(15 + d)}h9.9a3.7 3.7 0 0 0 .7-7.3 5.6 5.6 0 0 0-10.9-.1 3.75 3.75 0 0 0 .3 7.4z"/>'
part = '<path fill="#fff3d6" d="M9.4 20.2h8.4a3.5 3.5 0 0 0 .5-6.9 5 5 0 0 0-9.6 0 3.55 3.55 0 0 0 .7 6.9z"/>'
star6 = lambda x, y, r=2.1: ''.join(f'M{n(x - r * math.cos(t))} {n(y - r * math.sin(t))}L{n(x + r * math.cos(t))} {n(y + r * math.sin(t))}' for t in (math.pi / 2, math.pi / 6, -math.pi / 6))
out['i-sun'] = sun(12, 12, 5, 7.4, 10)
out['i-moon'] = f'<path fill="#fff3d6" d="{MOON}"/>'
out['i-cloud'] = cloud24()
out['i-partly'] = sun(8.8, 8.6, 3.9, 5.8, 7.6) + part
out['i-partly-night'] = f'<path fill="#fff3d6" d="{MOON}" transform="translate(-1.6 -.4) scale(.68)"/>' + part
out['i-fog'] = low(-2) + '<path stroke="#aab2f2" stroke-width="2.2" d="M3.6 16.6h16.8M6.4 20.4h12.4"/>'
out['i-drizzle'] = low(-.6) + '<path stroke="#46d6f0" stroke-width="2.1" d="M9.4 17.6l-.9 2.6M15 17.6l-.9 2.6"/>'
out['i-rain'] = low(-.6) + '<path stroke="#46d6f0" stroke-width="2.1" d="M8.2 17.2l-1.6 4.4M12.7 17.2l-1.6 4.4M17.2 17.2l-1.6 4.4"/>'
out['i-sleet'] = low(-.6) + f'<path stroke="#46d6f0" stroke-width="2.1" d="M8.8 17.2l-1.5 4.2"/><path stroke="#ffb9e0" stroke-width="1.5" d="{star6(15, 19.2)}"/>'
out['i-snow'] = low(-.6) + f'<path stroke="#ffb9e0" stroke-width="1.5" d="{star6(8.2, 19.2)}{star6(15.8, 19.2)}"/>'
out['i-thunder'] = low(-.6) + '<path fill="#ffdf5e" d="M13.6 12.6l-4.4 5.6h3.1L10.6 23l5.5-6.6h-3.3l2-3.8z"/>'
# ---------------------------------------------------------------- signs on buttons
out['i-find'] = '<circle cx="10" cy="10" r="6.4"/><circle class="dot" cx="10" cy="10" r="2"/><path d="M14.8 14.8l6.2 6.2"/>'
out['i-here'] = '<circle cx="12" cy="12" r="6.6"/><circle class="dot" cx="12" cy="12" r="2.6"/><path d="M12 1.6v4M12 18.4v4M1.6 12h4M18.4 12h4"/>'
out['i-more'] = '<path d="M3 7.2h8M18.4 7.2H21M3 16.8h2.6M13 16.8h8"/><circle class="dot" cx="14.8" cy="7.2" r="3"/><circle class="dot" cx="9.2" cy="16.8" r="3"/>'
out['i-star'] = '<path d="M12 2.9l2.8 5.9 6.4.9-4.7 4.5 1.2 6.5L12 17.5l-5.7 3.2 1.2-6.5L2.8 9.7l6.4-.9z"/>'
out['i-close'] = '<path d="M5.4 5.4l13.2 13.2M18.6 5.4L5.4 18.6"/>'
out['i-next'] = '<path d="M9 4.6l7.4 7.4L9 19.4"/>'
out['i-far'] = '<path d="M5 4.6l7.4 7.4L5 19.4M12.4 4.6l7.4 7.4-7.4 7.4"/>'
# ---------------------------------------------------------------- the ledges of the house, and the eye that plays
def ledge(d, wall, *shadow):
    """Nested lines that climb in steps. The wall behind them takes its colour from the page."""
    return ''.join(f'<path d="{d}" fill="none" stroke="{INK}" stroke-opacity=".45" stroke-width="12" transform="translate({s})"/>' for s in shadow) + f'<path d="{wall}" fill="currentColor"/>' + lines(d, (12, INK), (10, GOLD), (6, '#f4631f'), (2, CREAM))
groups = {
    'steps': ledge('M-9 32H9V23H19V14H29V5H49', 'M-9 -2V32H9V23H19V14H29V5H49V-2z', '0 4'),
    'arch': ledge('M-9 34H7V25H16V16H56V25H65V34H74V43H97', 'M-9 50V34H7V25H16V16H56V25H65V34H74V43H97V50z'),
    'eye': rings(30, 30, (30, INK), (29, CREAM), (27.4, '#8f0b22'), (27, '#d9183a'), (21.8, WINE), (21, GOLD), (19.4, INK), (18.4, '#1c8f86'), (17, '#0f4f5c'), (16, '#37b9ad'), (14.8, '#0f4f5c'), (13.8, '#8fe0d0'), (12.8, INK)) + lines('M12.6 16.6A21.6 21.6 0 0 1 24 9.2', (2.4, '#ff7d8c'), cap='round'),
}
more = lambda k: ' preserveAspectRatio="xMidYMid slice"' if k.startswith('l-') else OUTLINE if k[2:] in WEATHER else ''
if __name__ == '__main__':
    page = open(sys.argv[1]).read(); start = page.index('<svg class="sprite"'); start = page.index('\n', start) + 1; end = page.index('</svg>', start)
    signs = [f'  <symbol id="{k}" viewBox="{"0 0 60 30" if k.startswith("l-") else "0 0 24 24"}"{more(k)}>{v}</symbol>\n' for k, v in out.items()] + [f'  <g id="{k}">{v}</g>\n' for k, v in groups.items()]
    open(sys.argv[1], 'w').write(page[:start] + ''.join(signs) + page[end:]); print(len(signs), 'drawings')
