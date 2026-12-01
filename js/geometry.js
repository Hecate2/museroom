/* 平面几何工具：向量、吸附、面积、房间自动识别 */
(function (global) {
  'use strict';
  const MR = global.MR = global.MR || {};
  const EPS = 1e-6;

  const V = {
    sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
    add: (a, b) => [a[0] + b[0], a[1] + b[1]],
    mul: (a, s) => [a[0] * s, a[1] * s],
    len: (a) => Math.hypot(a[0], a[1]),
    dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
    dot: (a, b) => a[0] * b[0] + a[1] * b[1],
    cross: (a, b) => a[0] * b[1] - a[1] * b[0],
    norm: (a) => {
      const l = Math.hypot(a[0], a[1]) || 1;
      return [a[0] / l, a[1] / l];
    }
  };

  function projectOnSegment(p, a, b) {
    const ab = V.sub(b, a);
    const l2 = V.dot(ab, ab);
    const t = l2 < EPS ? 0 : Math.max(0, Math.min(1, V.dot(V.sub(p, a), ab) / l2));
    const q = V.add(a, V.mul(ab, t));
    return { t, point: q, dist: V.dist(p, q) };
  }

  function pointInPolygon(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) &&
        p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }

  function polygonArea(poly) {
    let s = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      s += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
    }
    return Math.abs(s / 2);
  }

  function polygonCentroid(poly) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const cross = V.cross(poly[j], poly[i]);
      a += cross;
      cx += (poly[j][0] + poly[i][0]) * cross;
      cy += (poly[j][1] + poly[i][1]) * cross;
    }
    if (Math.abs(a) < EPS) {
      const n = poly.length || 1;
      return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
    }
    return [cx / (3 * a), cy / (3 * a)];
  }

  function bbox(poly) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    poly.forEach((p) => {
      minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
      maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]);
    });
    if (!poly.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0, cx: 0, cy: 0, w: 0, h: 0 };
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
  }

  /** 吸附：墙端点 > 墙上投影点 > 网格 */
  function snap(p, walls, grid, toleranceMm) {
    let best = null;
    (walls || []).forEach((w) => {
      [w.a, w.b].forEach((end, idx) => {
        const d = V.dist(p, end);
        if (d <= toleranceMm && (!best || d < best.d)) best = { point: [end[0], end[1]], d, kind: 'endpoint', wall: w, endIndex: idx };
      });
      const pr = projectOnSegment(p, w.a, w.b);
      const d = pr.dist + 30;
      if (d <= toleranceMm && (!best || d < best.d)) best = { point: pr.point, d, kind: 'wall', wall: w, t: pr.t };
    });
    if (best) return best;
    if (grid > 0) {
      const q = [Math.round(p[0] / grid) * grid, Math.round(p[1] / grid) * grid];
      return { point: q, d: V.dist(p, q), kind: 'grid' };
    }
    return { point: p, d: 0, kind: 'free' };
  }

  /** 两个多边形包围盒的交集 / 较小面积，用于判断是否仍是同一个房间 */
  function bboxOverlapRatio(a, b) {
    const ba = bbox(a), bb = bbox(b);
    const w = Math.min(ba.maxX, bb.maxX) - Math.max(ba.minX, bb.minX);
    const h = Math.min(ba.maxY, bb.maxY) - Math.max(ba.minY, bb.minY);
    const smaller = Math.min(ba.w * ba.h, bb.w * bb.h);
    return (w > 0 && h > 0 && smaller > 0) ? (w * h) / smaller : 0;
  }

  function simplifyLoop(points) {
    const out = [];
    const key = (p) => p[0] + ',' + p[1];
    points.forEach((p) => {
      const k = key(p);
      if (out.length && key(out[out.length - 1]) === k) return;
      out.push(p);
    });
    if (out.length > 1 && key(out[0]) === key(out[out.length - 1])) out.pop();
    let changed = true;
    while (changed && out.length > 3) {
      changed = false;
      for (let i = 0; i < out.length; i++) {
        const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
        const cross = Math.abs(V.cross(V.sub(b, a), V.sub(c, b)));
        const straight = cross < 1 && V.dot(V.sub(b, a), V.sub(c, b)) > 0;
        const back = V.dist(a, b) < 1 || V.dist(b, c) < 1;
        if (straight || back) { out.splice(i, 1); changed = true; break; }
      }
    }
    return out;
  }

  /**
   * 从闭合墙线识别房间多边形（栅格泛洪 + 边界追踪）。
   * 识别失败时返回空数组，不影响手工绘制的房间。
   */
  function detectRooms(walls, step) {
    if (!walls.length) return [];
    step = step || 100;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    walls.forEach((w) => {
      [w.a, w.b].forEach((p) => {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      });
    });
    const pad = 1200;
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    let nx = Math.ceil((maxX - minX) / step), ny = Math.ceil((maxY - minY) / step);
    const cap = 320;
    const ratio = Math.max(nx / cap, ny / cap, 1);
    step *= ratio;
    nx = Math.ceil((maxX - minX) / step) + 1;
    ny = Math.ceil((maxY - minY) / step) + 1;
    const total = nx * ny;
    if (!isFinite(total) || total > 400000) return [];
    const blocked = new Uint8Array(total);
    const idx = (i, j) => j * nx + i;
    walls.forEach((w) => {
      const half = (w.thickness || 200) / 2 + step * 0.35;
      const x0 = Math.max(0, Math.floor((Math.min(w.a[0], w.b[0]) - half - minX) / step));
      const x1 = Math.min(nx - 1, Math.ceil((Math.max(w.a[0], w.b[0]) + half - minX) / step));
      const y0 = Math.max(0, Math.floor((Math.min(w.a[1], w.b[1]) - half - minY) / step));
      const y1 = Math.min(ny - 1, Math.ceil((Math.max(w.a[1], w.b[1]) + half - minY) / step));
      for (let j = y0; j <= y1; j++) {
        for (let i = x0; i <= x1; i++) {
          const p = [minX + (i + 0.5) * step, minY + (j + 0.5) * step];
          if (projectOnSegment(p, w.a, w.b).dist <= half) blocked[idx(i, j)] = 1;
        }
      }
    });

    const labels = new Int32Array(total).fill(-1);
    const comps = [];
    const queue = new Int32Array(total);
    for (let s = 0; s < total; s++) {
      if (blocked[s] || labels[s] >= 0) continue;
      const id = comps.length;
      let head = 0, tail = 0, count = 0, touchesEdge = false;
      queue[tail++] = s; labels[s] = id;
      while (head < tail) {
        const c = queue[head++]; count++;
        const ci = c % nx, cj = (c / nx) | 0;
        if (ci === 0 || cj === 0 || ci === nx - 1 || cj === ny - 1) touchesEdge = true;
        [[ci + 1, cj], [ci - 1, cj], [ci, cj + 1], [ci, cj - 1]].forEach(([i, j]) => {
          if (i < 0 || j < 0 || i >= nx || j >= ny) return;
          const n = idx(i, j);
          if (!blocked[n] && labels[n] < 0) { labels[n] = id; queue[tail++] = n; }
        });
      }
      comps.push({ id, count, touchesEdge });
    }

    const rooms = [];
    comps.forEach((comp) => {
      if (comp.touchesEdge || comp.count * step * step < 1.5e6) return;
      const edges = [];
      const starts = new Map();
      const addEdge = (a, b) => {
        const k = a[0] + ',' + a[1];
        if (!starts.has(k)) starts.set(k, []);
        edges.push({ a, b, used: false });
        starts.get(k).push(edges.length - 1);
      };
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          if (labels[idx(i, j)] !== comp.id) continue;
          const isFree = (ii, jj) => ii >= 0 && jj >= 0 && ii < nx && jj < ny && labels[idx(ii, jj)] === comp.id;
          if (!isFree(i, j - 1)) addEdge([i, j], [i + 1, j]);
          if (!isFree(i + 1, j)) addEdge([i + 1, j], [i + 1, j + 1]);
          if (!isFree(i, j + 1)) addEdge([i + 1, j + 1], [i, j + 1]);
          if (!isFree(i - 1, j)) addEdge([i, j + 1], [i, j]);
        }
      }
      const toWorld = (v) => [Math.round((minX + v[0] * step) * 10) / 10, Math.round((minY + v[1] * step) * 10) / 10];
      for (let e = 0; e < edges.length; e++) {
        if (edges[e].used) continue;
        const loop = [];
        let cur = e, guard = 0;
        while (cur != null && !edges[cur].used && guard++ < edges.length + 5) {
          edges[cur].used = true;
          loop.push(toWorld(edges[cur].a));
          const k = edges[cur].b[0] + ',' + edges[cur].b[1];
          const candidates = starts.get(k) || [];
          cur = candidates.find((n) => !edges[n].used);
          if (cur == null) break;
        }
        const poly = simplifyLoop(loop);
        if (poly.length >= 4 && polygonArea(poly) >= 1.5e6) rooms.push(poly);
      }
    });
    return rooms;
  }

  MR.Geom = { V, EPS, projectOnSegment, pointInPolygon, polygonArea, polygonCentroid, bbox, bboxOverlapRatio, snap, simplifyLoop, detectRooms };
})(typeof globalThis !== 'undefined' ? globalThis : window);
