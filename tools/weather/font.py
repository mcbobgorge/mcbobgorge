"""Turn the outlines from letters.swift into a web font, with the standard library only.   font.py OUTLINES.json "Family name" OUT.woff"""
import json, math, struct, sys, unicodedata, zlib

glyphs_in, family, out = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3]
UPM, ASC, DESC, CAP, X = 1000, 930, -230, 700, 512

# ---------------------------------------------------------------- outlines

def quads(p0, c1, c2, p3, n=2):
    """A cubic curve as `n` quadratic ones."""
    at = lambda t: tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d for a, b, c, d in zip(p0, c1, c2, p3))
    slope = lambda t: tuple(3 * ((1 - t) ** 2 * (b - a) + 2 * (1 - t) * t * (c - b) + t * t * (d - c)) for a, b, c, d in zip(p0, c1, c2, p3))
    res = []
    for i in range(n):
        t0, t1 = i / n, (i + 1) / n; a, d = at(t0), at(t1); k = (t1 - t0) / 3
        b = tuple(u + v * k for u, v in zip(a, slope(t0))); c = tuple(u - v * k for u, v in zip(d, slope(t1)))
        res.append((tuple((3 * (q + r) - p - s) / 4 for p, q, r, s in zip(a, b, c, d)), d))
    return res

def contour(cmds):
    pts, cur = [], None
    for c in cmds:
        p = [tuple(q) for q in c['p']]
        if c['t'] in 'ML': pts.append((p[0], 1)); cur = p[0]
        elif c['t'] == 'Q': pts += [(p[0], 0), (p[1], 1)]; cur = p[1]
        else:
            size = math.dist(cur, p[2])
            if size < 1.5: pts.append((p[2], 1)); cur = p[2]; continue
            for q, e in quads(cur, *p, n=1 if size < 26 else 2): pts += [(q, 0), (e, 1)]
            cur = p[2]
    pts = [((round(x), round(y)), on) for (x, y), on in pts]; res = []
    for q in pts:
        if not (res and res[-1][0] == q[0]): res.append(q)
    while len(res) > 1 and res[0][0] == res[-1][0]: res.pop()
    ok = []  # leave out points in the middle of a straight line
    for i, (p, on) in enumerate(res):
        (a, oa), (b, ob) = res[i - 1], res[(i + 1) % len(res)]
        if on and oa and ob and abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) < 1.5 * math.dist(a, b): continue
        ok.append((p, on))
    return ok

area = lambda c: sum(a[0][0] * b[0][1] - b[0][0] * a[0][1] for a, b in zip(c, c[1:] + c[:1])) / 2
def inside(p, c):
    hit = False
    for (a, _), (b, _) in zip(c, c[1:] + c[:1]):
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]: hit = not hit
    return hit

class Glyph:
    def __init__(self, name, code, contours=(), advance=0, parts=None): self.name, self.code, self.contours, self.advance, self.parts = name, code, list(contours), advance, parts
    def box(self, all_):
        pts = [p for c in self.contours for p, _ in c] if not self.parts else [(x + dx, y + dy) for n, dx, dy in self.parts for c in all_[n].contours for (x, y), _ in c]
        return (min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts)) if pts else (0, 0, 0, 0)

G = {'.notdef': Glyph('.notdef', None, [[((60, 0), 1), ((60, 700), 1), ((440, 700), 1), ((440, 0), 1)]], 500)}
for g in glyphs_in:
    cs = [c for c in map(contour, g['contours']) if len(c) > 2 and abs(area(c)) > 40]; done = []
    for c in cs:
        mid = c[0][0]; hole = sum(inside((mid[0] + .01, mid[1] + .01), d) for d in cs if d is not c) % 2
        if (area(c) > 0) != bool(hole): c = c[:1] + c[:0:-1]  # outlines run clockwise, holes the other way
        done.append([((x + round(g['left']), y), on) for (x, y), on in c])
    G[g['name']] = Glyph(g['name'], g['code'], done, round(g['width'] + g['left'] + g['right']))
of = {g.code: n for n, g in G.items() if g.code}

MARKS = {0x300: 'grave', 0x301: 'acute', 0x302: 'circumflex', 0x303: 'tilde', 0x304: 'macron', 0x306: 'breve', 0x307: 'dotabove', 0x308: 'dieresis', 0x30A: 'ring', 0x30B: 'hungarumlaut', 0x30C: 'caron', 0x326: 'commaaccent', 0x327: 'cedilla', 0x328: 'ogonek'}
for code in [*range(0xC0, 0x180), *range(0x1CD, 0x1DD), *range(0x218, 0x21C), 0x1E80, 0x1E81, 0x1E82, 0x1E83, 0x1E84, 0x1E85, 0x1EF2, 0x1EF3]:
    parts = unicodedata.decomposition(chr(code)).split()
    if len(parts) != 2 or parts[0].startswith('<') or int(parts[1], 16) not in MARKS or code in of: continue
    base, mark = chr(int(parts[0], 16)), MARKS[int(parts[1], 16)]
    name = {'i': 'dotlessi'}.get(base, base)
    if name not in G or base == 'j': continue
    x0, _, x1, top = G[name].box(G); low = mark in ('cedilla', 'ogonek', 'commaaccent')
    x = (x0 + x1) / 2 if mark != 'ogonek' else x1 - 90
    if base in 'GCcQO' and not low: x += 6
    G[f'u{code:04X}'] = Glyph(f'u{code:04X}', code, advance=G[name].advance, parts=[(name, 0, 0), (mark, round(x), 0 if low else (top if base not in 'bdhkl' else CAP + 20) + (46 if base.isupper() else 64))])
for code, base, mark, dx, dy in [(0xD8, 'O', 'slashbar', .5, 350), (0xF8, 'o', 'slashbar', .5, 256), (0x141, 'L', 'shortslash', .2, 350), (0x142, 'l', 'shortslash', .4, 360), (0x110, 'D', 'bar', .2, 350), (0xD0, 'D', 'bar', .2, 350), (0x111, 'd', 'bar', .72, 600), (0x126, 'H', 'bar', .5, 540), (0x166, 'T', 'bar', .5, 330)]:
    if mark in G:
        x0, _, x1, _ = G[base].box(G); G[f'u{code:04X}'] = Glyph(f'u{code:04X}', code, advance=G[base].advance, parts=[(base, 0, 0), (mark, round(x0 + (x1 - x0) * dx), dy)])
dot = G['.']; G['ellipsis'] = Glyph('ellipsis', 0x2026, advance=dot.advance * 3 - 60, parts=[('.', 0, 0), ('.', dot.advance - 30, 0), ('.', 2 * dot.advance - 60, 0)])
G['nbsp'] = Glyph('nbsp', 0xA0, advance=G['space'].advance)
order = list(G); index = {n: i for i, n in enumerate(order)}

# ---------------------------------------------------------------- tables

def simple(cs):
    pts = [q for c in cs for q in c]; xs = [p[0] for p, _ in pts]; ys = [p[1] for p, _ in pts]
    head = struct.pack('>hhhhh', len(cs), min(xs), min(ys), max(xs), max(ys)); ends, n = b'', -1
    for c in cs: n += len(c); ends += struct.pack('>H', n)
    flags, bx, by, px, py = [], b'', b'', 0, 0
    for (x, y), on in pts:
        f, dx, dy = on, x - px, y - py; px, py = x, y
        if dx == 0: f |= 16
        elif abs(dx) < 256: f |= 2 | (16 if dx > 0 else 0); bx += bytes([abs(dx)])
        else: bx += struct.pack('>h', dx)
        if dy == 0: f |= 32
        elif abs(dy) < 256: f |= 4 | (32 if dy > 0 else 0); by += bytes([abs(dy)])
        else: by += struct.pack('>h', dy)
        flags.append(f)
    bf, i = b'', 0
    while i < len(flags):
        n = 1
        while i + n < len(flags) and flags[i + n] == flags[i] and n < 256: n += 1
        if n > 2: bf += bytes([flags[i] | 8, n - 1]); i += n
        else: bf += bytes([flags[i]]); i += 1
    return head + ends + struct.pack('>H', 0) + bf + bx + by
def compound(g):
    res = struct.pack('>hhhhh', -1, *g.box(G))
    for i, (n, dx, dy) in enumerate(g.parts): res += struct.pack('>HHhh', 1 | 2 | (0x400 if i == 0 else 0) | (0x20 if i < len(g.parts) - 1 else 0) | (0x200 if i == 0 and n != '.' else 0), index[n], dx, dy)
    return res
glyf, loca = b'', [0]
for n in order:
    g = G[n]; d = compound(g) if g.parts else simple(g.contours) if g.contours else b''; glyf += d + b'\0' * (-len(d) % 4); loca.append(len(glyf))
boxes = [G[n].box(G) for n in order if G[n].contours or G[n].parts]; bbox = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
flat = [G[n] for n in order if not G[n].parts]; comp = [G[n] for n in order if G[n].parts]
count = lambda g: sum(map(len, g.contours))
codes = sorted((g.code, index[n]) for n, g in G.items() if g.code)
def cmap4():
    segs = []
    for c, i in codes:
        if segs and segs[-1][1] == c - 1 and i - c == segs[-1][2]: segs[-1][1] = c
        else: segs.append([c, c, i - c])
    segs.append([0xFFFF, 0xFFFF, 1]); n = len(segs); p = 2 ** int(math.log2(n))
    body = struct.pack('>HHHH', n * 2, p * 2, int(math.log2(p)), n * 2 - p * 2) + b''.join(struct.pack('>H', s[1]) for s in segs) + b'\0\0' + b''.join(struct.pack('>H', s[0]) for s in segs) + b''.join(struct.pack('>H', s[2] & 0xFFFF) for s in segs) + b'\0\0' * n
    return struct.pack('>HHH', 4, len(body) + 6, 0) + body
sub = cmap4()
names = {1: family, 2: 'Regular', 3: family + ' 1.0', 4: family, 5: 'Version 1.0', 6: family.replace(' ', '')}
recs, store = b'', b''
for i, s in sorted(names.items()): e = s.encode('utf-16-be'); recs += struct.pack('>HHHHHH', 3, 1, 0x409, i, len(e), len(store)); store += e
# letters that leave a hole next to each other move closer
KERN = {}
def kern(lefts, rights, by):
    for a in lefts:
        for b in rights:
            if a in index and b in index: KERN[index[a], index[b]] = by
if 'Sign' not in family.split()[-1:]:
    kern('AKR', 'TVWY', -44); kern('L', 'TVWY', -64); kern('TVWY', 'A', -46); kern('FP', 'A', -52); kern('FPTVWY', '.,', -74); kern('TY', 'acegoqsuvwxyz', -50); kern('VW', 'aceoq', -26); kern('rvwy', '.,', -56); kern('L', 'OCGQ', -18); kern('AKX', 'OCGQ', -18); kern('OCGQD', 'AXYT', -18); kern('f', 'aceoq', -14); kern('kx', 'ceoq', -12); kern('t', 't', 8); kern('T', 'O', -16); kern('7', '.,', -60); kern('1', '1', 10)
pairs = sorted(KERN.items()); np = len(pairs)
if np: q = 2 ** int(math.log2(np)); kern_ = struct.pack('>HHHHHHHHH', 0, 1, 0, 14 + 6 * np, 1, np, q * 6, int(math.log2(q)), (np - q) * 6) + b''.join(struct.pack('>HHh', a, b, v) for (a, b), v in pairs)
adv = [G[n].advance for n in order]; lsb = [(G[n].box(G)[0]) for n in order]
T = {
    'OS/2': struct.pack('>HhHHHhhhhhhhhhhh10sIIII4sHHHhhhHHIIhhHHH', 4, sum(adv) // len(adv), 600, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 260, 0, b'\0' * 10, 7, 0, 0, 0, b'NONE', 0x40, min(c for c, _ in codes), max(c for c, _ in codes), ASC, DESC, 0, ASC, -DESC, 1, 0, X, CAP, 0, 32, 2),
    'cmap': struct.pack('>HHHHIHHI', 0, 2, 0, 3, 20, 3, 1, 20) + sub,
    'glyf': glyf,
    'head': struct.pack('>IIIIHHQQhhhhHHhhh', 0x10000, 0x10000, 0, 0x5F0F3CF5, 0b1011, UPM, 3881000000, 3881000000, *bbox, 0, 8, 2, 1, 0),
    'hhea': struct.pack('>IhhhHhhhhhhhhhhhH', 0x10000, ASC, DESC, 0, max(adv), min(lsb), 0, bbox[2], 1, 0, 0, 0, 0, 0, 0, 0, len(order)),
    'hmtx': b''.join(struct.pack('>Hh', a, l) for a, l in zip(adv, lsb)),
    'loca': b''.join(struct.pack('>I', o) for o in loca),
    'maxp': struct.pack('>IHHHHHHHHHHHHHH', 0x10000, len(order), max(map(count, flat)), max(len(g.contours) for g in flat), max(sum(count(G[n]) for n, _, _ in g.parts) for g in comp), max(sum(len(G[n].contours) for n, _, _ in g.parts) for g in comp), 2, 0, 0, 0, 0, 0, 0, 3, 1),
    'name': struct.pack('>HHH', 0, len(names), 6 + len(recs)) + recs + store,
    'post': struct.pack('>IIhhIIIII', 0x30000, 0, -100, 60, 0, 0, 0, 0, 0),
}
if np: T['kern'] = kern_
pad = lambda d: d + b'\0' * (-len(d) % 4)
csum = lambda d: sum(struct.unpack(f'>{len(pad(d)) // 4}I', pad(d))) & 0xFFFFFFFF
tags = sorted(T); nt = len(tags); p = 2 ** int(math.log2(nt)); off = 12 + 16 * nt; dirs, body = b'', b''
for t in tags: dirs += struct.pack('>4sIII', t.encode(), csum(T[t]), off + len(body), len(T[t])); body += pad(T[t])
sfnt = struct.pack('>IHHHH', 0x10000, nt, p * 16, int(math.log2(p)), (nt - p) * 16) + dirs + body
adj = (0xB1B0AFBA - csum(sfnt)) & 0xFFFFFFFF; T['head'] = T['head'][:8] + struct.pack('>I', adj) + T['head'][12:]
off = 44 + 20 * nt; dirs, body = b'', b''
for t in tags:
    raw = T[t]; z = zlib.compress(raw, 9); z = z if len(z) < len(raw) else raw
    dirs += struct.pack('>4sIIII', t.encode(), off + len(body), len(z), len(raw), csum(raw if t != 'head' else raw[:8] + b'\0' * 4 + raw[12:])); body += pad(z)
total = 12 + 16 * nt + sum(len(pad(T[t])) for t in tags)
open(out, 'wb').write(struct.pack('>4sIIHHIHHIIIII', b'wOFF', 0x10000, 44 + len(dirs) + len(body), nt, 0, total, 1, 0, 0, 0, 0, 0, 0) + dirs + body)
print(out, len(order), 'glyphs', 44 + len(dirs) + len(body), 'bytes')
