"""The pictures that the page loads as files: two textures, the landscape along the timeline, the tower beside it, the poster; and the icon.   scenery.py FOLDER"""
import math, random, sys
from sprite import *
out = sys.argv[1]
def save(name, w, h, body, extra=''): open(f'{out}/{name}.svg', 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"{extra}>{body}</svg>\n'); print(name, len(body))

# ---------------------------------------------------------------- textures that repeat without a seam
def strokes(w, h, step, seed, inks, long, thick, way, sway=.25, cap='round'):
    """Short strokes on a shaken grid, gathered into one path for each colour."""
    roll = random.Random(seed); paths = {}
    for j in range(round(h / step)):
        for i in range(round(w / step)):
            x, y = (i + .5 + roll.uniform(-.45, .45)) * step, (j + .5 + roll.uniform(-.45, .45)) * step
            ink = roll.choices(list(inks), list(inks.values()))[0]
            if not ink: continue
            a, l = way + roll.uniform(-sway, sway), roll.uniform(*long); dx, dy = math.cos(a) * l, math.sin(a) * l
            for ox in ((0, w) if x < 12 else (0, -w) if x > w - 12 else (0,)):
                for oy in ((0, h) if y < 12 else (0, -h) if y > h - 12 else (0,)): paths.setdefault(ink, []).append(f'M{n(x + ox)} {n(y + oy)}l{n(dx)} {n(dy)}')
    return ''.join(f'<path d="{"".join(d)}" fill="none" stroke="{c}" stroke-width="{thick}" stroke-linecap="{cap}"/>' for c, d in paths.items())
save('wall', 168, 120, rect(0, 0, 168, 120, '#c8102e') + strokes(168, 120, 8, 7, {'#9f0a23': 5, '#e5304b': 4, '#f4451f': 1, None: 3}, (2.5, 5.5), 1.3, -.06, .16))
save('stars', 180, 180, strokes(180, 180, 10, 3, {'#3b2f78': 5, '#6a5cae': 2, '#ffc233': .5, '#fff3d6': .7, '#ff4d8d': .4, None: 5}, (.01, .02), 1.25, 0))

# ---------------------------------------------------------------- the landscape along the timeline
LONG, GROUND = 1260, 32; roll = random.Random(12)
def poly(pts, fill, stroke=None, w=1.4): return f'<path d="M{"L".join(f"{n(x)} {n(y)}" for x, y in pts)}z" fill="{fill}"' + (f' stroke="{stroke}" stroke-width="{w}" stroke-linejoin="round"' if stroke else '') + '/>'
def ridge(x0, x1, y, rise, seed, step=14):
    r = random.Random(seed); pts = [(x0, GROUND + 1)]; x = x0
    while x < x1: pts.append((x, y - rise * abs(math.sin(x / 37 + seed) * math.cos(x / 83)) - r.uniform(0, 2.4))); x += step * r.uniform(.6, 1.4)
    return pts + [(x1, y), (x1, GROUND + 1)]
def cone(x, w, h, dark=.5):
    """A red hill, lit from the left."""
    L = [(x - w / 2, GROUND + .5), (x - w * .27, GROUND - h * .32), (x - w * .1, GROUND - h * .78), (x - w * .03, GROUND - h), (x + w * .03, GROUND - h + 1), (x + w * .13, GROUND - h * .74), (x + w * .3, GROUND - h * .3), (x + w / 2, GROUND + .5)]
    S = [(x - w * .03, GROUND - h), (x + w * .03, GROUND - h + 1), (x + w * .13, GROUND - h * .74), (x + w * .3, GROUND - h * .3), (x + w / 2, GROUND + .5), (x + w * .1, GROUND + .5), (x + w * .04, GROUND - h * .35), (x + w * .01, GROUND - h * .6)]
    return poly(L, '#c03a22', INK, 2) + poly(S, '#3c0d14') + ''.join(lines(f'M{n(x - w * .1 - i * w * .07)} {n(GROUND - h * (.66 - i * .16))}l{n(-w * .05)} {n(h * .2)}', (1, '#ef6a35')) for i in range(4))
def cactus(x, r, y=GROUND): return f'<path d="M{n(x - r)} {n(y + .5)}a{n(r)} {n(r * 1.05)} 0 0 1 {n(2 * r)} 0z" fill="#2f9a47" stroke="{INK}" stroke-width="1.3"/>' + ''.join(lines(f'M{n(x + k * r)} {n(y - r * .1)}Q{n(x + k * r * .8)} {n(y - r * .8)} {n(x + k * r * .25)} {n(y - r * .98)}', (.8, '#8fdc5a')) for k in (-.55, 0, .55))
def house(x, w, h, c, roof): return rect(x - .7, GROUND - h - .7, w + 1.4, h + 1.2, INK) + rect(x, GROUND - h, w, h, c) + rect(x - .6, GROUND - h - 1.1, w + 1.2, 1.5, roof) + ''.join(rect(x + 1.3 + i * 2.7, GROUND - h + 2 + j * 3, 1.4, 1.5, SUN if roll.random() < .8 else FLAME) for i in range(int((w - 1) // 2.7)) for j in range(int((h - 2) // 3)))
def cholet(x):
    y = GROUND; b = rect(x - 1, y - 27, 24, 27.5, INK) + rect(x, y - 26, 22, 26, CRIMSON)
    b += lines(f'M{x - 2} {y - 25.4}h7v-1.6h3v-1.6h6v1.6h3v1.6h7', (3, INK), (1.6, GOLD)) + rect(x + 8, y - 22.6, 6, 8, CREAM) + rect(x + 8.9, y - 21.7, 4.2, 6.2, '#27a5ea')
    for k in (x + 1.8, x + 15.8): b += rect(k, y - 21.6, 4.4, 3.8, GOLD) + rect(k + .7, y - 20.9, 3, 2.4, NIGHT) + rect(k, y - 16, 4.4, 3.8, GOLD) + rect(k + .7, y - 15.3, 3, 2.4, SUN)
    return b + rings(x + 11, y - 12, (2.6, INK), (2, CREAM), (1.2, CRIMSON)) + lines(f'M{x} {y - 8}h6v-1.6h3v-1.6h4v1.6h3v1.6h6', (1.5, ORANGE)) + rect(x + 1.6, y - 5.6, 4, 5.6, CREAM) + rect(x + 16.4, y - 5.6, 4, 5.6, CREAM) + rect(x + 8.2, y - 6.4, 5.6, 6.4, ORANGE) + rect(x + 10.4, y - 6.4, 1.2, 6.4, WINE)
def ship(x):
    y = GROUND - 1; b = poly([(x, y - 5), (x + 62, y - 5), (x + 69, y - 7.6), (x + 62, y + .6), (x + 5, y + .6)], '#120c24', INK, 1.6) + poly([(x + 3, y - 1.6), (x + 64.6, y - 1.6), (x + 62, y + .6), (x + 5, y + .6)], FLAME)
    for i in range(12):
        for j in range(3): b += rect(x + 13.5 + i * 3.9, y - 8.1 - j * 3, 3.5, 2.6, roll.choice([ORANGE, CRIMSON, '#3fa548', '#27a5ea', GOLD, COBALT, FLAME, CREAM]))
    return b + rect(x + 2, y - 17.5, 9, 12.6, INK) + rect(x + 2.8, y - 16.8, 7.4, 11.8, CREAM) + ''.join(rect(x + 3.6, y - 15.4 + k * 3.2, 5.8, 1.2, COBALT) for k in range(3)) + rect(x + 4.4, y - 20.6, 3.4, 3.6, CRIMSON)
def train(x):
    y = GROUND - 1; b = ''
    for k in range(4): b += rect(x + k * 17, y - 8.2, 15.6, 7, INK) + rect(x + k * 17 + .9, y - 7.3, 13.8, 5.2, [CRIMSON, '#2456c8', '#1c8f86', CRIMSON][k]) + ''.join(rect(x + k * 17 + 2.3 + i * 3.2, y - 6.2, 1.9, 2, SUN) for i in range(4)) + rings(x + k * 17 + 3.6, y - .6, (1.5, INK), (.6, GOLD)) + rings(x + k * 17 + 12, y - .6, (1.5, INK), (.6, GOLD))
    e = x + 68
    return b + rect(e, y - 12, 9, 10.8, '#15102a') + rect(e + 1.6, y - 10.4, 4, 3.4, FLAME) + rect(e - 1, y - 13.4, 11, 1.8, CRIMSON) + rect(e + 8, y - 9, 17, 7.6, '#15102a') + rect(e + 9, y - 7, 15, 1, GOLD) + rect(e + 20, y - 13.4, 3, 4.6, '#15102a') + rings(e + 25, y - 5.2, (3.9, '#15102a'), (2.6, CRIMSON), (1.3, SUN)) + poly([(e + 22, y + .6), (e + 30.4, y + .6), (e + 27, y - 2)], FLAME) + ''.join(rings(e + 4 + i * 6.4, y - 1, (2.1, INK), (1.1, FLAME)) for i in range(4))
smoke = puffs([(1174, 13.4, 2.4), (1168, 10.6, 3), (1160, 9, 3.7), (1150.6, 7.6, 4.4), (1139.6, 7.4, 4.8), (1128, 8.6, 4.2), (1118, 10.4, 3.2)], '#a99be0') + puffs([(1168, 11.4, 1.7), (1160, 10.2, 2.1), (1150.6, 9.2, 2.6), (1139.6, 9.2, 2.8)], '#7b6cc0')
cliff = [(748, 33), (750, 24), (757, 17), (764, 15), (770, 7), (781, 3.4), (790, 6.2), (797, 5), (806, 12), (813, 13), (819, 20), (829, 24), (838, 33)]
far = [(x, min(y, GROUND + 1)) for x, y in ridge(-4, LONG + 4, 26, 11, 2, 17)]
land = poly(far, '#35246f') + cone(108, 210, 27) + cone(258, 118, 17) + cone(338, 70, 9) + ''.join(cactus(x, r) for x, r in [(214, 3), (288, 4.4), (356, 2.4), (379, 5.6), (402, 2.6), (416, 7.6), (446, 3.4), (462, 2), (481, 5), (505, 2.6), (12, 4)])
land += rect(520, GROUND - 5.4, 232, 6.4, '#173fb8') + lines('M526 29h20M560 30.4h16M668 28.8h24M704 30.6h18M734 29h12', (1, '#7fb0ff')) + ship(590)
land += poly(cliff, '#16302a', INK, 1.6) + lines('M770 8l-4 9 2 8M783 5l-5 10 3 11M795 7l-2 8 5 9M808 14l-1 8', (1.1, '#3c5d6e')) + lines('M757 20l-3 9M788 12l3 12M813 17l3 10', (1.1, '#4d9a4f'))
b, x = '', 836
for i, (w, h) in enumerate([(9, 9), (7, 13), (11, 8), (8, 16), (10, 11), (26, 0), (8, 14), (11, 10), (7, 18), (10, 9), (9, 13), (8, 8), (10, 11)]):
    b += (cholet(x + 2) if not h else house(x, w, h, ['#26407e', '#7a2340', '#2b5d63', '#8a3b2a', '#3a3a86'][i % 5], [ORANGE, FLAME, GOLD, PINK][i % 4])); x += w + 2.2
land += b + lines(f'M{n(x + 2)} 31.2H1260', (1.4, '#5a3a5c')) + train(1085) + smoke + ''.join(cactus(x, r) for x, r in [(1002, 2.6), (1012, 4.4), (1034, 2.4), (1206, 3), (1226, 5), (1246, 2.4)])
band = rect(0, GROUND, LONG, 20, INK) + lines(f'M0 {GROUND + .4}H{LONG}', (1.2, '#ef6a35'))
save('land', LONG, 52, land + band)

# ---------------------------------------------------------------- the foot of the tower, left of the timeline: by day, and with its lamps on
def tower(lit):
    b = f'<path d="M7 65V7h34l8 7v51z" fill="none" stroke="{INK}" stroke-width="6.4"/><path d="M7 65V7h34l8 7v51z" fill="{CRIMSON}" stroke="{GOLD}" stroke-width="4"/><path d="M7 65V7h34l8 7v51z" fill="none" stroke="{ORANGE}" stroke-width="1.2"/>' + poly([(11, 11), (36, 11), (29.6, 61), (11, 61)], CREAM)
    right, middle = lambda y: 33.6 - 5.8 * (y - 13) / 46, lambda y: 23.5 - 2.9 * (y - 13) / 46
    b += poly([(13, 13), (33.6, 13), (27.8, 59), (13, 59)], '#7a2340' if lit else '#4b4390')
    for i, (y0, y1) in enumerate([(13, 27.6), (28.6, 43), (44, 59)]):
        for j, (x0, x1) in enumerate([(lambda y: 13, lambda y: middle(y) - .5), (lambda y: middle(y) + .5, right)]):
            on, cut = (lit and (i, j) != (0, 1)) or (i, j) == (1, 0), y0 + 4.4
            b += poly([(x0(y0), y0), (x1(y0), y0), (x1(y1), y1), (x0(y1), y1)], ['#ffb02f', '#ff9f2e'][(i + j) % 2] if on else NIGHT)
            if on: b += poly([(x0(y0), y0), (x1(y0), y0), (x1(cut), cut), (x0(cut), cut)], SUN)
    if lit: b += f'<path d="M22.4 59v-1.4a3 4.2 0 0 1 5.4-1.2V59z" fill="#2f7a3a"/>' # a cactus on the sill
    for i, (x, y, r) in enumerate([(41, 20.4, 4.6), (40, 33.4, 3.8), (38.8, 44.8, 3), (37.4, 54.4, 2.2)]):
        b += rings(x, y, (r + 1.5, CREAM), (r, (SUN if i % 2 == 0 else ORANGE) if lit else [TEAL, NIGHT][i % 2])) + rings(x - r * .3, y - r * .35, (r * .3, CREAM if lit else '#9ff0e6' if i % 2 == 0 else '#5b4fa8'))
    return b
save('tower', 124, 72, tower(False) + f'<g transform="translate(62)">{tower(True)}</g>')

# ---------------------------------------------------------------- the poster above the settings
W, H, SEA = 560, 200, 132
roll = random.Random(5)
hex3 = lambda c: [int(c[i:i + 2], 16) for i in (1, 3, 5)]
mix = lambda a, b, f: '#' + ''.join(f'{round(x + (y - x) * f):02x}' for x, y in zip(hex3(a), hex3(b)))
SKY = [(0, '#1b1a6e'), (.3, '#3d2c9c'), (.55, '#8a3aa6'), (.78, '#f0487c'), (1, '#ff9a3c')]
def sky(f):
    for (a, ca), (b, cb) in zip(SKY, SKY[1:]):
        if f <= b: return mix(ca, cb, (f - a) / (b - a))
    return SKY[-1][1]
def dabs(w, y0, y1, colour, step=7.5, tall=3.6, long=(3.4, 7), thick=2.7, seed=1, lean=lambda x, y: 0, odd=()):
    """Short strokes side by side, a few colours for each row, gathered into one path for each colour."""
    r, paths = random.Random(seed), {}
    y = y0
    while y < y1:
        x = -6
        while x < w + 6:
            px, py = x + r.uniform(0, step), y + r.uniform(-.9, .9); f = min(1, max(0, (py - y0) / (y1 - y0) + r.uniform(-.09, .09))); f = round(f * 16) / 16
            c = odd[int(r.random() * len(odd))] if odd and r.random() < .07 else mix(colour(f), ['#ffffff', '#000000'][r.random() < .5], r.choice([0, .07, .14])); a = lean(px, py); l = r.uniform(*long) / 2
            paths.setdefault(c, []).append(f'M{n(px - math.cos(a) * l)} {n(py - math.sin(a) * l)}l{n(math.cos(a) * l * 2)} {n(math.sin(a) * l * 2)}'); x += step
        y += tall
    return ''.join(f'<path d="{"".join(d)}" stroke="{c}"/>' for c, d in paths.items()), f'fill="none" stroke-width="{thick}" stroke-linecap="round"'
CX, CY = 214, 54 # the eye of the sun, in a triangle that stands on its tip
def swirl(x, y):
    d = math.hypot(x - CX, y - CY); return math.atan2(y - CY, x - CX) + math.pi / 2 if d < 96 else .18 * math.sin(x * .03 + y * .05)
body, how = dabs(W, 0, SEA, sky, seed=4, lean=swirl, odd=('#ffdf5e', '#ff8fb4', '#46d6f0', '#fff3d6'))
pic = ''.join(rect(0, i * SEA / 12, W, SEA / 12 + .6, sky((i + .5) / 12)) for i in range(12)) + f'<g {how}>{body}</g>'
pic += ''.join(f'<circle cx="{n(roll.uniform(0, W))}" cy="{n(roll.uniform(0, 66))}" r="{n(roll.choice([.7, .9, 1.3]))}" fill="{roll.choice([CREAM, CREAM, GOLD, "#ff8fb4"])}"/>' for _ in range(90))
pic += rings(358, 34, (16, INK), (14.6, CREAM)) + rings(364.4, 30.4, (12.6, '#33287f')) # the moon
tri = lambda k: f'M{n(CX - 58 * k)} {n(CY - 31 * k)}H{n(CX + 58 * k)}L{CX} {n(CY + 53 * k)}z'
pic += f'<path d="M{CX - 1.4} {CY + 50}l-3.4 {SEA - CY - 50}h9.6l-3.4 {-(SEA - CY - 50)}z" fill="#fff3d6"/>' + ''.join(f'<path d="{tri(k)}" fill="{c}"/>' for k, c in [(1.06, INK), (1.02, GOLD), (.96, FLAME), (.9, CREAM), (.84, FLAME), (.78, INK), (.75, COBALT)])
pic += lines(f'M{CX - 38} {CY - 14}h18M{CX + 20} {CY - 14}h18M{CX - 31} {CY - 6}h9M{CX + 22} {CY - 6}h9M{CX - 8} {CY + 24}h16M{CX - 4} {CY + 30}h8', (2, '#7fb0ff')) + rings(CX, CY + 1, (18, INK), (16.6, CREAM), (14, CRIMSON), (11.6, GOLD), (9, INK), (7.6, TEAL), (4.6, INK), (2.2, SUN))
pic += ''.join(lines(f'M{n(CX + math.cos(a) * 20.5)} {n(CY + 1 + math.sin(a) * 20.5)}L{n(CX + math.cos(a) * 24)} {n(CY + 1 + math.sin(a) * 24)}', (1.8, SUN)) for a in [math.pi * (1 + i / 8) for i in range(9)])
body, how = dabs(W, SEA + 2, H, lambda f: mix('#2456d8', '#0e1f70', f), step=8, tall=4, seed=9, thick=2.6, long=(4, 9), odd=('#7fb0ff', '#7fb0ff', '#ff8fb4', '#ffdf5e'))
pic += rect(0, SEA, W, H - SEA, '#173fb8') + f'<g {how}>{body}</g>' + lines(f'M0 {SEA}H{W}', (2, INK))
g = lambda x, y, k, b: f'<g transform="translate({n(x)} {n(y)}) scale({k})">{b}</g>'
GROUND = 0
pic += f'<path d="M-4 {SEA + 1}l22-26 17-8 9 3 20-34 12-4 9 9 15 26 22 9 17 25z" fill="#16302a" stroke="{INK}" stroke-width="2"/>' + lines(f'M73 {SEA - 66}l-12 30 6 24M84 {SEA - 62}l8 28-5 20M40 {SEA - 33}l-9 20M104 {SEA - 34}l12 22', (1.6, '#3c5d6e')) + lines(f'M66 {SEA - 52}l-12 26M99 {SEA - 42}l9 18M30 {SEA - 28}l-8 16', (1.6, '#4d9a4f'))
roll = random.Random(12); pic += g(118, SEA + 22, 1.5, ship(0)) + lines(f'M108 {SEA + 24}h130M146 {SEA + 29}h66', (1.6, '#7fb0ff'))
# the shore: a red road, hills, round cacti, and the house on the corner
pic += f'<path d="M{W} {SEA + 8}C470 {SEA + 6} 396 {SEA + 14} 330 {SEA + 34}S176 {SEA + 54} 96 {H}H{W}z" fill="#3a1030" stroke="{INK}" stroke-width="2.4"/>'
pic += lines(f'M{W} {SEA + 19}C470 {SEA + 18} 404 {SEA + 24} 344 {SEA + 43}S236 {SEA + 62} 196 {H + 4}', (9, INK), (6.6, CRIMSON), (3, ORANGE), (1, CREAM))
GROUND = SEA + 12; pic += cone(372, 92, 36) + cone(320, 54, 18)
GROUND = SEA + 10; pic += cone(548, 60, 30)
def big(x, y):
    """The house with the round windows."""
    b = rect(x - 2, y - 118, 84, 120, INK) + rect(x, y - 116, 80, 116, CRIMSON)
    b += ''.join(lines(f'M{n(x + roll.uniform(3, 74))} {n(y - roll.uniform(4, 112))}h{n(roll.uniform(2, 5))}', (1, roll.choice(['#9f0a23', '#e5304b']))) for _ in range(90))
    crown = f'M{x - 7} {y - 112}h20v-7h11v-7h32v7h11v7h20'; b += f'<path d="M{x + 13} {y - 112}v-7h11v-7h32v7h11v7z" fill="{CRIMSON}"/>' + lines(crown, (9.6, INK), (7.8, GOLD), (4.8, FLAME), (1.8, CREAM))
    b += lines(f'M{x - 2} {y - 62}h22v-5h10v-5h20v5h10v5h22', (7, INK), (5.4, GOLD), (2.4, CREAM)) + lines(f'M{x - 2} {y - 22}h84', (6, INK), (4.4, ORANGE), (1.6, CREAM))
    for s in (1, -1):
        X = lambda v: x + 40 + s * v
        for top, tall, w0, w1 in ((-104, 32, 31, 25), (-54, 26, 31, 26)):
            b += poly([(X(w0 + 3), y + top - 2.4), (X(13), y + top - 2.4), (X(13), y + top + tall + 2), (X(w1 + 3), y + top + tall + 2)], GOLD) + poly([(X(w0 + 1), y + top - .6), (X(14.6), y + top - .6), (X(14.6), y + top + tall + .4), (X(w1 + 1), y + top + tall + .4)], CREAM) + poly([(X(w0 - 1), y + top + 1), (X(16), y + top + 1), (X(16), y + top + tall - 1), (X(w1 - .6), y + top + tall - 1)], NIGHT if (top < -60) == (s > 0) else ORANGE)
            b += lines(f'M{n(X(16))} {y + top + tall / 2}H{n(X((w0 + w1) / 2 - 1))}M{n(X(22.4))} {y + top + 1}v{tall - 2}', (1.1, '#4b4390' if (top < -60) == (s > 0) else WINE))
        for k, (yy, r) in enumerate([(-101, 3.6), (-92.4, 3), (-85, 2.4), (-79, 1.9)]): b += rings(X(7), y + yy, (r + 1.1, CREAM), (r, SUN if k % 2 else TEAL))
    b += rings(x + 40, y - 51, (10.4, INK), (9, CREAM), (7.2, CRIMSON), (5, CREAM), (3.6, NIGHT), (1.6, SUN))
    return b + rect(x + 5, y - 18, 16, 18, INK) + rect(x + 6.4, y - 16.6, 13.2, 16.6, TEAL) + rect(x + 59, y - 18, 16, 18, INK) + rect(x + 60.4, y - 16.6, 13.2, 16.6, TEAL) + rect(x + 28, y - 18, 24, 18, INK) + rect(x + 29.4, y - 16.6, 21.2, 16.6, GOLD) + lines(f'M{x + 40} {y - 16}v16M{x + 34.6} {y - 16}v16M{x + 45.4} {y - 16}v16', (1.4, WINE))
pic += big(424, SEA + 16) + cactus(404, 8, SEA + 18) + cactus(392, 4.4, SEA + 20) + cactus(520, 9.6, SEA + 21) + cactus(535, 5, SEA + 24)
pic += cactus(470, 13, SEA + 50) + cactus(492, 7, SEA + 56) + cactus(302, 11, SEA + 62) + cactus(322, 6, SEA + 65) + cactus(536, 16, SEA + 62) + cactus(412, 5, SEA + 46)
save('poster', W, H, pic)

# ---------------------------------------------------------------- the picture for the home screen, to be turned into pixels
GROUND = 400
def frame(m, r, c): return f'<path d="M{m} {m}H{512 - m - r}L{512 - m} {m + r}V{512 - m}H{m}z" fill="{c}"/>'
wall = rect(0, 0, 512, 512, CRIMSON) + f'<g transform="scale(2.4)">{strokes(216, 216, 12, 7, {"#9f0a23": 5, "#e5304b": 4, "#f4451f": 1, None: 3}, (3.5, 7), 2, -.06, .16)}</g>'
window = frame(48, 96, INK) + frame(54, 94, GOLD) + frame(67, 88, FLAME) + frame(80, 82, CREAM) + frame(93, 76, FLAME) + frame(106, 70, INK) + f'<clipPath id="w"><path d="M112 112H333L400 179V400H112z"/></clipPath><g clip-path="url(#w)">' + rect(106, 106, 300, 300, COBALT)
body, how = dabs(300, 0, 300, lambda f: mix('#16207c', '#2b62e6', f), step=26, tall=12, long=(16, 30), thick=9, seed=3, lean=lambda x, y: .3 * math.sin(x * .02 + y * .03) - .1, odd=('#6b3fc4', '#27a5ea'))
window += f'<g transform="translate(106 106)" {how}>{body}</g>' + rings(206, 206, (76, INK), (70, SUN), (57, FLAME), (46, SUN), (33, CRIMSON), (21, CREAM), (9, INK))
window += lines('M96 292H308a39 39 0 1 0-39-39', (40, INK), (26, CREAM)) + lines('M96 336H318a20 20 0 1 1-20 20', (36, INK), (23, '#ff8fb4')) + '</g>'
save('icon', 512, 512, wall + window)
save('icon-round', 512, 512, wall + f'<g transform="translate(71.7 71.7) scale(.72)">{window}</g>') # Android cuts a circle out of it
