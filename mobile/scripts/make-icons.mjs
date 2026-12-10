#!/usr/bin/env node
/**
 * DineHub icon generator — deterministic and dependency-free.
 *
 * Rasterizes the committed vector sources in mobile/assets into the PNGs that
 * Expo needs:
 *
 *   assets/icon.svg            -> assets/icon.png           1024x1024
 *   assets/adaptive-icon.svg   -> assets/adaptive-icon.png  1024x1024
 *   assets/adaptive-icon.svg   -> assets/splash-icon.png    1024x1024
 *   assets/adaptive-icon.svg   -> assets/favicon.png          48x48
 *
 * Why this exists: the brand vectors are the single source of truth and the
 * repository cannot carry binary PNGs through its text-only commit path, so the
 * PNGs are produced on demand from the vectors instead of being hand-copied.
 *
 * Implementation notes:
 *  - Node builtins only (node:zlib for the PNG deflate stream). No npm
 *    dependency, so `npm ci` stays untouched and there is no postinstall hook.
 *  - Own SVG reader covering exactly the primitives the two brand files use:
 *    <rect> (with rx), <circle>, <path> (M/L/H/V/C/Q/A/Z, absolute+relative),
 *    and <text>. Antialiasing is 4x4 supersampling.
 *  - <text> needs a font engine, which a dependency-free rasterizer cannot
 *    have, so the "DineHub" wordmark is drawn from the geometric glyph
 *    outlines below (bold weight, cap height 45 / x-height 34 / stem 9 in the
 *    62-unit em the brand file asks for). The mark itself — dome, eyes,
 *    antenna, base bar, rounded square — is pure vector and exact.
 *  - Output is byte-for-byte reproducible: no timestamps, no randomness.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const VIEW = 512; // every brand vector is authored on a 512x512 canvas
const SS = 4; // supersampling factor per axis

/* ------------------------------------------------------------------ */
/* SVG reading                                                         */
/* ------------------------------------------------------------------ */

const num = (v, d = 0) => (v === undefined || v === null || v === '' ? d : parseFloat(v));

function attrs(src) {
  const out = {};
  const re = /([a-zA-Z-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(src))) out[m[1]] = m[2];
  return out;
}

/** Returns the drawable items of an SVG document in painting order. */
function parseSvg(src) {
  const items = [];
  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
  let m;
  while ((m = textRe.exec(src))) {
    items.push({ at: m.index, kind: 'text', a: attrs(m[1]), content: m[2].trim() });
  }
  const shapeRe = /<(rect|circle|path)\b([^>]*?)\/?>/g;
  while ((m = shapeRe.exec(src))) {
    items.push({ at: m.index, kind: m[1], a: attrs(m[2]) });
  }
  items.sort((p, q) => p.at - q.at);
  return items;
}

function hex(color) {
  if (!color || color === 'none') return [0, 0, 0];
  const c = color.trim();
  const six = /^#([0-9a-fA-F]{6})$/.exec(c);
  if (six) {
    const v = parseInt(six[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  const three = /^#([0-9a-fA-F]{3})$/.exec(c);
  if (three) {
    const s = three[1];
    return [parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16)];
  }
  return [0, 0, 0];
}

/* ------------------------------------------------------------------ */
/* Geometry: every primitive is flattened to closed point contours      */
/* ------------------------------------------------------------------ */

function circlePts(cx, cy, r) {
  const n = Math.max(24, Math.min(720, Math.ceil((2 * Math.PI * r) / 1.5)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function roundRectPts(x, y, w, h, r) {
  r = Math.min(r || 0, w / 2, h / 2);
  if (!r) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const pts = [];
  const corner = (cx, cy, a0, a1) => {
    const n = Math.max(8, Math.ceil((Math.abs(a1 - a0) * Math.max(r, 1)) / 2));
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  corner(x + w - r, y + r, -Math.PI / 2, 0);
  corner(x + w - r, y + h - r, 0, Math.PI / 2);
  corner(x + r, y + h - r, Math.PI / 2, Math.PI);
  corner(x + r, y + r, Math.PI, (3 * Math.PI) / 2);
  return pts;
}

/** Endpoint -> center parameterisation, per the SVG spec implementation notes. */
function arcPoints(x1, y1, rx, ry, rotDeg, largeArc, sweep, x2, y2) {
  if (!rx || !ry) return [[x2, y2]];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const phi = (rotDeg * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / den));
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * ((-ry * x1p) / rx);
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
  const angle = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    if (!len) return 0;
    let a = Math.acos(Math.min(1, Math.max(-1, dot / len)));
    if (ux * vy - uy * vx < 0) a = -a;
    return a;
  };
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const theta1 = angle(1, 0, ux, uy);
  let dTheta = angle(ux, uy, vx, vy);
  if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI;
  if (sweep && dTheta < 0) dTheta += 2 * Math.PI;
  const n = Math.max(16, Math.min(720, Math.ceil(Math.abs(dTheta) / (Math.PI / 64))));
  const pts = [];
  for (let k = 1; k <= n; k++) {
    const th = theta1 + (dTheta * k) / n;
    pts.push([
      cx + rx * Math.cos(th) * cosP - ry * Math.sin(th) * sinP,
      cy + rx * Math.cos(th) * sinP + ry * Math.sin(th) * cosP,
    ]);
  }
  if (pts.length) pts[pts.length - 1] = [x2, y2];
  return pts;
}

/** Flattens SVG path data into a list of point lists. */
function parsePathData(d) {
  const tokens =
    String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g) || [];
  const subpaths = [];
  let i = 0;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cmd = null;
  let cur = null;

  const take = (n) => {
    const out = [];
    for (let k = 0; k < n; k++) out.push(parseFloat(tokens[i++]));
    return out;
  };
  const startSub = (nx, ny) => {
    cur = [[nx, ny]];
    subpaths.push(cur);
    x = nx;
    y = ny;
    sx = nx;
    sy = ny;
  };
  const add = (nx, ny) => {
    if (!cur) startSub(x, y);
    cur.push([nx, ny]);
    x = nx;
    y = ny;
  };
  const quad = (x0, y0, cx0, cy0, x1, y1) => {
    const n = 24;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const mt = 1 - t;
      add(mt * mt * x0 + 2 * mt * t * cx0 + t * t * x1, mt * mt * y0 + 2 * mt * t * cy0 + t * t * y1);
    }
  };
  const cubic = (x0, y0, ax, ay, bx, by, x1, y1) => {
    const n = 32;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const mt = 1 - t;
      add(
        mt * mt * mt * x0 + 3 * mt * mt * t * ax + 3 * mt * t * t * bx + t * t * t * x1,
        mt * mt * mt * y0 + 3 * mt * mt * t * ay + 3 * mt * t * t * by + t * t * t * y1
      );
    }
  };
  const arc = (rx, ry, rot, la, sw, nx, ny) => {
    for (const p of arcPoints(x, y, rx, ry, rot, la ? 1 : 0, sw ? 1 : 0, nx, ny)) add(p[0], p[1]);
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i];
      i++;
    } else if (cmd === null) {
      i++;
      continue;
    } else if (cmd === 'M') {
      cmd = 'L';
    } else if (cmd === 'm') {
      cmd = 'l';
    }
    switch (cmd) {
      case 'M': {
        const [a, b] = take(2);
        startSub(a, b);
        cmd = 'L';
        break;
      }
      case 'm': {
        const [a, b] = take(2);
        startSub(x + a, y + b);
        cmd = 'l';
        break;
      }
      case 'L': {
        const [a, b] = take(2);
        add(a, b);
        break;
      }
      case 'l': {
        const [a, b] = take(2);
        add(x + a, y + b);
        break;
      }
      case 'H': {
        const [a] = take(1);
        add(a, y);
        break;
      }
      case 'h': {
        const [a] = take(1);
        add(x + a, y);
        break;
      }
      case 'V': {
        const [a] = take(1);
        add(x, a);
        break;
      }
      case 'v': {
        const [a] = take(1);
        add(x, y + a);
        break;
      }
      case 'Q': {
        const [a, b, c, e] = take(4);
        quad(x, y, a, b, c, e);
        break;
      }
      case 'q': {
        const [a, b, c, e] = take(4);
        quad(x, y, x + a, y + b, x + c, y + e);
        break;
      }
      case 'C': {
        const [a, b, c, e, f, g] = take(6);
        cubic(x, y, a, b, c, e, f, g);
        break;
      }
      case 'c': {
        const [a, b, c, e, f, g] = take(6);
        cubic(x, y, x + a, y + b, x + c, y + e, x + f, y + g);
        break;
      }
      case 'A': {
        const [rx, ry, rot, la, sw, nx, ny] = take(7);
        arc(rx, ry, rot, la, sw, nx, ny);
        break;
      }
      case 'a': {
        const [rx, ry, rot, la, sw, dx, dy] = take(7);
        arc(rx, ry, rot, la, sw, x + dx, y + dy);
        break;
      }
      case 'Z':
      case 'z': {
        x = sx;
        y = sy;
        cmd = null;
        break;
      }
      default:
        i++;
        break;
    }
  }
  return subpaths.filter((sp) => sp.length > 2);
}

/* ------------------------------------------------------------------ */
/* Wordmark glyphs (geometric bold outlines, 62-unit em, baseline y=0)  */
/* ------------------------------------------------------------------ */

/** Annular band between two ellipses, traced a0 -> a1 in screen angles. */
function bandPath(cx, cy, rxO, ryO, rxI, ryI, a0, a1) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const pt = (rx, ry, a) => [cx + rx * Math.cos(rad(a)), cy + ry * Math.sin(rad(a))];
  const f = (n) => Number(n.toFixed(3));
  const steps = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 90));
  const sweep = a1 > a0 ? 1 : 0;
  let d = '';
  const [ox, oy] = pt(rxO, ryO, a0);
  d += `M${f(ox)} ${f(oy)}`;
  for (let i = 1; i <= steps; i++) {
    const [px, py] = pt(rxO, ryO, a0 + ((a1 - a0) * i) / steps);
    d += ` A${rxO} ${ryO} 0 0 ${sweep} ${f(px)} ${f(py)}`;
  }
  const [ix, iy] = pt(rxI, ryI, a1);
  d += ` L${f(ix)} ${f(iy)}`;
  for (let i = 1; i <= steps; i++) {
    const [px, py] = pt(rxI, ryI, a1 + ((a0 - a1) * i) / steps);
    d += ` A${rxI} ${ryI} 0 0 ${1 - sweep} ${f(px)} ${f(py)}`;
  }
  return `${d} Z`;
}

const GLYPHS = {
  D: {
    advance: 45,
    outer: ['M0 -45 H9 A36 22.5 0 0 1 9 0 H0 Z'],
    holes: ['M9 -36 H11 A25 13.5 0 0 1 11 -9 H9 Z'],
  },
  i: {
    advance: 16,
    outer: ['M3.5 -34 H12.5 V0 H3.5 Z', 'M3.5 -45 H12.5 V-37 H3.5 Z'],
  },
  n: {
    advance: 42,
    outer: [
      'M0 -34 H9 V0 H0 Z',
      'M33 -19 H42 V0 H33 Z',
      'M0 -19 A21 15 0 0 1 42 -19 L33 -19 A12 6 0 0 0 9 -19 Z',
    ],
  },
  e: {
    advance: 38,
    outer: [bandPath(19, -17, 19, 17, 10, 8, -5, -305), 'M2 -21.5 H33 V-12.5 H2 Z'],
  },
  H: {
    advance: 46,
    outer: ['M0 -45 H9 V0 H0 Z', 'M37 -45 H46 V0 H37 Z', 'M9 -27 H37 V-18 H9 Z'],
  },
  u: {
    advance: 42,
    outer: [
      'M0 -34 H9 V-12 H0 Z',
      'M33 -34 H42 V0 H33 Z',
      'M0 -12 A21 12 0 0 0 42 -12 L33 -12 A12 3 0 0 1 9 -12 Z',
    ],
  },
  b: {
    advance: 40,
    outer: ['M0 -45 H9 V0 H0 Z', 'M9 -32 A31 16 0 0 1 9 0 Z'],
    holes: ['M9 -23 H11 A22 7 0 0 1 11 -9 H9 Z'],
  },
};

/** Shoelace signed area; positive means clockwise on a y-down canvas. */
function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function orient(pts, sign) {
  const a = signedArea(pts);
  if (sign > 0 ? a < 0 : a > 0) return pts.slice().reverse();
  return pts;
}

/* ------------------------------------------------------------------ */
/* Rasterization: scanline coverage per shape, then source-over         */
/* ------------------------------------------------------------------ */

function rasterizeFill(contours, W, H, rule) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of contours) {
    for (const p of c) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  if (!Number.isFinite(minX)) return null;
  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(W, Math.ceil(maxX) + 1);
  const y1 = Math.min(H, Math.ceil(maxY) + 1);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return null;

  const cov = new Uint8Array(w * h);
  const edges = [];
  for (const c of contours) {
    for (let i = 0; i < c.length; i++) {
      const p = c[i];
      const q = c[(i + 1) % c.length];
      if (p[1] !== q[1]) edges.push([p[0], p[1], q[0], q[1]]);
    }
  }
  const sw = w * SS;
  const crossX = [];
  const crossD = [];

  for (let sy = 0; sy < h * SS; sy++) {
    const y = y0 + (sy + 0.5) / SS;
    crossX.length = 0;
    crossD.length = 0;
    for (let e = 0; e < edges.length; e++) {
      const ax = edges[e][0];
      const ay = edges[e][1];
      const bx = edges[e][2];
      const by = edges[e][3];
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        crossX.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
        crossD.push(by > ay ? 1 : -1);
      }
    }
    if (!crossX.length) continue;
    for (let i = 1; i < crossX.length; i++) {
      const xv = crossX[i];
      const dv = crossD[i];
      let j = i - 1;
      while (j >= 0 && crossX[j] > xv) {
        crossX[j + 1] = crossX[j];
        crossD[j + 1] = crossD[j];
        j--;
      }
      crossX[j + 1] = xv;
      crossD[j + 1] = dv;
    }
    const rowBase = ((sy / SS) | 0) * w;
    let wind = 0;
    let parity = 0;
    for (let k = 0; k < crossX.length - 1; k++) {
      wind += crossD[k];
      parity ^= 1;
      const inside = rule === 'evenodd' ? parity === 1 : wind !== 0;
      if (!inside) continue;
      const xa = crossX[k];
      const xb = crossX[k + 1];
      let sa = Math.ceil((xa - x0) * SS - 0.5);
      let sb = Math.ceil((xb - x0) * SS - 0.5) - 1;
      if (sa < 0) sa = 0;
      if (sb > sw - 1) sb = sw - 1;
      for (let s = sa; s <= sb; s++) cov[rowBase + ((s / SS) | 0)]++;
    }
  }
  return { x0, y0, w, h, cov };
}

function composite(canvas, W, region, rgb) {
  if (!region) return;
  const { x0, y0, w, h, cov } = region;
  const max = SS * SS;
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const c = cov[yy * w + xx];
      if (!c) continue;
      const sa = c / max;
      const i = ((y0 + yy) * W + (x0 + xx)) * 4;
      const da = canvas[i + 3] / 255;
      const oa = sa + da * (1 - sa);
      if (oa <= 0) continue;
      const k = da * (1 - sa);
      canvas[i] = Math.round((rgb[0] * sa + canvas[i] * k) / oa);
      canvas[i + 1] = Math.round((rgb[1] * sa + canvas[i + 1] * k) / oa);
      canvas[i + 2] = Math.round((rgb[2] * sa + canvas[i + 2] * k) / oa);
      canvas[i + 3] = Math.round(oa * 255);
    }
  }
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function rasterizeStroke(lines, W, H, halfW) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const l of lines) {
    for (const p of l) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  if (!Number.isFinite(minX)) return null;
  const x0 = Math.max(0, Math.floor(minX - halfW - 1));
  const y0 = Math.max(0, Math.floor(minY - halfW - 1));
  const x1 = Math.min(W, Math.ceil(maxX + halfW + 1));
  const y1 = Math.min(H, Math.ceil(maxY + halfW + 1));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  const cov = new Uint8Array(w * h);
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      let hits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x0 + xx + (sx + 0.5) / SS;
          const py = y0 + yy + (sy + 0.5) / SS;
          let d = Infinity;
          for (const l of lines) {
            for (let i = 0; i < l.length - 1; i++) {
              d = Math.min(d, segmentDistance(px, py, l[i][0], l[i][1], l[i + 1][0], l[i + 1][1]));
              if (d <= halfW) break;
            }
            if (d <= halfW) break;
          }
          if (d <= halfW) hits++;
        }
      }
      cov[yy * w + xx] = hits;
    }
  }
  return { x0, y0, w, h, cov };
}

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

function drawFill(canvas, size, scale, contours, rgb, rule = 'nonzero') {
  const scaled = contours.map((c) => c.map((p) => [p[0] * scale, p[1] * scale]));
  composite(canvas, size, rasterizeFill(scaled, size, size, rule), rgb);
}

function drawStroke(canvas, size, scale, lines, rgb, widthUser) {
  const scaled = lines.map((l) => l.map((p) => [p[0] * scale, p[1] * scale]));
  composite(canvas, size, rasterizeStroke(scaled, size, size, (widthUser * scale) / 2), rgb);
}

function drawText(canvas, size, scale, item) {
  const a = item.a;
  const fontSize = num(a['font-size'], 62);
  const spacing = num(a['letter-spacing'], 0);
  const em = fontSize / 62; // glyphs above are authored on a 62-unit em
  const baseline = num(a.y, 0);
  const chars = [...item.content];
  let total = 0;
  for (const ch of chars) total += (GLYPHS[ch] ? GLYPHS[ch].advance : 20) + spacing;
  let penX = num(a.x, 0) - total / 2; // text-anchor="middle"

  const outer = [];
  const holes = [];
  for (const ch of chars) {
    const g = GLYPHS[ch];
    if (!g) {
      penX += 20 + spacing;
      continue;
    }
    for (const d of g.outer) {
      for (const sp of parsePathData(d)) {
        outer.push(sp.map(([gx, gy]) => [penX + gx * em, baseline + gy * em]));
      }
    }
    for (const d of g.holes || []) {
      for (const sp of parsePathData(d)) {
        holes.push(sp.map(([gx, gy]) => [penX + gx * em, baseline + gy * em]));
      }
    }
    penX += g.advance * em + spacing;
  }

  const contours = outer.map((c) => orient(c, 1)).concat(holes.map((c) => orient(c, -1)));
  drawFill(canvas, size, scale, contours, hex(a.fill), 'nonzero');
}

function render(src, size) {
  const canvas = new Uint8Array(size * size * 4);
  const scale = size / VIEW;
  for (const item of parseSvg(src)) {
    const a = item.a;
    if (item.kind === 'text') {
      drawText(canvas, size, scale, item);
      continue;
    }
    const strokeWidth = num(a['stroke-width'], 0);
    const stroked = a.stroke && a.stroke !== 'none' && strokeWidth > 0 && (!a.fill || a.fill === 'none');
    let contours;
    if (item.kind === 'rect') {
      contours = [roundRectPts(num(a.x), num(a.y), num(a.width), num(a.height), num(a.rx))];
    } else if (item.kind === 'circle') {
      contours = [circlePts(num(a.cx), num(a.cy), num(a.r))];
    } else {
      contours = parsePathData(a.d);
    }
    if (stroked) drawStroke(canvas, size, scale, contours, hex(a.stroke), strokeWidth);
    else drawFill(canvas, size, scale, contours, hex(a.fill));
  }
  return canvas;
}

/* ------------------------------------------------------------------ */
/* PNG encoding                                                        */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour with alpha
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  const px = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePng(name, size, rgba) {
  const png = encodePng(size, size, rgba);
  if (png[0] !== 0x89 || png.toString('ascii', 1, 4) !== 'PNG') throw new Error(`${name}: bad signature`);
  if (png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) throw new Error(`${name}: bad dimensions`);
  let inked = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 8) inked++;
  if (inked < size * size * 0.2) throw new Error(`${name}: render looks empty (${inked} px)`);
  writeFileSync(join(ASSETS, name), png);
  console.log(`  ${name.padEnd(20)} ${size}x${size}  ${png.length} bytes`);
}

/* ------------------------------------------------------------------ */

function main() {
  const icon = readFileSync(join(ASSETS, 'icon.svg'), 'utf8');
  const mark = readFileSync(join(ASSETS, 'adaptive-icon.svg'), 'utf8');
  console.log('DineHub icons from committed vectors:');
  writePng('icon.png', 1024, render(icon, 1024));
  writePng('adaptive-icon.png', 1024, render(mark, 1024));
  writePng('splash-icon.png', 1024, render(mark, 1024));
  writePng('favicon.png', 48, render(mark, 48));
  console.log('done.');
}

main();
