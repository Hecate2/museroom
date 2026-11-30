/* 全局设计数据模型：主题、墙、门窗、房间、家具、持久化、识别结果导入 */
(function (global) {
  'use strict';
  const MR = global.MR = global.MR || {};
  const G = MR.Geom;

  const STORAGE_KEY = 'museroom.plan.v3';

  const THEMES = [
    { id: 'cream', name: '奶油风', wall: '#F2EBDD', floor: '#D9B98C', wood: '#B98A56', fabric: '#C8B7A4', metal: '#C9C4BC', accent: '#C97B63', dark: '#3B3733', white: '#FBF9F5', plant: '#5F7A55', glass: '#BBD9D8' },
    { id: 'modern', name: '现代简约', wall: '#F5F5F3', floor: '#B9ADA0', wood: '#8E8174', fabric: '#8C9AA3', metal: '#9DA3A8', accent: '#4C6E8A', dark: '#33383C', white: '#FFFFFF', plant: '#4F7A52', glass: '#B7D3DF' },
    { id: 'wood', name: '原木日式', wall: '#EFE6D5', floor: '#C89C64', wood: '#A2703C', fabric: '#B8A787', metal: '#8B8B85', accent: '#9A6C4A', dark: '#40382E', white: '#FCF8EF', plant: '#5D7E45', glass: '#C2D9CD' },
    { id: 'wabi', name: '侘寂风', wall: '#E4DFD5', floor: '#BEB1A0', wood: '#9A8C79', fabric: '#B6AEA1', metal: '#A8A097', accent: '#8C8072', dark: '#4A453F', white: '#F6F2EB', plant: '#74806A', glass: '#CBD1C8' },
    { id: 'industrial', name: '工业风', wall: '#CFCBC5', floor: '#8B867F', wood: '#7C6350', fabric: '#6D7378', metal: '#6E757A', accent: '#B06A3C', dark: '#2E3235', white: '#EDEDEA', plant: '#58704A', glass: '#A9C0C7' },
    { id: 'nordic', name: '北欧蓝', wall: '#EDF2F4', floor: '#D3BFA6', wood: '#B08D67', fabric: '#7D9BA8', metal: '#AEB5BA', accent: '#4B7085', dark: '#37424A', white: '#FFFFFF', plant: '#608368', glass: '#BEDDE5' }
  ];

  let seq = 0;
  function uid(prefix) {
    seq += 1;
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + seq.toString(36) + Math.random().toString(36).slice(2, 6);
  }
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  function color(v, fallback) {
    return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback;
  }

  function themeById(id) { return THEMES.find((t) => t.id === id) || THEMES[0]; }

  function createEmptyPlan(name) {
    return {
      version: 3,
      id: uid('plan'),
      name: name || '我的家',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      theme: Object.assign({}, themeById('cream'), { id: 'cream' }),
      settings: { grid: 100, snap: true, wallHeight: 2800, units: 'mm' },
      walls: [], openings: [], rooms: [], furniture: []
    };
  }

  function demoPlan() {
    const p = createEmptyPlan('示例：舒适两居');
    const W = (a, b, kind) => ({ id: uid('w'), a, b, thickness: kind === 'exterior' ? 240 : 120, height: 2800, kind: kind || 'interior', color: null, baseboard: { enabled: true, height: 90, color: null }, panels: [] });
    p.walls = [
      W([0, 0], [9000, 0], 'exterior'), W([9000, 0], [9000, 7200], 'exterior'),
      W([9000, 7200], [0, 7200], 'exterior'), W([0, 7200], [0, 0], 'exterior'),
      W([4800, 0], [4800, 4300]), W([0, 4300], [4800, 4300]),
      W([4800, 4300], [9000, 4300]), W([6200, 4300], [6200, 7200])
    ];
    const onWall = (i, t, width, height, type, sill) => p.openings.push({ id: uid('o'), wallId: p.walls[i].id, t, width, height, sill, type, color: null, frameColor: null, panes: 2 });
    onWall(0, 1800, 1800, 2300, 'window', 900);
    onWall(1, 2400, 900, 2100, 'door', 0);
    onWall(2, 6300, 1800, 2300, 'window', 900);
    onWall(3, 1800, 900, 2100, 'door', 0);
    onWall(4, 1900, 800, 2100, 'door', 0);
    onWall(6, 1600, 800, 2100, 'door', 0);
    onWall(7, 1500, 800, 2100, 'door', 0);
    p.rooms = [
      { id: uid('r'), name: '客厅', category: 'living', polygon: [[0, 0], [4800, 0], [4800, 4300], [0, 4300]], floorColor: null },
      { id: uid('r'), name: '主卧', category: 'bedroom', polygon: [[4800, 0], [9000, 0], [9000, 4300], [4800, 4300]], floorColor: null },
      { id: uid('r'), name: '厨房', category: 'kitchen', polygon: [[0, 4300], [4800, 4300], [4800, 7200], [0, 7200]], floorColor: null },
      { id: uid('r'), name: '卫生间', category: 'bath', polygon: [[4800, 4300], [6200, 4300], [6200, 7200], [4800, 7200]], floorColor: null },
      { id: uid('r'), name: '次卧', category: 'bedroom', polygon: [[6200, 4300], [9000, 4300], [9000, 7200], [6200, 7200]], floorColor: null }
    ];
    autoFurnish(p);
    return p;
  }

  /** 清洗外部 JSON，避免异常数据导致渲染器崩溃 */
  function normalize(raw) {
    const p = createEmptyPlan(raw && raw.name);
    if (!raw || typeof raw !== 'object') return p;
    p.id = typeof raw.id === 'string' ? raw.id : p.id;
    p.createdAt = raw.createdAt || p.createdAt;
    p.updatedAt = raw.updatedAt || p.updatedAt;
    if (raw.theme && typeof raw.theme === 'object') {
      const base = themeById(raw.theme.id);
      Object.keys(base).forEach((k) => {
        if (k === 'id' || k === 'name') return;
        base[k] = color(raw.theme[k], base[k]);
      });
      p.theme = base;
      p.theme.name = String(raw.theme.name || '自定义主题').slice(0, 20);
    }
    if (raw.settings) {
      p.settings.grid = Math.max(0, num(raw.settings.grid, 100));
      p.settings.snap = raw.settings.snap !== false;
      p.settings.wallHeight = Math.max(1800, Math.min(5000, num(raw.settings.wallHeight, 2800)));
    }
    p.walls = (Array.isArray(raw.walls) ? raw.walls : []).map((w) => ({
      id: String(w.id || uid('w')),
      a: [num(w.a && w.a[0], 0), num(w.a && w.a[1], 0)],
      b: [num(w.b && w.b[0], 1000), num(w.b && w.b[1], 0)],
      thickness: Math.max(40, Math.min(600, num(w.thickness, 200))),
      height: Math.max(1800, Math.min(5000, num(w.height, p.settings.wallHeight))),
      kind: w.kind === 'exterior' ? 'exterior' : 'interior',
      color: color(w.color, null),
      baseboard: {
        enabled: !w.baseboard || w.baseboard.enabled !== false,
        height: Math.max(0, Math.min(300, num(w.baseboard && w.baseboard.height, 90))),
        color: color(w.baseboard && w.baseboard.color, null)
      },
      panels: (Array.isArray(w.panels) ? w.panels : []).map((pn) => ({
        id: String(pn.id || uid('p')),
        t0: num(pn.t0, 0), t1: num(pn.t1, 500),
        y0: num(pn.y0, 0), y1: num(pn.y1, 1200),
        color: color(pn.color, p.theme.accent)
      }))
    })).filter((w) => G.V.dist(w.a, w.b) > 10);
    const wallIds = new Set(p.walls.map((w) => w.id));
    p.openings = (Array.isArray(raw.openings) ? raw.openings : []).map((o) => ({
      id: String(o.id || uid('o')),
      wallId: wallIds.has(o.wallId) ? o.wallId : (p.walls[0] && p.walls[0].id),
      t: num(o.t, 1000), width: Math.max(200, Math.min(4000, num(o.width, 900))),
      height: Math.max(300, Math.min(2800, num(o.height, 2100))),
      sill: Math.max(0, Math.min(2000, num(o.sill, 0))),
      type: o.type === 'window' ? 'window' : 'door',
      color: color(o.color, null), frameColor: color(o.frameColor, null),
      panes: Math.max(1, Math.min(4, num(o.panes, 2)))
    })).filter((o) => o.wallId);
    p.rooms = (Array.isArray(raw.rooms) ? raw.rooms : []).map((r) => ({
      id: String(r.id || uid('r')),
      name: String(r.name || '房间').slice(0, 24),
      category: typeof r.category === 'string' ? r.category : guessCategory(r.name),
      polygon: (Array.isArray(r.polygon) ? r.polygon : []).map((pt) => [num(pt[0], 0), num(pt[1], 0)]),
      floorColor: color(r.floorColor, null)
    })).filter((r) => r.polygon.length >= 3);
    p.furniture = (Array.isArray(raw.furniture) ? raw.furniture : []).map((f) => {
      const def = MR.Catalog.get(f.type) || MR.Catalog.items[0];
      return {
        id: String(f.id || uid('f')), type: def.type,
        x: num(f.x, 0), y: num(f.y, 0), rotation: num(f.rotation, 0),
        width: Math.max(100, num(f.width, def.w)), depth: Math.max(100, num(f.depth, def.d)),
        height: Math.max(50, num(f.height, def.h)),
        color: color(f.color, null), locked: !!f.locked
      };
    });
    return p;
  }

  function serialize(plan) {
    plan.updatedAt = new Date().toISOString();
    return JSON.stringify(plan, null, 2);
  }
  function parse(json) { return normalize(JSON.parse(json)); }
  function save(plan) {
    try { global.localStorage && localStorage.setItem(STORAGE_KEY, serialize(plan)); return true; }
    catch (e) { return false; }
  }
  function load() {
    try {
      const s = global.localStorage && localStorage.getItem(STORAGE_KEY);
      return s ? normalize(JSON.parse(s)) : null;
    } catch (e) { return null; }
  }
  function clearSaved() { try { global.localStorage && localStorage.removeItem(STORAGE_KEY); } catch (e) {} }

  function wallLength(w) { return G.V.dist(w.a, w.b); }
  function wallDir(w) { return G.V.norm(G.V.sub(w.b, w.a)); }
  function wallNormal(w) { const d = wallDir(w); return [-d[1], d[0]]; }
  function wallPoint(w, t) { const d = wallDir(w); return [w.a[0] + d[0] * t, w.a[1] + d[1] * t]; }

  const KEY_TO_COLOR = { wall: 'wall', floor: 'floor', wood: 'wood', fabric: 'fabric', metal: 'metal', accent: 'accent', dark: 'dark', white: 'white', plant: 'plant', glass: 'glass' };
  function effective(plan, hex, key) { return color(hex, plan.theme[KEY_TO_COLOR[key] || key] || '#CCCCCC'); }
  function wallColor(plan, w) { return effective(plan, w.color, 'wall'); }
  function floorColor(plan, r) { return effective(plan, r.floorColor, 'floor'); }
  function baseColor(plan, w) { return effective(plan, w.baseboard.color, 'white'); }
  function furnitureColor(plan, f) {
    const def = MR.Catalog.get(f.type);
    return effective(plan, f.color, (def && def.colorKey) || 'wood');
  }

  function applyTheme(plan, id) {
    const t = themeById(id);
    Object.keys(t).forEach((k) => { plan.theme[k] = t[k]; });
    // 主题色只覆盖跟随主题的对象；手动指定的颜色保持用户选择
    return plan;
  }

  function guessCategory(name) {
    const s = String(name || '');
    if (/客厅|起居|living/i.test(s)) return 'living';
    if (/卧|bed/i.test(s)) return 'bedroom';
    if (/厨房|厨|kitchen/i.test(s)) return 'kitchen';
    if (/餐|dining/i.test(s)) return 'dining';
    if (/书房|办公|study/i.test(s)) return 'study';
    if (/卫浴|卫生间|浴室|洗手|bath/i.test(s)) return 'bath';
    if (/阳台|balcony/i.test(s)) return 'other';
    return 'other';
  }

  function addFurniture(plan, type, x, y, opts) {
    const def = MR.Catalog.get(type);
    if (!def) return null;
    opts = opts || {};
    const f = {
      id: uid('f'), type, x, y, rotation: num(opts.rotation, 0),
      width: num(opts.width, def.w), depth: num(opts.depth, def.d), height: num(opts.height, def.h),
      color: color(opts.color, null), locked: !!opts.locked
    };
    plan.furniture.push(f);
    return f;
  }

  /** 根据房间类型与尺寸生成一套可继续编辑的初始摆设 */
  function autoFurnish(plan, onlyRoomId) {
    const presets = {
      living: ['sofa3', 'coffee', 'tvcab', 'rug', 'plant', 'floorlamp'],
      bedroom: ['bed18', 'nightstand', 'wardrobe', 'plant'],
      dining: ['dining4', 'chair', 'chair', 'plant'],
      kitchen: ['counter', 'fridge', 'washer'],
      study: ['desk', 'officechair', 'bookshelf'],
      bath: ['toilet', 'basin', 'shower'],
      other: ['plant']
    };
    (plan.rooms || []).forEach((room) => {
      if (onlyRoomId && room.id !== onlyRoomId) return;
      const box = G.bbox(room.polygon);
      if (box.w < 1600 || box.h < 1600) return;
      const cx = box.cx, cy = box.cy;
      const list = presets[room.category] || presets.other;
      const margin = 700;
      const spots = [
        [cx, box.minY + margin], [cx, box.minY + margin * 1.9],
        [box.minX + margin, cy], [box.maxX - margin, cy],
        [box.maxX - margin, box.minY + margin], [box.minX + margin, box.maxY - margin]
      ];
      list.forEach((type, i) => {
        const def = MR.Catalog.get(type);
        const spot = spots[i % spots.length];
        const x = Math.max(box.minX + def.w / 2, Math.min(box.maxX - def.w / 2, spot[0]));
        const y = Math.max(box.minY + def.d / 2, Math.min(box.maxY - def.d / 2, spot[1]));
        if (!G.pointInPolygon([x, y], room.polygon) && !G.pointInPolygon([cx, cy], room.polygon)) return;
        let rot = 0;
        if (i === 0) rot = box.w > box.h ? 0 : 90;
        addFurniture(plan, type, x, y, { rotation: rot });
      });
    });
    return plan;
  }

  MR.State = {
    STORAGE_KEY, THEMES, uid, createEmptyPlan, demoPlan, normalize, serialize, parse,
    save, load, clearSaved, themeById, wallLength, wallDir, wallNormal, wallPoint,
    wallColor, floorColor, baseColor, furnitureColor, effective, applyTheme,
    guessCategory, addFurniture, autoFurnish
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
