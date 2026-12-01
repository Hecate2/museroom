/* 墙面正视设计器：横轴为沿墙距离 t，纵轴为离地高度 y（单位 mm） */
(function (global) {
  'use strict';
  const MR = global.MR = global.MR || {};
  const S = MR.State;
  const MIN_SIZE = 50;
  const BLUE = '#2F80ED';
  const PAD = { left: 74, right: 38, top: 56, bottom: 82 };
  const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function rgb(hex) {
    const h = String(hex || '#ccc').replace('#', '');
    const p = (i) => parseInt(h.slice(i, i + 2), 16);
    return [p(0) || 0, p(2) || 0, p(4) || 0];
  }
  function shade(hex, amt) {
    const c = rgb(hex).map((v) => Math.max(0, Math.min(255, Math.round(v + (amt > 0 ? (255 - v) * amt : v * amt)))));
    return 'rgb(' + c.join(',') + ')';
  }
  function isLight(hex) {
    const c = rgb(hex);
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 175;
  }
  function findById(list, id) {
    return (Array.isArray(list) ? list : []).find((x) => x && x.id === id) || null;
  }

  function create(canvas, hooks) {
    const ctx = canvas.getContext('2d');
    hooks = hooks || {};

    let tool = 'select';
    let drag = null, preview = null;
    let vw = 1, vh = 1, scale = 1, ox = 0, floorY = 0, L = 0, H = 0;
    let lastStatus = '';

    function call(name) {
      const fn = hooks[name];
      return typeof fn === 'function' ? fn.apply(hooks, Array.prototype.slice.call(arguments, 1)) : undefined;
    }
    function getPlan() { return call('getPlan') || { theme: {}, walls: [], openings: [], furniture: [] }; }
    function getWall() { return call('getWall') || null; }
    function getUI() { return call('getUI') || {}; }
    function status(text) {
      if (text === lastStatus) return;
      lastStatus = text;
      call('onStatus', text);
    }
    function accent(plan) { return (plan.theme && plan.theme.accent) || '#C97B63'; }
    function color(plan, hex, key) {
      return S && typeof S.effective === 'function' ? S.effective(plan, hex, key) : (hex || '#CCCCCC');
    }
    function wallColor(plan, w) {
      return S && typeof S.wallColor === 'function' ? S.wallColor(plan, w) : '#F2EBDD';
    }
    function baseColor(plan, w) {
      return S && typeof S.baseColor === 'function' ? S.baseColor(plan, w) : '#FFFFFF';
    }
    function furnitureColor(plan, f) {
      return S && typeof S.furnitureColor === 'function' ? S.furnitureColor(plan, f) : '#B98A56';
    }
    function wallLength(w) {
      return S && typeof S.wallLength === 'function' ? num(S.wallLength(w), 0) : Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    }

    /* ---------- 坐标 ---------- */
    function fit() {
      const w = getWall();
      L = w ? Math.max(0, wallLength(w)) : 0;
      H = w ? Math.max(0, num(w.height, 0)) : 0;
      const aw = Math.max(10, vw - PAD.left - PAD.right);
      const ah = Math.max(10, vh - PAD.top - PAD.bottom);
      if (L <= 0 || H <= 0) { scale = 1; ox = PAD.left; floorY = vh - PAD.bottom; return; }
      scale = Math.min(aw / L, ah / H);
      if (!Number.isFinite(scale) || scale <= 0) scale = 1;
      ox = PAD.left + (aw - L * scale) / 2;
      floorY = PAD.top + (ah + H * scale) / 2;
    }
    function toX(t) { return ox + t * scale; }
    function toY(y) { return floorY - y * scale; }
    function fromScreen(sp) { return { t: (sp[0] - ox) / scale, y: (floorY - sp[1]) / scale }; }
    function evtPoint(e) {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    }
    function resize() {
      const r = canvas.getBoundingClientRect();
      const dpr = global.devicePixelRatio || 1;
      vw = Math.max(1, num(r.width, 1)); vh = Math.max(1, num(r.height, 1));
      const pw = Math.max(1, Math.round(vw * dpr));
      const ph = Math.max(1, Math.round(vh * dpr));
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      render();
    }

    /* ---------- 几何辅助 ---------- */
    function rect(t0, t1, y0, y1) {
      const a = clamp(num(t0, 0), 0, L), b = clamp(num(t1, 0), 0, L);
      const c = clamp(num(y0, 0), 0, H), d = clamp(num(y1, 0), 0, H);
      return { t0: Math.min(a, b), t1: Math.max(a, b), y0: Math.min(c, d), y1: Math.max(c, d) };
    }
    function panelRect(pn) { return rect(pn.t0, pn.t1, pn.y0, pn.y1); }
    function openingRect(o) {
      const t = num(o.t, 0), width = Math.max(0, num(o.width, 0));
      const sill = num(o.sill, 0);
      return rect(t - width / 2, t + width / 2, sill, sill + Math.max(0, num(o.height, 0)));
    }
    function furnitureRect(f) {
      const t = num(f.t, 0), width = Math.max(0, num(f.width, 0));
      const mount = num(f.mount, 0), height = Math.max(0, num(f.height, 0));
      return rect(t - width / 2, t + width / 2, mount, mount + height);
    }
    function draggableRect(pn) {
      const r = panelRect(pn);
      if (r.t1 - r.t0 < MIN_SIZE) {
        if (r.t0 + MIN_SIZE <= L) r.t1 = Math.min(L, r.t0 + MIN_SIZE);
        else r.t0 = Math.max(0, r.t1 - MIN_SIZE);
      }
      if (r.y1 - r.y0 < MIN_SIZE) {
        if (r.y0 + MIN_SIZE <= H) r.y1 = Math.min(H, r.y0 + MIN_SIZE);
        else r.y0 = Math.max(0, r.y1 - MIN_SIZE);
      }
      return r;
    }
    function inRect(p, r, tol) {
      return p.t >= r.t0 - tol && p.t <= r.t1 + tol && p.y >= r.y0 - tol && p.y <= r.y1 + tol;
    }
    function isMounted(f, w) {
      return !!(w && f && f.wallId === w.id && f.t !== null && f.t !== undefined && Number.isFinite(Number(f.t)));
    }
    function handlePoints(r) {
      const mt = (r.t0 + r.t1) / 2, my = (r.y0 + r.y1) / 2;
      return [
        ['nw', r.t0, r.y1], ['n', mt, r.y1], ['ne', r.t1, r.y1],
        ['e', r.t1, my], ['se', r.t1, r.y0], ['s', mt, r.y0],
        ['sw', r.t0, r.y0], ['w', r.t0, my]
      ];
    }

    /* ---------- 绘制 ---------- */
    function drawWallBase(plan, w) {
      const x = toX(0), y = toY(H), width = L * scale, height = H * scale;
      ctx.save();
      ctx.fillStyle = wallColor(plan, w);
      ctx.fillRect(x, y, width, height);
      ctx.strokeStyle = 'rgba(62,57,50,0.75)'; ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
      const sel = getUI().selection;
      if (sel && sel.kind === 'wall' && sel.id === w.id) {
        ctx.strokeStyle = BLUE; ctx.lineWidth = 2;
        ctx.strokeRect(x - 2, y - 2, width + 4, height + 4);
      }
      ctx.restore();
    }

    function drawGrid() {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(90,82,70,0.16)';
      ctx.beginPath();
      for (let t = 500; t < L; t += 500) { ctx.moveTo(toX(t), toY(H)); ctx.lineTo(toX(t), toY(0)); }
      for (let y = 500; y < H; y += 500) { ctx.moveTo(toX(0), toY(y)); ctx.lineTo(toX(L), toY(y)); }
      ctx.stroke();
      ctx.fillStyle = 'rgba(78,72,64,0.62)';
      ctx.font = '10px ' + FONT;
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText('0', toX(0), toY(0) + 8);
      for (let t = 1000; t < L; t += 1000) ctx.fillText(String(t / 1000) + 'm', toX(t), toY(0) + 8);
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      for (let y = 1000; y < H; y += 1000) ctx.fillText(String(y / 1000) + 'm', toX(0) - 8, toY(y));
      ctx.restore();
    }

    function drawDimension(x1, y1, x2, y2, label, vertical) {
      ctx.save();
      ctx.strokeStyle = '#6C6459'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      const tx = vertical ? 5 : 0, ty = vertical ? 0 : 5;
      [0, 1].forEach((i) => {
        const x = i ? x2 : x1, y = i ? y2 : y1;
        ctx.beginPath(); ctx.moveTo(x - tx, y - ty); ctx.lineTo(x + tx, y + ty); ctx.stroke();
      });
      ctx.font = '600 11px ' + FONT;
      const tw = ctx.measureText(label).width;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      ctx.save();
      ctx.translate(mx, my);
      if (vertical) ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = '#F7F5F0';
      ctx.fillRect(-tw / 2 - 5, -8, tw + 10, 16);
      ctx.fillStyle = '#4E483F'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, 0);
      ctx.restore();
      ctx.restore();
    }

    function drawDimensions() {
      drawDimension(toX(0), floorY + 38, toX(L), floorY + 38, (L / 1000).toFixed(2) + ' m', false);
      drawDimension(toX(0) - 36, floorY, toX(0) - 36, toY(H), (H / 1000).toFixed(2) + ' m', true);
    }

    function drawHandle(t, y) {
      const s = toX(t), sy = toY(y);
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = BLUE; ctx.lineWidth = 1.5;
      ctx.fillRect(s - 4, sy - 4, 8, 8);
      ctx.strokeRect(s - 4, sy - 4, 8, 8);
    }

    function drawPanels(plan, w) {
      const sel = getUI().selection;
      (Array.isArray(w.panels) ? w.panels : []).forEach((pn) => {
        const r = panelRect(pn);
        if (r.t1 <= r.t0 || r.y1 <= r.y0) return;
        const x = toX(r.t0), y = toY(r.y1), width = r.t1 === r.t0 ? 0 : toX(r.t1) - x, height = toY(r.y0) - y;
        const fill = pn.color || accent(plan);
        const high = num(pn.y0, 0) >= 800;
        ctx.save();
        ctx.globalAlpha = 0.88;
        ctx.fillStyle = fill; ctx.fillRect(x, y, width, height);
        ctx.globalAlpha = 1;
        if (high) ctx.setLineDash([7, 4]);
        ctx.strokeStyle = shade(fill, -0.35); ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
        ctx.setLineDash([]);
        if (sel && sel.kind === 'panel' && sel.id === pn.id) {
          ctx.strokeStyle = BLUE; ctx.lineWidth = 2;
          ctx.strokeRect(x - 2, y - 2, width + 4, height + 4);
          handlePoints(r).forEach((h) => drawHandle(h[1], h[2]));
        }
        if (getUI().showLabels !== false && high && width > 60 && height > 20) {
          ctx.fillStyle = isLight(fill) ? 'rgba(50,46,40,0.78)' : 'rgba(255,255,255,0.9)';
          ctx.font = '10px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('离地 ' + Math.round(r.y0) + '–' + Math.round(r.y1), x + width / 2, y + height / 2);
        }
        ctx.restore();
      });
    }

    function drawOpenings(plan, w) {
      const sel = getUI().selection;
      (Array.isArray(plan.openings) ? plan.openings : []).forEach((o) => {
        if (!o || o.wallId !== w.id) return;
        const r = openingRect(o);
        if (r.t1 <= r.t0 || r.y1 <= r.y0) return;
        const x = toX(r.t0), y = toY(r.y1), width = toX(r.t1) - x, height = toY(r.y0) - y;
        const frame = color(plan, o.frameColor, o.type === 'window' ? 'glass' : 'dark');
        ctx.save();
        ctx.fillStyle = color(plan, o.color, 'white');
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = frame; ctx.lineWidth = 3;
        ctx.strokeRect(x + 1.5, y + 1.5, Math.max(0, width - 3), Math.max(0, height - 3));
        if (o.type === 'window') {
          const panes = clamp(Math.round(num(o.panes, 2)), 1, 6);
          ctx.strokeStyle = frame; ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let i = 1; i < panes; i++) {
            const px = x + width * i / panes;
            ctx.moveTo(px, y); ctx.lineTo(px, y + height);
          }
          ctx.moveTo(x, y + height / 2); ctx.lineTo(x + width, y + height / 2);
          ctx.stroke();
        } else {
          const swing = Math.min(width, height) * 0.75;
          ctx.strokeStyle = 'rgba(80,68,56,0.55)'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(x, y + height - swing); ctx.lineTo(x + swing, y + height); ctx.stroke();
          ctx.beginPath(); ctx.arc(x, y + height, swing, -Math.PI / 2, 0); ctx.stroke();
          ctx.fillStyle = frame;
          ctx.beginPath(); ctx.arc(x + width - 9, y + height / 2, 2.5, 0, Math.PI * 2); ctx.fill();
        }
        if (sel && sel.kind === 'opening' && sel.id === o.id) {
          ctx.strokeStyle = BLUE; ctx.lineWidth = 2;
          ctx.strokeRect(x - 3, y - 3, width + 6, height + 6);
        }
        ctx.restore();
      });
    }

    function drawBaseboard(plan, w) {
      if (!w.baseboard || w.baseboard.enabled === false) return;
      const bh = clamp(num(w.baseboard.height, 90), 0, H);
      if (bh <= 0) return;
      const gaps = [];
      (Array.isArray(plan.openings) ? plan.openings : []).forEach((o) => {
        if (!o || o.wallId !== w.id || o.type !== 'door' || num(o.sill, 0) > 0) return;
        const r = openingRect(o);
        if (r.t1 > r.t0) gaps.push([r.t0, r.t1]);
      });
      gaps.sort((a, b) => a[0] - b[0]);
      const segments = [];
      let cursor = 0;
      gaps.forEach((g) => {
        if (g[0] > cursor) segments.push([cursor, g[0]]);
        cursor = Math.max(cursor, g[1]);
      });
      if (cursor < L) segments.push([cursor, L]);
      const fill = baseColor(plan, w);
      ctx.save();
      ctx.fillStyle = fill;
      ctx.strokeStyle = shade(fill, -0.3); ctx.lineWidth = 1;
      segments.forEach((seg) => {
        const x = toX(seg[0]), y = toY(bh), width = toX(seg[1]) - x, height = bh * scale;
        ctx.fillRect(x, y, width, height);
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
      });
      ctx.restore();
    }

    function drawFurniture(plan, w) {
      const sel = getUI().selection;
      (Array.isArray(plan.furniture) ? plan.furniture : []).forEach((f) => {
        if (!isMounted(f, w)) return;
        const r = furnitureRect(f);
        if (r.t1 <= r.t0 || r.y1 <= r.y0) return;
        const x = toX(r.t0), y = toY(r.y1), width = toX(r.t1) - x, height = toY(r.y0) - y;
        const fill = furnitureColor(plan, f);
        const def = MR.Catalog && typeof MR.Catalog.get === 'function' ? MR.Catalog.get(f.type) : null;
        ctx.save();
        ctx.globalAlpha = 0.92; ctx.fillStyle = fill; ctx.fillRect(x, y, width, height); ctx.globalAlpha = 1;
        ctx.strokeStyle = shade(fill, -0.35); ctx.lineWidth = 1.4;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
        if (width > 30 && height > 24) {
          ctx.strokeStyle = isLight(fill) ? 'rgba(60,55,48,0.22)' : 'rgba(255,255,255,0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x + 3, y + height * 0.62); ctx.lineTo(x + width - 3, y + height * 0.62); ctx.stroke();
        }
        if (getUI().showLabels !== false && width > 34 && height > 16) {
          ctx.fillStyle = isLight(fill) ? 'rgba(42,38,34,0.82)' : 'rgba(255,255,255,0.94)';
          ctx.font = '600 11px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText((def && def.label) || f.type || '物品', x + width / 2, y + height * 0.35);
        }
        if (sel && sel.kind === 'furniture' && sel.id === f.id) {
          ctx.strokeStyle = BLUE; ctx.lineWidth = 2;
          ctx.strokeRect(x - 2, y - 2, width + 4, height + 4);
        }
        ctx.restore();
      });
    }

    function drawPreview() {
      if (!preview) return;
      const r = rect(preview.t0, preview.t1, preview.y0, preview.y1);
      const x = toX(r.t0), y = toY(r.y1), width = toX(r.t1) - x, height = toY(r.y0) - y;
      ctx.save();
      ctx.fillStyle = 'rgba(47,128,237,0.16)';
      ctx.fillRect(x, y, width, height);
      ctx.strokeStyle = BLUE; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.strokeRect(x, y, width, height);
      ctx.setLineDash([]);
      ctx.fillStyle = BLUE; ctx.font = '600 11px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(Math.round(r.t1 - r.t0) + ' × ' + Math.round(r.y1 - r.y0) + ' mm', x + width / 2, y - 5);
      ctx.restore();
    }

    function render() {
      ctx.clearRect(0, 0, vw, vh);
      ctx.fillStyle = '#F7F5F0'; ctx.fillRect(0, 0, vw, vh);
      fit();
      const w = getWall();
      if (!w || L <= 0 || H <= 0) {
        ctx.save();
        ctx.fillStyle = '#8B857C'; ctx.font = '13px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('请先在平面图中选择一面墙', vw / 2, vh / 2);
        ctx.restore();
        return;
      }
      const plan = getPlan();
      drawWallBase(plan, w);
      drawGrid();
      drawPanels(plan, w);
      drawOpenings(plan, w);
      drawBaseboard(plan, w);
      drawFurniture(plan, w);
      drawDimensions();
      drawPreview();
    }

    /* ---------- 命中测试 ---------- */
    function hitTest(sp) {
      const w = getWall();
      if (!w || L <= 0 || H <= 0) return null;
      const plan = getPlan();
      const p = fromScreen(sp);
      const tol = 7 / scale;
      const furniture = Array.isArray(plan.furniture) ? plan.furniture : [];
      for (let i = furniture.length - 1; i >= 0; i--) {
        const f = furniture[i];
        if (isMounted(f, w) && inRect(p, furnitureRect(f), tol)) return { kind: 'furniture', id: f.id };
      }
      const openings = Array.isArray(plan.openings) ? plan.openings : [];
      for (let i = openings.length - 1; i >= 0; i--) {
        const o = openings[i];
        if (o && o.wallId === w.id && inRect(p, openingRect(o), tol)) return { kind: 'opening', id: o.id };
      }
      const sel = getUI().selection;
      if (sel && sel.kind === 'panel') {
        const pn = findById(w.panels, sel.id);
        if (pn) {
          const handles = handlePoints(panelRect(pn));
          for (let i = 0; i < handles.length; i++) {
            const h = handles[i];
            if (Math.hypot(toX(h[1]) - sp[0], toY(h[2]) - sp[1]) <= 8) {
              return { kind: 'panel-handle', id: pn.id, handle: h[0] };
            }
          }
        }
      }
      const panels = Array.isArray(w.panels) ? w.panels : [];
      for (let i = panels.length - 1; i >= 0; i--) {
        const pn = panels[i];
        if (pn && inRect(p, panelRect(pn), tol)) return { kind: 'panel', id: pn.id };
      }
      if (inRect(p, { t0: 0, t1: L, y0: 0, y1: H }, 0)) return { kind: 'wall', id: w.id };
      return null;
    }

    /* ---------- 交互 ---------- */
    function release(e) { try { canvas.releasePointerCapture(e.pointerId); } catch (err) {} }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const w = getWall();
      if (!w || L <= 0 || H <= 0) return;
      const sp = evtPoint(e), p = fromScreen(sp);
      if (tool === 'panel') {
        if (p.t < 0 || p.t > L || p.y < 0 || p.y > H) return;
        const start = { t: clamp(p.t, 0, L), y: clamp(p.y, 0, H) };
        drag = { type: 'create-panel', start: start };
        preview = { t0: start.t, t1: start.t, y0: start.y, y1: start.y };
        canvas.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      const hit = hitTest(sp);
      call('onSelect', hit && (hit.kind === 'panel-handle' ? { kind: 'panel', id: hit.id } : hit));
      if (!hit) return;
      const plan = getPlan();
      if (hit.kind === 'panel' || hit.kind === 'panel-handle') {
        const pn = findById(w.panels, hit.id);
        if (!pn) return;
        drag = {
          type: hit.kind === 'panel-handle' ? 'panel-resize' : 'panel-move',
          id: hit.id, handle: hit.handle, start: { t: p.t, y: p.y }, orig: draggableRect(pn)
        };
      } else if (hit.kind === 'furniture') {
        const f = findById(plan.furniture, hit.id);
        if (!f) return;
        if (f.locked) { status('该家具已锁定'); return; }
        drag = {
          type: 'furniture', id: hit.id, start: { t: p.t, y: p.y },
          orig: { t: num(f.t, 0), mount: num(f.mount, 0), height: Math.max(0, num(f.height, 0)) }
        };
      } else return;
      call('onBegin');
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    canvas.addEventListener('pointermove', (e) => {
      const w = getWall();
      if (!w || L <= 0 || H <= 0) { status(''); return; }
      const sp = evtPoint(e), p = fromScreen(sp);
      status('沿墙 ' + Math.round(clamp(p.t, 0, L)) + ' mm · 离地 ' + Math.round(clamp(p.y, 0, H)) + ' mm');
      if (!drag) {
        canvas.style.cursor = tool === 'panel' ? 'crosshair' : (hitTest(sp) ? 'pointer' : 'default');
        return;
      }
      if (drag.type === 'create-panel') {
        const cur = { t: clamp(p.t, 0, L), y: clamp(p.y, 0, H) };
        preview = { t0: drag.start.t, t1: cur.t, y0: drag.start.y, y1: cur.y };
        render();
        return;
      }
      const plan = getPlan();
      if (drag.type === 'panel-move') {
        const pn = findById(w.panels, drag.id);
        if (!pn) return;
        const width = Math.min(drag.orig.t1 - drag.orig.t0, L);
        const height = Math.min(drag.orig.y1 - drag.orig.y0, H);
        const t0 = clamp(drag.orig.t0 + p.t - drag.start.t, 0, Math.max(0, L - width));
        const y0 = clamp(drag.orig.y0 + p.y - drag.start.y, 0, Math.max(0, H - height));
        pn.t0 = Math.round(t0); pn.t1 = Math.round(t0 + width);
        pn.y0 = Math.round(y0); pn.y1 = Math.round(y0 + height);
      } else if (drag.type === 'panel-resize') {
        const pn = findById(w.panels, drag.id);
        if (!pn) return;
        const r = Object.assign({}, drag.orig), h = drag.handle || '';
        const t = clamp(p.t, 0, L), y = clamp(p.y, 0, H);
        if (h.indexOf('w') >= 0) r.t0 = clamp(t, 0, Math.max(0, r.t1 - MIN_SIZE));
        if (h.indexOf('e') >= 0) r.t1 = clamp(t, Math.min(L, r.t0 + MIN_SIZE), L);
        if (h.indexOf('n') >= 0) r.y0 = clamp(y, 0, Math.max(0, r.y1 - MIN_SIZE));
        if (h.indexOf('s') >= 0) r.y1 = clamp(y, Math.min(H, r.y0 + MIN_SIZE), H);
        pn.t0 = Math.round(r.t0); pn.t1 = Math.round(r.t1);
        pn.y0 = Math.round(r.y0); pn.y1 = Math.round(r.y1);
      } else if (drag.type === 'furniture') {
        const f = findById(plan.furniture, drag.id);
        if (!f) return;
        const half = Math.min(Math.max(0, num(f.width, 0)) / 2, L / 2);
        const t = clamp(drag.orig.t + p.t - drag.start.t, half, L - half);
        const maxMount = Math.max(0, H - drag.orig.height);
        const mount = clamp(drag.orig.mount + p.y - drag.start.y, 0, maxMount);
        f.t = Math.round(t); f.mount = Math.round(mount);
        f.auto = false;
        if (S && typeof S.attachToWall === 'function') S.attachToWall(f, w, f.t, f.side);
        f.mount = Math.round(mount);
      } else return;
      call('onChange');
      render();
    });

    canvas.addEventListener('pointerup', (e) => {
      if (!drag) return;
      const w = getWall();
      const sp = evtPoint(e), p = fromScreen(sp);
      if (drag.type === 'create-panel') {
        const r = rect(drag.start.t, clamp(p.t, 0, L), drag.start.y, clamp(p.y, 0, H));
        preview = null; drag = null; release(e);
        if (!w || r.t1 - r.t0 < MIN_SIZE || r.y1 - r.y0 < MIN_SIZE) {
          status('色板太小：至少 50 × 50 mm'); render(); return;
        }
        const plan = getPlan();
        if (!Array.isArray(w.panels)) w.panels = [];
        call('onBegin');
        const pn = {
          id: S && typeof S.uid === 'function' ? S.uid('p') : 'p-' + Date.now().toString(36),
          t0: Math.round(r.t0), t1: Math.round(r.t1),
          y0: Math.round(r.y0), y1: Math.round(r.y1),
          color: accent(plan)
        };
        w.panels.push(pn);
        call('onChange');
        call('onSelect', { kind: 'panel', id: pn.id });
        call('onCommit');
        render();
        return;
      }
      call('onCommit');
      drag = null; release(e);
    });

    canvas.addEventListener('pointercancel', (e) => {
      if (drag && drag.type !== 'create-panel') call('onCommit');
      drag = null; preview = null; release(e); render();
    });

    canvas.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      const dt = e.dataTransfer;
      const type = dt && (dt.getData('text/plain') || dt.getData('application/x-museroom-item'));
      const def = MR.Catalog && typeof MR.Catalog.get === 'function' ? MR.Catalog.get(type) : null;
      if (!def) { status('未知的家具类型：' + (type || '')); return; }
      const w = getWall();
      if (!w || L <= 0 || H <= 0) return;
      const p = fromScreen(evtPoint(e));
      const height = Math.max(0, num(def.h, 0));
      const t = clamp(p.t, 0, L);
      const mount = clamp(p.y - height / 2, 0, Math.max(0, H - height));
      call('onAddFurniture', type, Math.round(t), Math.round(mount));
      status('已添加：' + (def.name || def.label || type));
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    function setTool(next) {
      if (drag && drag.type !== 'create-panel') call('onCommit');
      tool = next === 'panel' ? 'panel' : 'select';
      drag = null; preview = null;
      canvas.style.cursor = tool === 'panel' ? 'crosshair' : 'default';
      render();
    }

    resize();
    return { render: render, resize: resize, setTool: setTool };
  }

  MR.WallView = { create: create };
})(typeof globalThis !== 'undefined' ? globalThis : window);
