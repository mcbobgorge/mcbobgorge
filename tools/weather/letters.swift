// Draws the lettering of the weather page and prints every glyph's outline as JSON.
//   swiftc -O letters.swift -o letters && ./letters text|sign > out.json
// A letter is a few strokes: lines through points, where each point has the radius of its corner.
// In the `sign` cut, slanted strokes climb in steps, like the ledges of a cholet.
import CoreGraphics
import Foundation

let sign = CommandLine.arguments.contains("sign"), inline = CommandLine.arguments.contains("inline")
let stepped = CommandLine.arguments.contains("stepped")
let w: CGFloat = sign ? 156 : 112        // width of a stroke
let h = w / 2, CAP: CGFloat = 700, X: CGFloat = 512, DEEP: CGFloat = -186
typealias P = (CGFloat, CGFloat, CGFloat)

var glyphs: [[String: Any]] = []
var ink = CGMutablePath(), hollow = CGMutablePath()

func corner(_ path: CGMutablePath, _ a: CGPoint, _ p: CGPoint, _ b: CGPoint, _ r: CGFloat) {
  if r <= 0 { path.addLine(to: p); return }
  func toward(_ q: CGPoint, _ d: CGFloat) -> CGPoint { let l = hypot(q.x - p.x, q.y - p.y); return CGPoint(x: p.x + (q.x - p.x) / l * d, y: p.y + (q.y - p.y) / l * d) }
  let k: CGFloat = 0.40 // a little squarer than a circle
  path.addLine(to: toward(a, r)); path.addCurve(to: toward(b, r), control1: toward(a, r * k), control2: toward(b, r * k))
}
/// A stroke through points.
func line(_ pts: [P], closed: Bool = false, width: CGFloat? = nil) {
  let path = CGMutablePath(), q = pts.map { CGPoint(x: $0.0, y: $0.1) }, n = q.count
  if closed {
    path.move(to: CGPoint(x: (q[n - 1].x + q[0].x) / 2, y: (q[n - 1].y + q[0].y) / 2))
    for i in 0..<n { corner(path, q[(i + n - 1) % n], q[i], q[(i + 1) % n], pts[i].2) }
    path.closeSubpath()
  } else {
    path.move(to: q[0])
    if n > 2 { for i in 1..<(n - 1) { corner(path, q[i - 1], q[i], q[i + 1], pts[i].2) } }
    path.addLine(to: q[n - 1])
  }
  let fat = path.copy(strokingWithWidth: width ?? w, lineCap: .butt, lineJoin: .miter, miterLimit: 12)
  ink = ink.union(fat, using: .winding).mutableCopy()!
  if inline { hollow = hollow.union(path.copy(strokingWithWidth: 34, lineCap: .butt, lineJoin: .miter, miterLimit: 12), using: .winding).mutableCopy()! }
}
func fill(_ pts: [(CGFloat, CGFloat)]) {
  let path = CGMutablePath(); path.move(to: CGPoint(x: pts[0].0, y: pts[0].1)); for p in pts.dropFirst() { path.addLine(to: CGPoint(x: p.0, y: p.1)) }; path.closeSubpath()
  ink = ink.union(path, using: .winding).mutableCopy()!
}
func dot(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat? = nil) {
  let s = r ?? w * 0.58
  line([(x - s / 2, y - s / 2, s * 0.49), (x + s / 2, y - s / 2, s * 0.49), (x + s / 2, y + s / 2, s * 0.49), (x - s / 2, y + s / 2, s * 0.49)], closed: true, width: s)
  fill([(x - s / 2, y - s / 2), (x + s / 2, y - s / 2), (x + s / 2, y + s / 2), (x - s / 2, y + s / 2)])
}
func cut(_ x0: CGFloat, _ y0: CGFloat, _ x1: CGFloat, _ y1: CGFloat) { ink = ink.intersection(CGPath(rect: CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0), transform: nil), using: .winding).mutableCopy()! }
/// A slanted stroke, whose ends are flat at its first and last height. In the sign cut it climbs in steps.
func slant(_ a: (CGFloat, CGFloat), _ b: (CGFloat, CGFloat), steps: Int = 3, width: CGFloat? = nil, flatTop: Bool = true) {
  if stepped && steps > 0 {
    var pts: [P] = [(a.0, a.1, 0)]
    let n = CGFloat(steps)
    for i in 0..<steps {
      let t = CGFloat(i), y1 = a.1 + (b.1 - a.1) * (t + 1) / (n + 1), x0 = a.0 + (b.0 - a.0) * t / n, x1 = a.0 + (b.0 - a.0) * (t + 1) / n
      pts.append((x0, y1, 0)); pts.append((x1, y1, 0))
    }
    pts.append((b.0, b.1, 0)); line(pts, width: width); return
  }
  let saved = ink; ink = CGMutablePath()
  let dx = b.0 - a.0, dy = b.1 - a.1, e: CGFloat = 0.5
  let ww = (width ?? w) * abs(dy) / hypot(dx, dy) * 1.06 // as wide along the baseline as an upright stroke, nearly
  line([(a.0 - dx * e, a.1 - dy * e, 0), (b.0 + dx * e, b.1 + dy * e, 0)], width: ww)
  cut(-2000, min(a.1, b.1), 3000, max(a.1, b.1))
  ink = ink.union(saved, using: .winding).mutableCopy()!
}

let side: [Character: CGFloat] = sign ? ["s": 44, "r": 34, "d": 12, "0": 0] : ["s": 58, "r": 42, "d": 13, "0": 0]
func glyph(_ name: String, _ code: Int, _ wide: CGFloat, _ sides: String = "ss", _ draw: (CGFloat) -> Void) {
  let width = wide == w ? wide : w + (wide - w) * (sign ? 1 : 0.88) // the cut for small text is a little narrower
  ink = CGMutablePath(); hollow = CGMutablePath(); draw(width)
  if inline { ink = ink.subtracting(hollow, using: .winding).mutableCopy()! }
  var contours: [[[String: Any]]] = [], now: [[String: Any]] = []
  let xy = { (p: CGPoint) -> [CGFloat] in [(p.x * 100).rounded() / 100, (p.y * 100).rounded() / 100] }
  ink.applyWithBlock { e in
    let p = e.pointee.points
    switch e.pointee.type {
    case .moveToPoint: if !now.isEmpty { contours.append(now) }; now = [["t": "M", "p": [xy(p[0])]]]
    case .addLineToPoint: now.append(["t": "L", "p": [xy(p[0])]])
    case .addQuadCurveToPoint: now.append(["t": "Q", "p": [xy(p[0]), xy(p[1])]])
    case .addCurveToPoint: now.append(["t": "C", "p": [xy(p[0]), xy(p[1]), xy(p[2])]])
    case .closeSubpath: contours.append(now); now = []
    @unknown default: break
    }
  }
  if !now.isEmpty { contours.append(now) }
  let s = Array(sides)
  glyphs.append(["name": name, "code": code, "width": width, "left": side[s[0]]!, "right": side[s[1]]!, "contours": contours])
}
func letter(_ c: Character, _ width: CGFloat, _ sides: String = "ss", _ draw: (CGFloat) -> Void) { glyph(String(c), Int(c.unicodeScalars.first!.value), width, sides, draw) }

let T = CAP - h, B = h, L = h, M: CGFloat = 356   // centre lines: top, bottom, left, middle
let big: CGFloat = sign ? 150 : 205               // radius of a large corner
let end: CGFloat = sign ? 190 : 176               // how far the arms of C and S reach back

// ---------------------------------------------------------------- capitals

letter("A", sign ? 680 : 630, stepped ? "ss" : "dd") { W in
  if stepped {
    line([(L, 0, 0), (L, 250, 0), (L + 82, 250, 0), (L + 82, 470, 0), (L + 166, 470, 0), (L + 166, T, 0), (W - L - 166, T, 0), (W - L - 166, 470, 0), (W - L - 82, 470, 0), (W - L - 82, 250, 0), (W - L, 250, 0), (W - L, 0, 0)])
    line([(L, 196, 0), (W - L, 196, 0)], width: 110)
  } else {
    slant((h * 1.08, 0), (W / 2 - 22, CAP)); slant((W - h * 1.08, 0), (W / 2 + 22, CAP))
    line([(150, 196, 0), (W - 150, 196, 0)], width: w * 0.94)
  }
}
letter("B", sign ? 590 : 570, "sr") { W in
  let R = W - h
  line([(L, 0, 0), (L, CAP, 0)])
  line([(L, T, 0), (R - 20, T, 150), (R - 20, M + 6, 150), (L, M + 6, 0)]); line([(L, M + 6, 0), (R, M + 6, 160), (R, B, 160), (L, B, 0)])
}
letter("C", sign ? 590 : 590, "rr") { W in let R = W - h; line([(R, CAP - end - h * 0.4, 0), (R, T, big), (L, T, big), (L, B, big), (R, B, big), (R, end + h * 0.4, 0)]) }
letter("D", 610, "sr") { W in let R = W - h; line([(L, B, 0), (L, T, 0), (R, T, big + 20), (R, B, big + 20)], closed: true) }
letter("E", 510, "sd") { W in line([(W, T, 0), (L, T, 0), (L, B, 0), (W, B, 0)]); line([(L, M, 0), (W - 46, M, 0)]) }
letter("F", 490, "sd") { W in line([(W, T, 0), (L, T, 0), (L, 0, 0)]); line([(L, M - 14, 0), (W - 46, M - 14, 0)]) }
letter("G", 610, "rs") { W in let R = W - h; line([(R, CAP - end - h * 0.4, 0), (R, T, big), (L, T, big), (L, B, big), (R, B, big), (R, M - 20, 0), (W * 0.55, M - 20, 0)]) }
letter("H", 610) { W in line([(L, 0, 0), (L, CAP, 0)]); line([(W - h, 0, 0), (W - h, CAP, 0)]); line([(L, M, 0), (W - h, M, 0)]) }
letter("I", w) { W in line([(L, 0, 0), (L, CAP, 0)]) }
letter("J", 500, "ds") { W in let R = W - h; line([(R, CAP, 0), (R, B, big), (L, B, big), (L, 210, 0)]) }
letter("K", sign ? 620 : 600, "sd") { W in
  line([(L, 0, 0), (L, CAP, 0)])
  if stepped { line([(L, M, 0), (L + 180, M, 0), (L + 180, M + 130, 0), (L + 300, M + 130, 0), (L + 300, CAP, 0)]); line([(L + 180, M, 0), (L + 180, M - 130, 0), (W - h, M - 130, 0), (W - h, 0, 0)]) } else {
    slant((L + 20, 262), (W - h * 1.16, CAP)); let s = ink; ink = CGMutablePath(); slant((W - h * 1.1, 0), (L + 150, CAP)); cut(0, 0, 2000, 420); ink = ink.union(s, using: .winding).mutableCopy()!
  }
}
letter("L", 480, "sd") { W in line([(L, CAP, 0), (L, B, 0), (W, B, 0)]) }
letter("M", sign ? 800 : 740) { W in
  line([(L, 0, 0), (L, CAP, 0)]); line([(W - h, 0, 0), (W - h, CAP, 0)])
  if stepped { line([(L, T, 0), (L + 130, T, 0), (L + 130, T - 150, 0), (L + 225, T - 150, 0), (L + 225, T - 300, 0), (W - L - 225, T - 300, 0), (W - L - 225, T - 150, 0), (W - L - 130, T - 150, 0), (W - L - 130, T, 0), (W - L, T, 0)], width: w * 0.86) } else {
    slant((W / 2 - 4, 190), (h * 1.05, CAP), width: w * 0.96); slant((W / 2 + 4, 190), (W - h * 1.05, CAP), width: w * 0.96)
  }
}
letter("N", sign ? 650 : 620) { W in
  line([(L, 0, 0), (L, CAP, 0)]); line([(W - h, 0, 0), (W - h, CAP, 0)])
  if stepped { line([(L, T, 0), (L + 130, T, 0), (L + 130, T - 180, 0), (W / 2, T - 180, 0), (W / 2, B + 180, 0), (W - L - 130, B + 180, 0), (W - L - 130, B, 0), (W - L, B, 0)], width: w * 0.86) } else { slant((W - h * 1.12, 0), (h * 1.12, CAP)) }
}
letter("O", 620, "rr") { W in let R = W - h; line([(L, B, big), (L, T, big), (R, T, big), (R, B, big)], closed: true) }
letter("P", 560, "sr") { W in let R = W - h; line([(L, 0, 0), (L, T, 0), (R, T, 175), (R, 268, 175), (L, 268, 0)]) }
letter("Q", 620, "rr") { W in let R = W - h; line([(L, B, big), (L, T, big), (R, T, big), (R, B, big)], closed: true); if stepped { line([(W * 0.56, 210, 0), (W * 0.74, 210, 0), (W * 0.74, 40, 0), (W + 30, 40, 0)], width: 104) } else { slant((W - 10, -60), (W * 0.52, 250)) } }
letter("R", sign ? 600 : 580, "sd") { W in
  let R = W - h - 14; line([(L, 0, 0), (L, T, 0), (R, T, 170), (R, 292, 170), (L, 292, 0)])
  if stepped { line([(W * 0.46, 292, 0), (W * 0.46, 170, 0), (W - h, 170, 0), (W - h, 0, 0)]) } else { slant((W - h * 1.12, 0), (W * 0.44, 320)) }
}
letter("S", sign ? 580 : 560, "rr") { W in
  let R = W - h, r: CGFloat = sign ? 120 : 150
  line([(R, CAP - end + 4, 0), (R, T, r), (L, T, r), (L, M, r), (R, M, r), (R, B, r), (L, B, r), (L, end - 4, 0)])
}
letter("T", 560, "dd") { W in line([(0, T, 0), (W, T, 0)]); line([(W / 2, 0, 0), (W / 2, CAP, 0)]) }
letter("U", 610) { W in let R = W - h; line([(L, CAP, 0), (L, B, big), (R, B, big), (R, CAP, 0)]) }
letter("V", sign ? 640 : 620, stepped ? "ss" : "dd") { W in
  if stepped { line([(L, CAP, 0), (L, 450, 0), (L + 82, 450, 0), (L + 82, 230, 0), (L + 166, 230, 0), (L + 166, B, 0), (W - L - 166, B, 0), (W - L - 166, 230, 0), (W - L - 82, 230, 0), (W - L - 82, 450, 0), (W - L, 450, 0), (W - L, CAP, 0)]) } else { slant((W / 2 - 20, 0), (h * 1.08, CAP)); slant((W / 2 + 20, 0), (W - h * 1.08, CAP)) }
}
letter("W", sign ? 860 : 860, stepped ? "ss" : "dd") { W in
  if stepped { line([(L, CAP, 0), (L, 250, 0), (L + 90, 250, 0), (L + 90, B, 0), (W / 2 - 60, B, 0), (W / 2 - 60, 230, 0), (W / 2, 230, 0), (W / 2, 560, 0)], width: w * 0.9); line([(W - L, CAP, 0), (W - L, 250, 0), (W - L - 90, 250, 0), (W - L - 90, B, 0), (W / 2 + 60, B, 0), (W / 2 + 60, 230, 0), (W / 2, 230, 0)], width: w * 0.9) } else {
    slant((228, 0), (h * 1.05, CAP), width: w * 0.97); slant((228, 0), (W / 2, CAP), width: w * 0.97); slant((W - 228, 0), (W / 2, CAP), width: w * 0.97); slant((W - 228, 0), (W - h * 1.05, CAP), width: w * 0.97)
  }
}
letter("X", sign ? 620 : 600, stepped ? "ss" : "dd") { W in
  if stepped { for s in [CGFloat(0), W] { let d: CGFloat = s == 0 ? 1 : -1; line([(s + d * L, CAP, 0), (s + d * L, 560, 0), (s + d * (L + 110), 560, 0), (s + d * (L + 110), M, 0), (W / 2, M, 0), (s + d * (L + 110), M, 0), (s + d * (L + 110), 140, 0), (s + d * L, 140, 0), (s + d * L, 0, 0)], width: w * 0.94) } } else { slant((h * 1.15, 0), (W - h * 1.15, CAP)); slant((W - h * 1.15, 0), (h * 1.15, CAP)) }
}
letter("Y", sign ? 620 : 600, stepped ? "ss" : "dd") { W in
  if stepped { line([(L, CAP, 0), (L, 520, 0), (L + 100, 520, 0), (L + 100, 330, 0), (W - L - 100, 330, 0), (W - L - 100, 520, 0), (W - L, 520, 0), (W - L, CAP, 0)]); line([(W / 2, 0, 0), (W / 2, 330, 0)]) } else { slant((W / 2 - 4, 262), (h * 1.12, CAP)); slant((W / 2 + 4, 262), (W - h * 1.12, CAP)); line([(W / 2, 0, 0), (W / 2, 300, 0)]) }
}
letter("Z", sign ? 580 : 560, "rr") { W in
  line([(0, T, 0), (W, T, 0)]); line([(0, B, 0), (W, B, 0)])
  if stepped { line([(W - h, T, 0), (W - h, M + 96, 0), (W / 2, M + 96, 0), (W / 2, M - 104, 0), (L, M - 104, 0), (L, B, 0)], width: w * 0.9) } else { slant((h * 1.25, 0), (W - h * 1.25, CAP)) }
}

// ---------------------------------------------------------------- small letters

let t = X - h, rr: CGFloat = sign ? 124 : 158
letter("a", 500, "rs") { W in let R = W - h; line([(h + 20, X - 120, 0), (h + 20, t, 120), (R, t, rr), (R, 0, 0)]); line([(R, 292, 0), (L, 292, 118), (L, B, 118), (R, B, 60), (R, 200, 0)]) }
letter("b", 530, "sr") { W in let R = W - h; line([(L, CAP + 20, 0), (L, 0, 0)]); line([(L, B, 0), (L, t, 0), (R, t, rr + 14), (R, B, rr + 14)], closed: true) }
letter("c", 480, "rd") { W in let R = W - h; line([(R, X - 148, 0), (R, t, rr), (L, t, rr), (L, B, rr), (R, B, rr), (R, 148, 0)]) }
letter("d", 530, "rs") { W in let R = W - h; line([(R, CAP + 20, 0), (R, 0, 0)]); line([(L, B, rr + 14), (L, t, rr + 14), (R, t, 0), (R, B, 0)], closed: true) }
letter("e", 520, "rr") { W in let R = W - h; line([(L, 250, 0), (R, 250, 0), (R, t, rr), (L, t, rr), (L, B, rr), (R - 6, B, rr * 0.8), (R - 6, 140, 0)]) }
letter("f", 360, "dd") { W in line([(W, CAP + 20 - h, 0), (118 + h, CAP + 20 - h, 120), (118 + h, 0, 0)]); line([(0, X - h, 0), (W - 14, X - h, 0)], width: w * 0.92) }
letter("g", 530, "rs") { W in let R = W - h; line([(L, B, rr + 14), (L, t, rr + 14), (R, t, 0), (R, B, 0)], closed: true); line([(R, X, 0), (R, DEEP + h, rr), (h + 20, DEEP + h, 90), (h + 20, DEEP + w + 14, 0)]) }
letter("h", 510) { W in let R = W - h; line([(L, CAP + 20, 0), (L, 0, 0)]); line([(L, t, 0), (R, t, rr), (R, 0, 0)]) }
letter("i", w) { W in line([(L, 0, 0), (L, X, 0)]); dot(L, 655, w * 0.62) }
letter("j", 190, "ds") { W in let R = W - h; line([(R, X, 0), (R, DEEP + h, 90), (0, DEEP + h, 0)]); dot(R, 655, w * 0.62) }
letter("k", 490, "sd") { W in line([(L, CAP + 20, 0), (L, 0, 0)]); if stepped { line([(L, 236, 0), (L + 130, 236, 0), (L + 130, 340, 0), (W - h - 20, 340, 0), (W - h - 20, X, 0)]); line([(L + 130, 236, 0), (L + 130, 150, 0), (W - h, 150, 0), (W - h, 0, 0)]) } else { slant((L + 20, 178), (W - h * 1.25, X)); let s = ink; ink = CGMutablePath(); slant((W - h * 1.18, 0), (L + 92, X)); cut(0, 0, 2000, 306); ink = ink.union(s, using: .winding).mutableCopy()! } }
letter("l", w + 60, "sd") { W in line([(L, CAP + 20, 0), (L, B, 70), (W, B, 0)]) }
letter("m", sign ? 800 : 770) { W in let R = W - h; line([(L, 0, 0), (L, X, 0)]); line([(L, t, 0), (W / 2, t, 130), (W / 2, 0, 0)]); line([(W / 2 - 60, t, 0), (R, t, 130), (R, 0, 0)]) }
letter("n", 510) { W in let R = W - h; line([(L, 0, 0), (L, X, 0)]); line([(L, t, 0), (R, t, rr), (R, 0, 0)]) }
letter("o", 530, "rr") { W in let R = W - h; line([(L, B, rr + 14), (L, t, rr + 14), (R, t, rr + 14), (R, B, rr + 14)], closed: true) }
letter("p", 530, "sr") { W in let R = W - h; line([(L, DEEP, 0), (L, X, 0)]); line([(L, B, 0), (L, t, 0), (R, t, rr + 14), (R, B, rr + 14)], closed: true) }
letter("q", 530, "rs") { W in let R = W - h; line([(R, DEEP, 0), (R, X, 0)]); line([(L, B, rr + 14), (L, t, rr + 14), (R, t, 0), (R, B, 0)], closed: true) }
letter("r", 350, "sd") { W in line([(L, 0, 0), (L, X, 0)]); line([(L, 250, 0), (L, t, 130), (W, t, 0)]) }
letter("s", 460, "rr") { W in let R = W - h, r: CGFloat = 104; line([(R, X - 128, 0), (R, t, r), (L, t, r), (L, 258, r), (R, 258, r), (R, B, r), (L, B, r), (L, 128, 0)], width: w * 0.96) }
letter("t", 370, "dd") { W in line([(112 + h, CAP - 40, 0), (112 + h, B, 104), (W, B, 0)]); line([(0, X - h, 0), (W - 10, X - h, 0)], width: w * 0.92) }
letter("u", 510) { W in let R = W - h; line([(L, X, 0), (L, B, rr), (R, B, 0)]); line([(R, X, 0), (R, 0, 0)]) }
letter("v", 510, "dd") { W in if stepped { line([(L, X, 0), (L, 260, 0), (L + 90, 260, 0), (L + 90, B, 0), (W - L - 90, B, 0), (W - L - 90, 260, 0), (W - L, 260, 0), (W - L, X, 0)]) } else { slant((W / 2 - 16, 0), (h * 1.12, X)); slant((W / 2 + 16, 0), (W - h * 1.12, X)) } }
letter("w", 740, "dd") { W in
  if stepped { line([(L, X, 0), (L, B, 0), (W - L, B, 0), (W - L, X, 0)]); line([(W / 2, B, 0), (W / 2, X - 90, 0)]) } else { slant((196, 0), (h * 1.08, X), width: w * 0.96); slant((196, 0), (W / 2, X), width: w * 0.96); slant((W - 196, 0), (W / 2, X), width: w * 0.96); slant((W - 196, 0), (W - h * 1.08, X), width: w * 0.96) }
}
letter("x", 510, "dd") { W in if stepped { for s in [CGFloat(0), W] { let d: CGFloat = s == 0 ? 1 : -1; line([(s + d * L, X, 0), (s + d * L, 380, 0), (s + d * (L + 80), 380, 0), (s + d * (L + 80), 256, 0), (W / 2, 256, 0), (s + d * (L + 80), 256, 0), (s + d * (L + 80), 130, 0), (s + d * L, 130, 0), (s + d * L, 0, 0)]) } } else { slant((h * 1.2, 0), (W - h * 1.2, X)); slant((W - h * 1.2, 0), (h * 1.2, X)) } }
letter("y", 510, "dd") { W in if stepped { let R = W - h; line([(L, X, 0), (L, B + 60, 0), (R, B + 60, 0)]); line([(R, X, 0), (R, DEEP + h, 0), (40, DEEP + h, 0)]) } else { let low = DEEP; slant((W / 2 - 92, low), (W - h * 1.12, X)); let s = ink; ink = CGMutablePath(); slant((W / 2 + 62, -60), (h * 1.12, X)); let m = ink; ink = CGMutablePath(); fill([(-50, X), (W - h * 2, X), (W / 2 + 34, 60), (W / 2 - 66, -60), (-50, -60)]); ink = ink.intersection(m, using: .winding).mutableCopy()!; ink = ink.union(s, using: .winding).mutableCopy()! } }
letter("z", 460, "rr") { W in line([(0, t, 0), (W, t, 0)]); line([(0, B, 0), (W, B, 0)]); if stepped { line([(W - h, t, 0), (W - h, 300, 0), (L, 210, 0), (L, B, 0)]) } else { slant((h * 1.3, 0), (W - h * 1.3, X)) } }

// ---------------------------------------------------------------- figures, all as wide

let F: CGFloat = sign ? 570 : 530
func figure(_ c: Character, _ draw: (CGFloat) -> Void) { letter(c, F, "rr", draw) }
let fr: CGFloat = sign ? 140 : 178
figure("0") { W in let R = W - h; line([(L, B, fr), (L, T, fr), (R, T, fr), (R, B, fr)], closed: true) }
figure("1") { W in let x = W * 0.56; line([(x, 0, 0), (x, CAP, 0)]); if stepped { line([(x, T, 0), (x - 120, T, 0), (x - 120, T - 110, 0), (x - 215, T - 110, 0)], width: w * 0.9) } else { slant((x - 176, 520), (x + 10, CAP)) }; line([(x - 168, B, 0), (x + 168, B, 0)], width: w * 0.94) }
figure("2") { W in
  let R = W - h
  if stepped { line([(L, CAP - end, 0), (L, T, 120), (R, T, 120), (R, 420, 0), (W / 2 + 30, 420, 0), (W / 2 + 30, 250, 0), (L, 250, 0), (L, B, 0), (W, B, 0)]) } else { line([(L, CAP - end, 0), (L, T, 160), (R, T, 160), (R, 412, 190), (L + 6, 110, 40), (L + 6, 0, 0)]); line([(0, B, 0), (W, B, 0)]) }
}
figure("3") { W in let R = W - h; line([(L, CAP - end + 20, 0), (L, T, 140), (R - 12, T, 140), (R - 12, M + 8, 140), (W * 0.34, M + 8, 0)]); line([(W * 0.34, M + 8, 0), (R, M + 8, 140), (R, B, 140), (L, B, 140), (L, end - 20, 0)]) }
figure("4") { W in let x = W - h - 64; line([(x, 0, 0), (x, CAP, 0)]); line([(0, 196, 0), (W, 196, 0)], width: w * 0.94); if stepped { line([(L, 196, 0), (L, 360, 0), (L + 96, 360, 0), (L + 96, 530, 0), (L + 190, 530, 0), (L + 190, T, 0), (x, T, 0)], width: w * 0.9) } else { slant((h * 1.0, 170), (x - 6, CAP)) } }
figure("5") { W in let R = W - h; line([(W - 30, T, 0), (L + 14, T, 0), (L + 4, M + 62, 0), (R, M + 62, 160), (R, B, 160), (L, B, 150), (L, end - 30, 0)]) }
figure("6") { W in let R = W - h; line([(R - 10, CAP - end + 30, 0), (R - 10, T, 150), (L, T, fr), (L, B, fr), (R, B, 160), (R, M + 56, 160), (L, M + 56, 0)]) }
figure("7") { W in if stepped { line([(0, T, 0), (W - h, T, 0), (W - h, 440, 0), (W / 2 + 40, 440, 0), (W / 2 + 40, 220, 0), (W / 2 - 50, 220, 0), (W / 2 - 50, 0, 0)]) } else { line([(0, T, 0), (W - 20, T, 0)]); slant((W * 0.34, 0), (W - h * 1.24, CAP)) } }
figure("8") { W in let R = W - h; line([(L + 10, M + 8, 138), (L + 10, T, 138), (R - 10, T, 138), (R - 10, M + 8, 138)], closed: true); line([(L, B, 150), (L, M + 8, 150), (R, M + 8, 150), (R, B, 150)], closed: true) }
figure("9") { W in let R = W - h; line([(L + 10, end - 30, 0), (L + 10, B, 150), (R, B, fr), (R, T, fr), (L, T, 160), (L, M - 56, 160), (R, M - 56, 0)]) }

// ---------------------------------------------------------------- signs

let pd = sign ? w * 0.72 : w * 0.66
glyph("space", 32, sign ? 210 : 215, "00") { _ in }
letter(".", pd * 2) { W in dot(W / 2, pd, pd) }
letter(",", pd * 2) { W in dot(W / 2, pd, pd); fill([(W / 2 - pd, pd * 0.9), (W / 2 + pd, pd * 0.9), (W / 2 - pd * 0.1, -130), (W / 2 - pd * 0.95, -130)]) }
letter(":", pd * 2) { W in dot(W / 2, pd, pd); dot(W / 2, X - pd, pd) }
letter(";", pd * 2) { W in dot(W / 2, X - pd, pd); dot(W / 2, pd, pd); fill([(W / 2 - pd, pd * 0.9), (W / 2 + pd, pd * 0.9), (W / 2 - pd * 0.1, -130), (W / 2 - pd * 0.95, -130)]) }
letter("!", pd * 2) { W in dot(W / 2, pd, pd); line([(W / 2, 250, 0), (W / 2, CAP, 0)]) }
letter("?", 480, "rr") { W in let R = W - h; line([(L, CAP - end + 20, 0), (L, T, 140), (R, T, 140), (R, M + 10, 140), (W / 2, M + 10, 60), (W / 2, 226, 0)]); dot(W / 2, pd, pd) }
letter("-", 330, "rr") { W in line([(0, 268, 0), (W, 268, 0)], width: w * 0.92) }
glyph("endash", 0x2013, 470, "rr") { W in line([(0, 268, 0), (W, 268, 0)], width: w * 0.92) }
glyph("minus", 0x2212, 430, "rr") { W in line([(0, M, 0), (W, M, 0)], width: w * 0.92) }
letter("+", 430, "rr") { W in line([(0, M, 0), (W, M, 0)], width: w * 0.92); line([(W / 2, M - W / 2, 0), (W / 2, M + W / 2, 0)], width: w * 0.92) }
letter("=", 430, "rr") { W in line([(0, M + 96, 0), (W, M + 96, 0)], width: w * 0.86); line([(0, M - 96, 0), (W, M - 96, 0)], width: w * 0.86) }
letter("/", 400, "dd") { W in slant((h, -60), (W - h, 760), steps: 4) }
letter("(", 250, "rd") { W in line([(W, 790, 0), (L, 790, 190), (L, -90, 190), (W, -90, 0)], width: w * 0.94) }
letter(")", 250, "dr") { W in line([(0, 790, 0), (W - h, 790, 190), (W - h, -90, 190), (0, -90, 0)], width: w * 0.94) }
letter("'", w * 0.9) { W in line([(W / 2, 470, 0), (W / 2, CAP + 20, 0)], width: w * 0.9) }
glyph("quoteright", 0x2019, pd * 2) { W in dot(W / 2, CAP - pd, pd); fill([(W / 2 - pd, CAP - pd * 1.1), (W / 2 + pd, CAP - pd * 1.1), (W / 2 - pd * 0.1, CAP - pd * 2 - 130), (W / 2 - pd * 0.95, CAP - pd * 2 - 130)]) }
letter("\"", w * 2.3) { W in line([(w * 0.45, 470, 0), (w * 0.45, CAP + 20, 0)], width: w * 0.9); line([(W - w * 0.45, 470, 0), (W - w * 0.45, CAP + 20, 0)], width: w * 0.9) }
letter("&", 660, "rd") { W in line([(W * 0.80, M - 6, 0), (W * 0.80, B, 175), (L, B, 175), (L, M - 24, 130), (W * 0.60, M + 60, 90), (W * 0.60, T, 130), (L + 54, T, 130), (L + 54, M + 110, 60), (W - 40, -20, 0)], width: w * 0.94) ; cut(0, 0, 2000, CAP) }
letter("%", 800, "rr") { W in let k = w * 0.84, a = k / 2, s: CGFloat = 320; line([(a, CAP - s + a, 108), (a, CAP - a, 108), (s - a, CAP - a, 108), (s - a, CAP - s + a, 108)], closed: true, width: k); line([(W - s + a, a, 108), (W - s + a, s - a, 108), (W - a, s - a, 108), (W - a, a, 108)], closed: true, width: k); slant((W * 0.24, 0), (W * 0.76, CAP), steps: 4, width: k) }
glyph("degree", 0xB0, 320, "rr") { W in let k = w * 0.82, a = k / 2; line([(a, CAP - W + a, 108), (a, CAP - a, 108), (W - a, CAP - a, 108), (W - a, CAP - W + a, 108)], closed: true, width: k) }
glyph("middot", 0xB7, pd * 2) { W in dot(W / 2, M, pd) }
glyph("bullet", 0x2022, pd * 3) { W in dot(W / 2, M, pd * 1.5) }
glyph("mu", 0xB5, 510) { W in let R = W - h; line([(L, X, 0), (L, DEEP, 0)]); line([(L, 200, 0), (L, B, rr), (R, B, 0)]); line([(R, X, 0), (R, 0, 0)]) }
glyph("threesuperior", 0xB3, 300, "rr") { W in let k = w * 0.78, a = k / 2, y: CGFloat = 340; line([(0, CAP + 20 - a, 0), (W - a, CAP + 20 - a, 90), (W - a, y + 190, 90), (W * 0.3, y + 190, 0)], width: k); line([(W * 0.3, y + 190, 0), (W - a, y + 190, 90), (W - a, y + a, 90), (0, y + a, 0)], width: k) }
glyph("triangle", 0x25B2, 560, "dd") { W in fill([(0, 40), (W, 40), (W / 2, 620)]) }
glyph("arrowup", 0x2191, 960, "00") { W in let c = W / 2; fill([(c, 712), (c + 263, 341), (c + 102, 341), (c + 102, -13), (c - 102, -13), (c - 102, 341), (c - 263, 341)]) } // for the wind; its middle is where it turns
glyph("triangledown", 0x25BC, 560, "dd") { W in fill([(0, 620), (W, 620), (W / 2, 40)]) }
glyph("copyright", 0xA9, 720, "rr") { W in let k = w * 0.62, a = k / 2; line([(a, a, 250), (a, CAP - a, 250), (W - a, CAP - a, 250), (W - a, a, 250)], closed: true, width: k); line([(W * 0.68, 430, 0), (W * 0.68, 500, 70), (W * 0.32, 500, 70), (W * 0.32, 200, 70), (W * 0.68, 200, 70), (W * 0.68, 270, 0)], width: k * 1.1) }

// ---------------------------------------------------------------- parts that other letters are made with

glyph("dotlessi", 0x131, w) { W in line([(L, 0, 0), (L, X, 0)]) }
glyph("AE", 0xC6, 860, "dd") { W in if stepped { line([(L, 0, 0), (L, 300, 0), (L + 110, 300, 0), (L + 110, T, 0), (W, T, 0)]) } else { slant((h * 1.1, 0), (400, CAP)); line([(360, T, 0), (W, T, 0)]) }; line([(456, CAP, 0), (456, B, 0), (W, B, 0)]); line([(456, M, 0), (W - 46, M, 0)]); line([(150, 190, 0), (456, 190, 0)], width: w * 0.94) }
glyph("OE", 0x152, 900, "rd") { W in line([(520, B, 0), (L, B, big), (L, T, big), (520, T, 0)]); line([(W, T, 0), (500, T, 0), (500, B, 0), (W, B, 0)]); line([(500, M, 0), (W - 46, M, 0)]) }
glyph("ae", 0xE6, 830, "rr") { W in let m = W * 0.5; line([(h + 20, X - 120, 0), (h + 20, t, 120), (m, t, 110), (m, B, 0)]); line([(m, 292, 0), (L, 292, 118), (L, B, 118), (m, B, 60)]); line([(m, 250, 0), (W - h, 250, 0), (W - h, t, rr), (m, t, 110), (m, B, rr), (W - h - 6, B, rr * 0.8), (W - h - 6, 140, 0)]) }
glyph("oe", 0x153, 880, "rr") { W in let m = W * 0.53; line([(L, B, rr), (L, t, rr), (m, t, rr), (m, B, rr)], closed: true); line([(m, 250, 0), (W - h, 250, 0), (W - h, t, rr), (m, t, 110), (m, B, rr), (W - h - 6, B, rr * 0.8), (W - h - 6, 140, 0)]) }
glyph("germandbls", 0xDF, 560, "sr") { W in let R = W - h; line([(L, 0, 0), (L, CAP + 20 - h, 170), (R - 50, CAP + 20 - h, 150), (R - 50, 380, 120), (W * 0.46, 380, 0)]); line([(W * 0.46, 380, 0), (R, 380, 150), (R, B, 150), (W * 0.42, B, 0)]) }
// accents, drawn over the middle of a letter at x = 0 and standing on y = 0
let aw = w * 0.84, ay: CGFloat = 118
func accent(_ name: String, _ code: Int, _ draw: @escaping () -> Void) { glyph(name, code, 0, "00") { _ in draw() } }
accent("acute", 0xB4) { fill([(-50, 0), (52, 0), (150, 150), (18, 150)]) }
accent("grave", 0x60) { fill([(50, 0), (-52, 0), (-150, 150), (-18, 150)]) }
accent("circumflex", 0x2C6) { fill([(-178, 0), (-58, 0), (0, 62), (58, 0), (178, 0), (56, 150), (-56, 150)]) }
accent("caron", 0x2C7) { fill([(-178, 150), (-58, 150), (0, 88), (58, 150), (178, 150), (56, 0), (-56, 0)]) }
accent("dieresis", 0xA8) { dot(-112, 62, 58); dot(112, 62, 58) }
accent("dotabove", 0x2D9) { dot(0, 62, 60) }
accent("macron", 0xAF) { line([(-160, 62, 0), (160, 62, 0)], width: 88) }
accent("breve", 0x2D8) { line([(-126, 160, 0), (-126, 40, 90), (126, 40, 90), (126, 160, 0)], width: 84) }
accent("ring", 0x2DA) { line([(-76, 20, 74), (-76, 172, 74), (76, 172, 74), (76, 20, 74)], closed: true, width: 66) }
accent("tilde", 0x2DC) { line([(-168, 10, 0), (-168, 100, 56), (-20, 100, 60), (20, 42, 60), (168, 42, 56), (168, 140, 0)], width: 80) }
accent("hungarumlaut", 0x2DD) { fill([(-130, 0), (-38, 0), (40, 150), (-78, 150)]); fill([(30, 0), (122, 0), (200, 150), (82, 150)]) }
accent("cedilla", 0xB8) { line([(0, 30, 0), (0, -62, 0), (70, -62, 50), (70, -168, 50), (-90, -168, 0)], width: 74) }
accent("ogonek", 0x2DB) { line([(60, 30, 0), (-20, -50, 50), (-20, -160, 60), (110, -160, 0)], width: 78) }
accent("commaaccent", 0x326) { fill([(-60, -60), (60, -60), (0, -200), (-84, -200)]) }

print(String(data: try! JSONSerialization.data(withJSONObject: glyphs, options: [.sortedKeys]), encoding: .utf8)!)
