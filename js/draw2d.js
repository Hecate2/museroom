/* 2D 平面图渲染与交互 */
(function (global) {
  'use strict';
  const MR = global.MR = global.MR || {};
  const G = MR.Geom, S = MR.State;

  function hexToRgb(hex) {
    const h = String(hex || '#ccc').replace('#', '');
    return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
  }
  function shade(hex, amt) {
    const c = hexToRgb(hex).map((v) => Math.max(0, Math.min(255, Math.round(v + (amt > 0 ? (255 - v) * amt : v * amt)))));
    return 'rgb(' + c.join(',') + ')';
  }
  function alpha(hex, a) {
    const c = hexToRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }

  function create(canvas, hooks) {
    const ctx = canvas.getContext('2d');
    const view = { cx: 4500, cy: 3600, scale: 0.075 };
    let drag = null, preview = null, hover = null;
    let undoStarted = false;
    let vw = 800, vh = 600;

    function resize() {
      const r = canvas.getBoundingClientRect();
      const dpr = global.devicePixelRatio || 1;
      vw = Math.max(1, r.width); vh = Math.max(1, r.height);
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      render();
    }
    function worldToScreen(p) { return [vw / 2 + (p[0] - view.cx) * view.scale, vh / 2 + (p[1] - view.cy) * view.scale]; }
    function screenToWorld(p) { return [view.cx + (p[0] - vw / 2) / view.scale, view.cy + (p[1] - vh / 2) / view.scale]; }
    function evtPoint(e) {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    }
    function snap(p) {
      const plan = hooks.getPlan();
      if (plan.settings.snap === false) return p;
      const tol = Math.max(80, 14 / view.scale);
      return G.snap(p, plan.walls, plan.settings.grid, tol).point;
    }

    function fit() {
      const plan = hooks.getPlan();
      const pts = [];
      plan.walls.forEach((w) => pts.push(w.a, w.b));
      plan.rooms.forEach((r) => (r.polygon || []).forEach((p) => pts.push(p)));
      plan.furniture.forEach((f) => {
        const a = f.rotation * Math.PI / 180;
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
          const x = sx * f.width / 2, y = sy * f.depth / 2;
          pts.push([f.x + x * Math.cos(a) - y * Math.sin(a), f.y + x * Math.sin(a) + y * Math.cos(a)]);
        });
      });
      if (!pts.length) { view.cx = 4500; view.cy = 3600; view.scale = 0.075; render(); return; }
      const b = G.bbox(pts);
      view.cx = b.cx; view.cy = b.cy;
      view.scale = Math.min((vw - 90) / Math.max(600, b.w), (vh - 90) / Math.max(600, b.h));
      view.scale = Math.max(0.008, Math.min(1.2, view.scale));
      render();
    }
    function zoom(factor, center) {
      const anchor = center || [vw / 2, vh / 2];
      const before = screenToWorld(anchor);
      view.scale = Math.max(0.005, Math.min(2, view.scale * factor));
      const after = screenToWorld(anchor);
      view.cx += before[0] - after[0]; view.cy += before[1] - after[1];
      render();
    }
    function getView() { return Object.assign({}, view); }
    function setView(v) { Object.assign(view, v); render(); }

    function localPoint(f, p) {
      const a = -f.rotation * Math.PI / 180;
      const dx = p[0] - f.x, dy = p[1] - f.y;
      return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
    }
    function hitFurniture(plan, p) {
      for (let i = plan.furniture.length - 1; i >= 0; i--) {
        const f = plan.furniture[i];
        const q = localPoint(f, p);
        if (Math.abs(q[0]) <= f.width / 2 && Math.abs(q[1]) <= f.depth / 2) return f;
      }
      return null;
    }
    function hitOpening(plan, p, tol) {
      for (let i = plan.openings.length - 1; i >= 0; i--) {
        const o = plan.openings[i];
        const w = plan.walls.find((x) => x.id === o.wallId);
        if (!w) continue;
        const pr = G.projectOnSegment(p, w.a, w.b);
        const along = Math.abs(pr.t * S.wallLength(w) - o.t);
        if (along <= o.width / 2 + tol && pr.dist <= Math.max(tol, w.thickness / 2 + 20)) return o;
      }
      return null;
    }
    function hitWall(plan, p, tol) {
      for (let i = plan.walls.length - 1; i >= 0; i--) {
        const w = plan.walls[i];
        if (G.projectOnSegment(p, w.a, w.b).dist <= Math.max(tol, w.thickness / 2)) return w;
      }
      return null;
    }
    function hitRoom(plan, p) {
      for (let i = plan.rooms.length - 1; i >= 0; i--) {
        if (G.pointInPolygon(p, plan.rooms[i].polygon)) return plan.rooms[i];
      }
      return null;
    }
    function hitTest(p) {
      const plan = hooks.getPlan();
      const tol = 12 / view.scale;
      const f = hitFurniture(plan, p);
      if (f) return { kind: 'furniture', id: f.id };
      const o = hitOpening(plan, p, tol);
      if (o) return { kind: 'opening', id: o.id };
      const sel = hooks.getUI().selection;
      if (sel && sel.kind === 'wall') {
        const w = plan.walls.find((x) => x.id === sel.id);
        if (w) {
          for (let k = 0; k < 2; k++) {
            if (G.V.dist(p, w[k ? 'b' : 'a']) <= 14 / view.scale) return { kind: 'wall-end', id: w.id, endIndex: k };
          }
        }
      }
      const w = hitWall(plan, p, tol);
      if (w) return { kind: 'wall', id: w.id };
      const r = hitRoom(plan, p);
      if (r) return { kind: 'room', id: r.id };
      return null;
    }

    /* ---------- 绘制 ---------- */
    function drawGrid() {
      const ui = hooks.getUI();
      const plan = hooks.getPlan();
      if (!ui.showGrid) return;
      const step = plan.settings.grid || 100;
      const px = step * view.scale;
      if (px < 8) return;
      const tl = screenToWorld([0, 0]), br = screenToWorld([vw, vh]);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(120,110,95,0.13)';
      ctx.beginPath();
      for (let x = Math.floor(tl[0] / step) * step; x <= br[0]; x += step) {
        const s = worldToScreen([x, 0])[0];
        ctx.moveTo(s, 0); ctx.lineTo(s, vh);
      }
      for (let y = Math.floor(tl[1] / step) * step; y <= br[1]; y += step) {
        const s = worldToScreen([0, y])[1];
        ctx.moveTo(0, s); ctx.lineTo(vw, s);
      }
      ctx.stroke();
      ctx.restore();
    }

    function pathPolygon(poly) {
      ctx.beginPath();
      poly.forEach((p, i) => {
        const s = worldToScreen(p);
        if (i === 0) ctx.moveTo(s[0], s[1]); else ctx.lineTo(s[0], s[1]);
      });
      ctx.closePath();
    }

    function drawRooms() {
      const plan = hooks.getPlan();
      const ui = hooks.getUI();
      plan.rooms.forEach((r) => {
        if (r.polygon.length < 3) return;
        const c = S.floorColor(plan, r);
        pathPolygon(r.polygon);
        ctx.fillStyle = alpha(c, 0.55);
        ctx.fill();
        ctx.strokeStyle = alpha(shade(c, -0.35), 0.5);
        ctx.lineWidth = 1;
        ctx.stroke();
      });
      if (!ui.showLabels) return;
      plan.rooms.forEach((r) => {
        const b = G.bbox(r.polygon);
        const s = worldToScreen([b.cx, b.cy]);
        const area = (G.polygonArea(r.polygon) / 1e6).toFixed(1);
        ctx.save();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = '600 13px -apple-system, "PingFang SC", sans-serif';
        ctx.fillStyle = 'rgba(53,49,43,0.75)';
        ctx.fillText(r.name, s[0], s[1] - 7);
        ctx.font = '11px -apple-system, sans-serif';
        ctx.fillStyle = 'rgba(53,49,43,0.45)';
        ctx.fillText(area + ' m²', s[0], s[1] + 9);
        ctx.restore();
      });
    }

    /** 下层参考：只画墙中心线和房间轮廓，不参与命中测试 */
    function drawUnderlay(under) {
      if (!under || !under.plan) return;
      const plan = under.plan;
      ctx.save();
      ctx.setLineDash([7, 5]);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(70,100,135,0.42)';
      ctx.fillStyle = 'rgba(70,100,135,0.055)';
      plan.rooms.forEach((r) => {
        if (r.polygon.length < 3) return;
        pathPolygon(r.polygon);
        ctx.fill(); ctx.stroke();
      });
      plan.walls.forEach((w) => {
        const a = worldToScreen(w.a), b = worldToScreen(w.b);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      });
      ctx.restore();
    }

    function drawUnderlayLabel(under) {
      if (!under || !under.plan) return;
      const label = '下层参考 · ' + ((under.level && under.level.name) || '');
      ctx.save();
      ctx.font = '11px -apple-system, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.fillRect(12, 10, ctx.measureText(label).width + 16, 20);
      ctx.fillStyle = 'rgba(70,100,135,0.8)';
      ctx.fillText(label, 20, 24);
      ctx.restore();
    }

    function drawWalls() {
      const plan = hooks.getPlan();
      const sel = hooks.getUI().selection;
      plan.walls.forEach((w) => {
        const a = worldToScreen(w.a), b = worldToScreen(w.b);
        const lw = Math.max(2.5, w.thickness * view.scale);
        ctx.save();
        ctx.lineCap = 'butt';
        ctx.strokeStyle = w.kind === 'exterior' ? '#3C3A36' : '#55524C';
        ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.strokeStyle = alpha(S.wallColor(plan, w), 0.9);
        ctx.lineWidth = Math.max(1, lw - 3);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.restore();

        // 局部色板材：与 3D 一致贴两面；高位板用虚线并标注离地范围
        const n = S.wallNormal(w);
        w.panels.forEach((pn) => {
          const t0 = Math.max(0, Math.min(S.wallLength(w), pn.t0));
          const t1 = Math.max(t0, Math.min(S.wallLength(w), pn.t1));
          const p0 = S.wallPoint(w, t0), p1 = S.wallPoint(w, t1);
          const off = w.thickness * 0.32;
          [1, -1].forEach((sign) => {
            const s0 = worldToScreen([p0[0] + n[0] * off * sign, p0[1] + n[1] * off * sign]);
            const s1 = worldToScreen([p1[0] + n[0] * off * sign, p1[1] + n[1] * off * sign]);
            ctx.save();
            ctx.strokeStyle = pn.color;
            ctx.lineWidth = Math.max(2, w.thickness * view.scale * 0.42);
            if (pn.y0 >= 800) ctx.setLineDash([6, 3]);
            ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
            ctx.restore();
          });
          if (hooks.getUI().showLabels && pn.y0 >= 800 && t1 - t0 > 600) {
            const mid = S.wallPoint(w, (t0 + t1) / 2);
            const s = worldToScreen([mid[0] + n[0] * off * 1.9, mid[1] + n[1] * off * 1.9]);
            ctx.save();
            ctx.fillStyle = shade(pn.color, -0.45);
            ctx.font = '10px -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('离地 ' + Math.round(pn.y0) + '–' + Math.round(pn.y1), s[0], s[1]);
            ctx.restore();
          }
        });
        if (w.baseboard.enabled) {
          const off = w.thickness * 0.46;
          [1, -1].forEach((sign) => {
            const s0 = worldToScreen([w.a[0] + n[0] * off * sign, w.a[1] + n[1] * off * sign]);
            const s1 = worldToScreen([w.b[0] + n[0] * off * sign, w.b[1] + n[1] * off * sign]);
            ctx.strokeStyle = S.baseColor(plan, w);
            ctx.lineWidth = Math.max(1.5, Math.min(6, w.baseboard.height * view.scale * 0.6));
            ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
          });
        }
        if (sel && sel.kind === 'wall' && sel.id === w.id) {
          ctx.save();
          ctx.strokeStyle = '#2F80ED'; ctx.lineWidth = 2;
          ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
          ctx.setLineDash([]);
          [w.a, w.b].forEach((p) => {
            const s = worldToScreen(p);
            ctx.fillStyle = '#fff'; ctx.strokeStyle = '#2F80ED'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(s[0], s[1], 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          });
          ctx.restore();
        }
      });
    }

    function drawOpenings() {
      const plan = hooks.getPlan(), sel = hooks.getUI().selection;
      plan.openings.forEach((o) => {
        const w = plan.walls.find((x) => x.id === o.wallId);
        if (!w) return;
        const dir = S.wallDir(w), n = S.wallNormal(w);
        const c = S.wallPoint(w, Math.max(0, Math.min(S.wallLength(w), o.t)));
        const half = o.width / 2;
        const p0 = [c[0] - dir[0] * half, c[1] - dir[1] * half];
        const p1 = [c[0] + dir[0] * half, c[1] + dir[1] * half];
        const s0 = worldToScreen(p0), s1 = worldToScreen(p1);
        const off = w.thickness * 0.52;
        const a = worldToScreen([p0[0] + n[0] * off, p0[1] + n[1] * off]);
        const b = worldToScreen([p1[0] + n[0] * off, p1[1] + n[1] * off]);
        ctx.save();
        ctx.lineCap = 'butt';
        ctx.strokeStyle = '#FAF8F3';
        ctx.lineWidth = Math.max(3, w.thickness * view.scale + 4);
        ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
        const frame = o.frameColor || (o.type === 'window' ? '#6E8FA6' : '#8C745E');
        ctx.strokeStyle = frame; ctx.lineWidth = Math.max(2, 3);
        if (o.type === 'window') {
          ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
          const off2 = w.thickness * 0.2;
          const a2 = worldToScreen([p0[0] + n[0] * off2, p0[1] + n[1] * off2]);
          const b2 = worldToScreen([p1[0] + n[0] * off2, p1[1] + n[1] * off2]);
          ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(a2[0], a2[1]); ctx.lineTo(b2[0], b2[1]); ctx.stroke();
        } else {
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
          const swing = Math.max(18, Math.min(34, o.width * view.scale * 0.55));
          ctx.strokeStyle = 'rgba(110,90,70,0.6)'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.arc(a[0], a[1], swing, 0, Math.PI / 2); ctx.stroke();
        }
        if (sel && sel.kind === 'opening' && sel.id === o.id) {
          ctx.strokeStyle = '#2F80ED'; ctx.lineWidth = 2;
          ctx.strokeRect(Math.min(s0[0], s1[0]) - 4, Math.min(s0[1], s1[1]) - 8, Math.abs(s1[0] - s0[0]) + 8, Math.abs(s1[1] - s0[1]) + 16);
        }
        ctx.restore();
      });
    }

    function drawFurniture() {
      const plan = hooks.getPlan(), ui = hooks.getUI();
      if (!ui.showFurniture) return;
      plan.furniture.forEach((f) => {
        const c = S.furnitureColor(plan, f);
        const s = worldToScreen([f.x, f.y]);
        ctx.save();
        ctx.translate(s[0], s[1]);
        ctx.rotate(f.rotation * Math.PI / 180);
        const w = f.width * view.scale, d = f.depth * view.scale;
        ctx.fillStyle = alpha(c, 0.82);
        ctx.strokeStyle = shade(c, -0.35);
        ctx.lineWidth = 1.5;
        const r = Math.min(8, w / 4, d / 4);
        ctx.beginPath();
        ctx.moveTo(-w / 2 + r, -d / 2); ctx.lineTo(w / 2 - r, -d / 2);
        ctx.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r);
        ctx.lineTo(w / 2, d / 2 - r); ctx.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
        ctx.lineTo(-w / 2 + r, d / 2); ctx.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
        ctx.lineTo(-w / 2, -d / 2 + r); ctx.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        const def = MR.Catalog.get(f.type);
        if (ui.showLabels && ((w > 34 && d > 24) || f.mount > 0)) {
          ctx.rotate(-f.rotation * Math.PI / 180);
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          if (w > 34 && d > 24 && ui.showLabels) {
            ctx.fillStyle = 'rgba(40,38,34,0.72)';
            ctx.font = '11px -apple-system, "PingFang SC", sans-serif';
            ctx.fillText((def && def.label) || '物品', 0, 0);
          }
          if (f.mount > 0 && (w > 30 || d > 24)) {
            ctx.fillStyle = '#6B5BA8';
            ctx.font = '600 9px -apple-system, sans-serif';
            ctx.fillText('↑' + (f.mount / 1000).toFixed(1) + 'm', 0, d / 2 - 6);
          }
        }
        if (ui.selection && ui.selection.kind === 'furniture' && ui.selection.id === f.id) {
          ctx.strokeStyle = '#2F80ED'; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
          ctx.strokeRect(-w / 2 - 4, -d / 2 - 4, w + 8, d + 8);
          ctx.setLineDash([]);
        }
        ctx.restore();
      });
    }

    function drawPreview() {
      if (!preview) return;
      ctx.save();
      if (preview.type === 'wall') {
        const a = worldToScreen(preview.a), b = worldToScreen(preview.b);
        ctx.strokeStyle = '#2F80ED'; ctx.lineWidth = 3; ctx.setLineDash([7, 5]);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.setLineDash([]);
        const mm = Math.round(G.V.dist(preview.a, preview.b));
        ctx.fillStyle = '#2F80ED'; ctx.font = '600 12px sans-serif';
        ctx.fillText((mm / 1000).toFixed(2) + ' m', (a[0] + b[0]) / 2 + 8, (a[1] + b[1]) / 2 - 8);
      }
      if (preview.type === 'measure') {
        const a = worldToScreen(preview.a), b = worldToScreen(preview.b);
        ctx.strokeStyle = '#D98C20'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#D98C20'; ctx.font = '600 12px sans-serif';
        ctx.fillText(Math.round(G.V.dist(preview.a, preview.b) / 10) / 100 + ' m', (a[0] + b[0]) / 2 + 6, (a[1] + b[1]) / 2 - 6);
      }
      if (preview.type === 'opening') {
        const s = worldToScreen(preview.point);
        ctx.strokeStyle = '#2F80ED'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(s[0], s[1], 8, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }

    function drawMeasurements() {
      const ui = hooks.getUI();
      (ui.measurements || []).forEach((m) => {
        const a = worldToScreen(m.a), b = worldToScreen(m.b);
        ctx.save();
        ctx.strokeStyle = '#D98C20'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#D98C20';
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const text = (G.V.dist(m.a, m.b) / 1000).toFixed(2) + ' m';
        ctx.font = '600 11px sans-serif';
        const tw = ctx.measureText(text).width;
        ctx.fillRect(mid[0] - tw / 2 - 5, mid[1] - 17, tw + 10, 16);
        ctx.strokeRect(mid[0] - tw / 2 - 5, mid[1] - 17, tw + 10, 16);
        ctx.fillStyle = '#8A5A10'; ctx.fillText(text, mid[0] - tw / 2, mid[1] - 5);
        ctx.restore();
      });
    }

    function render() {
      ctx.clearRect(0, 0, vw, vh);
      ctx.fillStyle = '#F7F5F0';
      ctx.fillRect(0, 0, vw, vh);
      const under = hooks.getUnderlay ? hooks.getUnderlay() : null;
      drawGrid(); drawRooms(); drawUnderlay(under); drawWalls(); drawOpenings(); drawFurniture(); drawMeasurements(); drawPreview(); drawUnderlayLabel(under);
      // 比例尺
      const unitPx = 1000 * view.scale;
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillRect(14, vh - 36, 104, 24);
      ctx.strokeStyle = '#5A554D'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(20, vh - 16); ctx.lineTo(20 + unitPx, vh - 16); ctx.stroke();
      ctx.fillStyle = '#5A554D'; ctx.font = '11px sans-serif';
      ctx.fillText('1 m', 22 + unitPx, vh - 12);
      ctx.restore();
    }

    /* ---------- 交互 ---------- */
    canvas.addEventListener('pointerdown', (e) => {
      undoStarted = false;
      if (e.button === 1 || e.button === 2 || hooks.getUI().spaceDown) {
        drag = { type: 'pan', start: evtPoint(e), view: Object.assign({}, view) };
        canvas.setPointerCapture(e.pointerId); e.preventDefault(); return;
      }
      const ui = hooks.getUI(), plan = hooks.getPlan();
      const sp = evtPoint(e), wp = screenToWorld(sp);
      if (ui.tool === 'pan') {
        drag = { type: 'pan', start: sp, view: Object.assign({}, view) };
        canvas.setPointerCapture(e.pointerId); return;
      }
      if (ui.tool === 'wall') {
        const a = snap(wp);
        drag = { type: 'wall', a };
        preview = { type: 'wall', a, b: a };
        canvas.setPointerCapture(e.pointerId); return;
      }
      if (ui.tool === 'door' || ui.tool === 'window') {
        const w = hitWall(plan, wp, 16 / view.scale);
        if (w) {
          hooks.onAddOpening(w, wp, ui.tool);
          return;
        }
        hooks.onStatus('请点击一段墙体来添加' + (ui.tool === 'door' ? '门' : '窗'));
        return;
      }
      if (ui.tool === 'room') {
        hooks.onDetectRooms(wp);
        return;
      }
      if (ui.tool === 'measure') {
        if (!drag || drag.type !== 'measure') {
          drag = { type: 'measure', a: wp };
          preview = { type: 'measure', a: wp, b: wp };
        }
        canvas.setPointerCapture(e.pointerId); return;
      }
      const hit = hitTest(wp);
      hooks.onSelect(hit);
      if (!hit) return;
      if (hit.kind === 'wall-end') {
        drag = { type: 'wall-end', id: hit.id, endIndex: hit.endIndex };
      } else if (hit.kind === 'furniture') {
        const f = plan.furniture.find((x) => x.id === hit.id);
        if (f && f.locked) { hooks.onStatus('该家具已锁定'); return; }
        drag = { type: 'furniture', id: hit.id, offset: [wp[0] - f.x, wp[1] - f.y] };
      } else if (hit.kind === 'opening') {
        drag = { type: 'opening', id: hit.id };
      } else if (hit.kind === 'wall') {
        drag = { type: 'wall-move', id: hit.id, last: wp };
      } else if (hit.kind === 'room') {
        drag = { type: 'room-move', id: hit.id, last: wp };
      }
      canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener('pointermove', (e) => {
      const sp = evtPoint(e), wp = screenToWorld(sp);
      hooks.onStatus('X ' + Math.round(wp[0]) + ' mm · Y ' + Math.round(wp[1]) + ' mm');
      if (!drag) {
        const h = hitTest(wp);
        canvas.style.cursor = hooks.getUI().tool === 'pan' ? 'grab' : (h ? 'pointer' : 'default');
        if (preview && preview.type === 'opening') preview.point = wp;
        return;
      }
      if (drag.type === 'pan') {
        view.cx = drag.view.cx - (sp[0] - drag.start[0]) / view.scale;
        view.cy = drag.view.cy - (sp[1] - drag.start[1]) / view.scale;
        render(); return;
      }
      // 只有真正开始拖动才入撤销栈，避免单击选中产生空撤销记录
      if (!undoStarted && drag.type !== 'wall' && drag.type !== 'measure') {
        hooks.onBegin();
        undoStarted = true;
      }
      if (drag.type === 'wall') {
        drag.b = snap(wp); preview = { type: 'wall', a: drag.a, b: drag.b }; render(); return;
      }
      if (drag.type === 'measure') {
        preview = { type: 'measure', a: drag.a, b: wp }; render(); return;
      }
      const plan = hooks.getPlan();
      if (drag.type === 'furniture') {
        const f = plan.furniture.find((x) => x.id === drag.id);
        if (f) { const p = snap([wp[0] - drag.offset[0], wp[1] - drag.offset[1]]); f.x = p[0]; f.y = p[1]; f.auto = false; hooks.onChange(); render(); }
      } else if (drag.type === 'wall-end') {
        const w = plan.walls.find((x) => x.id === drag.id);
        if (w) { const p = snap(wp); w[drag.endIndex ? 'b' : 'a'] = p; hooks.onChange(); render(); }
      } else if (drag.type === 'wall-move') {
        const w = plan.walls.find((x) => x.id === drag.id);
        if (w) {
          const dx = wp[0] - drag.last[0], dy = wp[1] - drag.last[1];
          w.a = [w.a[0] + dx, w.a[1] + dy]; w.b = [w.b[0] + dx, w.b[1] + dy];
          drag.last = wp; hooks.onChange(); render();
        }
      } else if (drag.type === 'room-move') {
        const r = plan.rooms.find((x) => x.id === drag.id);
        if (r) {
          const dx = wp[0] - drag.last[0], dy = wp[1] - drag.last[1];
          r.polygon = r.polygon.map((p) => [p[0] + dx, p[1] + dy]);
          drag.last = wp; hooks.onChange(); render();
        }
      } else if (drag.type === 'opening') {
        const o = plan.openings.find((x) => x.id === drag.id);
        const w = plan.walls.find((x) => x.id === (o && o.wallId));
        if (o && w) {
          const pr = G.projectOnSegment(wp, w.a, w.b);
          o.t = Math.round(pr.t * S.wallLength(w));
          S.clampOpeningToWall(w, o);
          hooks.onChange(); render();
        }
      }
    });

    canvas.addEventListener('pointerup', (e) => {
      if (!drag) return;
      if (drag.type === 'wall') {
        const len = G.V.dist(drag.a, drag.b);
        if (len > 100) hooks.onAddWall(drag.a, drag.b);
        preview = null; render();
      } else if (drag.type === 'measure') {
        if (G.V.dist(drag.a, screenToWorld(evtPoint(e))) > 50) hooks.onMeasure(drag.a, screenToWorld(evtPoint(e)));
        preview = null; render();
      } else if (drag.type !== 'pan') {
        hooks.onCommit();
      }
      drag = null;
      undoStarted = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    });
    canvas.addEventListener('pointercancel', () => {
      const changed = undoStarted && drag && drag.type !== 'wall' && drag.type !== 'measure' && drag.type !== 'pan';
      drag = null; preview = null; undoStarted = false; render();
      if (changed) hooks.onCommit();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, evtPoint(e));
    }, { passive: false });
    canvas.addEventListener('dblclick', (e) => {
      const hit = hitTest(screenToWorld(evtPoint(e)));
      if (hit && hit.kind === 'furniture') hooks.onRotateFurniture(hit.id);
    });

    return { render, resize, fit, zoom, getView, setView, worldToScreen, screenToWorld, hitTest };
  }

  MR.Draw2D = { create, shade, alpha };
})(typeof globalThis !== 'undefined' ? globalThis : window);
