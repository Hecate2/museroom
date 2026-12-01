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

  // 必须返回副本：plan.theme 会被用户改色，不能污染全局预设
  function themeById(id) {
    const found = THEMES.find((t) => t.id === id) || THEMES[0];
    return Object.assign({}, found);
  }

  function createEmptyPlan(name) {
    return {
      version: 4,
      id: uid('plan'),
      name: name || '我的家',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      theme: Object.assign({}, themeById('cream'), { id: 'cream' }),
      settings: { grid: 100, snap: true, wallHeight: 2800, units: 'mm', activeLevelId: 'L1' },
      levels: [{ id: 'L1', name: '1F', elevation: 0, height: 2800 }],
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
    return normalize(p);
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
      if (raw.settings.activeLevelId != null) p.settings.activeLevelId = String(raw.settings.activeLevelId);
    }
    const levels = Array.isArray(raw.levels) ? raw.levels : [];
    if (levels.length) {
      p.levels = levels.map((lv, i) => ({
        id: String(lv.id || ('L' + (i + 1))),
        name: String(lv.name || ('第 ' + (i + 1) + ' 层')).slice(0, 20),
        elevation: Math.max(-50000, Math.min(200000, num(lv.elevation, i * 3000))),
        height: Math.max(1800, Math.min(5000, num(lv.height, p.settings.wallHeight)))
      }));
    } else {
      // 旧方案没有 levels：默认单层，层高跟随 settings.wallHeight
      p.levels[0].height = p.settings.wallHeight;
    }
    const levelIds = new Set(p.levels.map((lv) => lv.id));
    const defaultLevel = p.levels[0].id;
    const levelOf = (obj) => (obj && levelIds.has(obj.levelId) ? obj.levelId : defaultLevel);
    if (!levelIds.has(p.settings.activeLevelId)) p.settings.activeLevelId = defaultLevel;
    p.walls = (Array.isArray(raw.walls) ? raw.walls : []).map((w) => ({
      id: String(w.id || uid('w')),
      levelId: levelOf(w),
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
      levelId: levelOf(o),
      wallId: wallIds.has(o.wallId) ? o.wallId : null,
      t: num(o.t, 1000), width: Math.max(200, Math.min(4000, num(o.width, 900))),
      height: Math.max(300, Math.min(2800, num(o.height, 2100))),
      sill: Math.max(0, Math.min(2000, num(o.sill, 0))),
      type: o.type === 'window' ? 'window' : 'door',
      color: color(o.color, null), frameColor: color(o.frameColor, null),
      panes: Math.max(1, Math.min(4, num(o.panes, 2)))
    })).filter((o) => o.wallId);
    const wallById = new Map(p.walls.map((w) => [w.id, w]));
    p.openings.forEach((o) => clampOpeningToWall(wallById.get(o.wallId), o));
    p.rooms = (Array.isArray(raw.rooms) ? raw.rooms : []).map((r) => ({
      id: String(r.id || uid('r')),
      levelId: levelOf(r),
      name: String(r.name || '房间').slice(0, 24),
      category: typeof r.category === 'string' ? r.category : guessCategory(r.name),
      polygon: (Array.isArray(r.polygon) ? r.polygon : []).map((pt) => [num(pt[0], 0), num(pt[1], 0)]),
      floorColor: color(r.floorColor, null)
    })).filter((r) => r.polygon.length >= 3);
    p.furniture = (Array.isArray(raw.furniture) ? raw.furniture : []).map((f) => {
      const def = MR.Catalog.get(f.type);
      const fallback = def || MR.Catalog.items[0];
      return {
        id: String(f.id || uid('f')), type: String(f.type || fallback.type),
        levelId: levelOf(f),
        x: num(f.x, 0), y: num(f.y, 0), rotation: num(f.rotation, 0),
        width: Math.max(100, num(f.width, fallback.w)), depth: Math.max(100, num(f.depth, fallback.d)),
        height: Math.max(50, num(f.height, fallback.h)),
        mount: Math.max(0, Math.min(4000, num(f.mount, fallback.mount || 0))),
        t: num(f.t, null),
        wallId: wallIds.has(f.wallId) ? f.wallId : null,
        side: f.side === -1 || f.side === 1 ? f.side : null,
        auto: !!f.auto,
        color: color(f.color, null), locked: !!f.locked
      };
    });
    if (typeof raw.source === 'string') p.source = raw.source.slice(0, 20);
    reattachFurniture(p);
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
    const levels = plan.levels || [];
    const levelId = opts.levelId || (plan.settings && plan.settings.activeLevelId) || (levels[0] && levels[0].id) || 'L1';
    let height = num(opts.height, def.h);
    if (type === 'stairs' && opts.height == null) {
      // loft 楼梯总高 = 本层地面到上一层地面的高差（含楼板），没有上层时用目录默认值
      const base = levels.find((lv) => lv.id === levelId);
      const next = base && levels.filter((lv) => lv.elevation > base.elevation)
        .sort((a, b) => a.elevation - b.elevation)[0];
      if (next) height = Math.max(1800, Math.min(5000, next.elevation - base.elevation));
    }
    const f = {
      id: uid('f'), type, levelId,
      x, y, rotation: num(opts.rotation, 0),
      width: num(opts.width, def.w), depth: num(opts.depth, def.d), height,
      mount: Math.max(0, Math.min(4000, num(opts.mount, def.mount || 0))),
      wallId: opts.wallId || null, auto: !!opts.auto,
      color: color(opts.color, null), locked: !!opts.locked
    };
    plan.furniture.push(f);
    return f;
  }

  /**
   * 根据房间类型与尺寸生成初始摆设。
   * 每件家具先选靠墙/居中的理想位置，再检查是否越界或与已有家具重叠，
   * 失败时回退到房间内的网格搜索，避免“床压衣柜”这类明显错误。
   */
  function autoFurnish(plan, onlyRoomId) {
    const layouts = {
      living: [
        { type: 'sofa3', at: 'top' }, { type: 'tvcab', at: 'bottom' },
        { type: 'coffee', at: 'center' }, { type: 'rug', at: 'center', overlap: true },
        { type: 'plant', at: 'topRight' }, { type: 'floorlamp', at: 'bottomLeft' }
      ],
      bedroom: [
        { type: 'bed18', at: 'top' }, { type: 'nightstand', at: 'topLeft' },
        { type: 'wardrobe', at: 'right', rot: 90 }, { type: 'plant', at: 'bottomRight' }
      ],
      dining: [
        { type: 'dining4', at: 'center' }, { type: 'chair', at: 'top' },
        { type: 'chair', at: 'bottom' }, { type: 'plant', at: 'topRight' }
      ],
      kitchen: [
        { type: 'counter', at: 'top' }, { type: 'fridge', at: 'bottomRight' },
        { type: 'washer', at: 'bottomLeft' }
      ],
      study: [
        { type: 'desk', at: 'top' }, { type: 'officechair', at: 'center' },
        { type: 'bookshelf', at: 'right', rot: 90 }
      ],
      bath: [
        { type: 'toilet', at: 'topLeft' }, { type: 'basin', at: 'bottom' },
        { type: 'shower', at: 'topRight' }
      ],
      other: [{ type: 'plant', at: 'bottomRight' }]
    };

    function footprint(def, rot) {
      return (rot % 180 === 0) ? [def.w, def.d] : [def.d, def.w];
    }
    function rectAt(x, y, w, d, rot) {
      const a = rot * Math.PI / 180;
      const hw = w / 2, hd = d / 2;
      return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([px, py]) =>
        [x + px * Math.cos(a) - py * Math.sin(a), y + px * Math.sin(a) + py * Math.cos(a)]);
    }
    function aabb(corners) {
      const b = G.bbox(corners);
      return [b.minX, b.minY, b.maxX, b.maxY];
    }
    function inside(room, corners, box) {
      return corners.every((p) => G.pointInPolygon(p, room.polygon)) &&
        corners.every((p) => p[0] >= box.minX - 30 && p[0] <= box.maxX + 30 && p[1] >= box.minY - 30 && p[1] <= box.maxY + 30);
    }
    function clash(a, b) {
      return a[0] < b[2] + 40 && b[0] < a[2] + 40 && a[1] < b[3] + 40 && b[1] < a[3] + 40;
    }

    (plan.rooms || []).forEach((room) => {
      if (onlyRoomId && room.id !== onlyRoomId) return;
      const box = G.bbox(room.polygon);
      if (box.w < 1200 || box.h < 1200 || !G.pointInPolygon([box.cx, box.cy], room.polygon)) return;
      const margin = Math.min(450, box.w * 0.12, box.h * 0.12);
      const list = layouts[room.category] || layouts.other;
      const roomLevel = room.levelId || (plan.settings && plan.settings.activeLevelId) || 'L1';
      // 重复的“一键布置”只替换本层自动生成的摆设，保留用户手动调整过的家具
      plan.furniture = plan.furniture.filter((f) => !(f.auto && f.levelId === roomLevel && G.pointInPolygon([f.x, f.y], room.polygon)));
      const placed = plan.furniture.filter((f) => (f.levelId || 'L1') === roomLevel && G.pointInPolygon([f.x, f.y], room.polygon));

      list.forEach((rec) => {
        let type = rec.type;
        let def = MR.Catalog.get(type);
        if (!def) return;
        if (type === 'bed18' && (box.w < 2500 || box.h < 2600)) {
          type = 'bed15'; def = MR.Catalog.get(type);
        }
        if (!def) return;
        let rot = rec.rot != null ? rec.rot : (box.h > box.w && ['sofa3', 'counter', 'desk', 'coffee', 'dining4', 'tvcab'].indexOf(rec.type) >= 0 ? 90 : 0);
        const fits = (d, r) => {
          const [w, h] = footprint(d, r);
          return w <= box.w - 2 * margin && h <= box.h - 2 * margin;
        };
        if (!fits(def, rot)) {
          const alt = rot ? 0 : 90;
          if (!fits(def, alt)) return;
          rot = alt;
        }
        const [fw, fd] = footprint(def, rot);
        const left = box.minX + margin + fw / 2, right = box.maxX - margin - fw / 2;
        const top = box.minY + margin + fd / 2, bottom = box.maxY - margin - fd / 2;
        const ideal = {
          top: [box.cx, top], bottom: [box.cx, bottom], center: [box.cx, box.cy],
          left: [left, box.cy], right: [right, box.cy],
          topLeft: [left, top], topRight: [right, top],
          bottomLeft: [left, bottom], bottomRight: [right, bottom]
        }[rec.at] || [box.cx, box.cy];
        const candidates = [ideal, [box.cx, box.cy]];
        for (let x = left; x <= right; x += Math.max(200, fw / 3)) {
          for (let y = top; y <= bottom; y += Math.max(200, fd / 3)) candidates.push([x, y]);
        }
        for (const [x, y] of candidates) {
          const corners = rectAt(x, y, def.w, def.d, rot);
          if (!inside(room, corners, box)) continue;
          const rect = aabb(corners);
          if (!rec.overlap && placed.some((f) => {
            const fd2 = MR.Catalog.get(f.type) || def;
            return clash(rect, aabb(rectAt(f.x, f.y,
              Number.isFinite(f.width) ? f.width : fd2.w,
              Number.isFinite(f.depth) ? f.depth : fd2.d, f.rotation)));
          })) continue;
          const added = addFurniture(plan, type, Math.round(x), Math.round(y), { rotation: rot, auto: true, levelId: roomLevel });
          if (added) placed.push(added);
          return;
        }
      });
    });
    return plan;
  }

  function wallAngle(w) {
    const deg = Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180 / Math.PI;
    return ((Math.round(deg * 10) / 10) % 360 + 360) % 360;
  }
  /** 保持起点和方向，修改墙长 */
  function setWallLength(w, length) {
    const L = wallLength(w);
    if (L < 1) return w;
    const k = Math.max(100, Math.min(100000, num(length, L))) / L;
    w.b = [w.a[0] + (w.b[0] - w.a[0]) * k, w.a[1] + (w.b[1] - w.a[1]) * k];
    return w;
  }
  /** 保持起点和长度，修改墙的角度（0° 向右，90° 向下） */
  function setWallAngle(w, deg) {
    const L = wallLength(w);
    if (L < 1) return w;
    const rad = num(deg, 0) * Math.PI / 180;
    w.b = [w.a[0] + Math.cos(rad) * L, w.a[1] + Math.sin(rad) * L];
    return w;
  }

  /** 找到离点最近的墙（用于拖放时自动贴墙） */
  function nearestWall(plan, p, tolerance) {
    let best = null;
    (plan.walls || []).forEach((w) => {
      const pr = G.projectOnSegment(p, w.a, w.b);
      if (pr.dist <= (tolerance || 800) && (!best || pr.dist < best.dist)) {
        best = { wall: w, dist: pr.dist, t: pr.t * wallLength(w) };
      }
    });
    return best;
  }

  /** 点位于墙的哪一侧：+1 为墙法线方向，-1 为反方向 */
  function wallSide(wall, p) {
    const n = wallNormal(wall);
    return (p[0] - wall.a[0]) * n[0] + (p[1] - wall.a[1]) * n[1] >= 0 ? 1 : -1;
  }

  /** 将家具贴到墙的一侧：中心离开墙面半个墙厚 + 半个家具深度 */
  function attachToWall(f, wall, t, side) {
    const s = side === -1 ? -1 : 1;
    const n = wallNormal(wall);
    const nx = n[0] * s, ny = n[1] * s;
    const len = wallLength(wall);
    const along = Math.max(0, Math.min(len, num(t, 0)));
    const center = wallPoint(wall, along);
    const off = wall.thickness / 2 + f.depth / 2 + 20;
    f.x = Math.round(center[0] + nx * off);
    f.y = Math.round(center[1] + ny * off);
    f.rotation = ((-Math.round(Math.atan2(nx, ny) * 180 / Math.PI)) % 360 + 360) % 360;
    f.t = Math.round(along);
    f.wallId = wall.id;
    f.side = s;
    return f;
  }

  /** 墙面移动、旋转或改厚后，重新贴合所有挂件，并保持原来的墙面一侧 */
  function reattachFurniture(plan) {
    (plan.furniture || []).forEach((f) => {
      if (!f.wallId) return;
      const wall = (plan.walls || []).find((w) => w.id === f.wallId);
      if (!wall) { f.wallId = null; return; }
      if (f.levelId && wall.levelId && f.levelId !== wall.levelId) { f.wallId = null; return; }
      f.mount = Math.max(0, Math.min(num(f.mount, 0), Math.max(0, wall.height - f.height)));
      const t = Number.isFinite(f.t) ? f.t :
        G.projectOnSegment([f.x, f.y], wall.a, wall.b).t * wallLength(wall);
      const side = f.side === -1 || f.side === 1 ? f.side : wallSide(wall, [f.x, f.y]);
      attachToWall(f, wall, t, side);
    });
    return plan;
  }

  /** 把门窗收进墙体范围：宽度不超过墙长，中心不越出两端 */
  function clampOpeningToWall(wall, o) {
    if (!wall || !o) return o;
    const L = wallLength(wall);
    o.width = Math.max(200, Math.min(num(o.width, 900), Math.max(240, L - 40)));
    const half = Math.min(o.width / 2, L / 2);
    o.t = Math.max(half, Math.min(L - half, num(o.t, L / 2)));
    return o;
  }

  /**
   * 沿一面墙紧凑排布电器/吊柜。会跳过门窗洞口，并允许密集摆放（默认 30mm 缝）。
   * 重复调用会替换上一次自动生成的墙面摆设，保留用户手动移动过的物品。
   */
  function placeAlongWall(plan, wall, types, opts) {
    if (!wall || !types.length) return 0;
    opts = opts || {};
    plan.furniture = plan.furniture.filter((f) => !(f.auto && f.wallId === wall.id));
    const L = wallLength(wall);
    const gap = Math.max(0, num(opts.gap, 30));
    const blocked = (plan.openings || []).filter((o) => o.wallId === wall.id)
      .map((o) => [o.t - o.width / 2 - 20, o.t + o.width / 2 + 20])
      .sort((a, b) => a[0] - b[0]);
    let cursor = 100, placed = 0, guard = 0;
    while (cursor < L - 100 && guard++ < 200) {
      const type = types[placed % types.length];
      const def = MR.Catalog.get(type);
      if (!def) break;
      const w = def.w;
      const conflict = blocked.find(([a, b]) => cursor < b && cursor + w > a);
      if (conflict) { cursor = conflict[1] + gap; continue; }
      if (cursor + w > L - 100) {
        if (!opts.repeat) break;
        cursor = L; continue;
      }
      const wanted = opts.mount != null ? opts.mount : (def.mount || 0);
      const f = addFurniture(plan, type, 0, 0, {
        mount: Math.min(wanted, Math.max(0, wall.height - def.h)),
        auto: true, rotation: 0
      });
      if (f) { attachToWall(f, wall, cursor + w / 2); placed++; }
      cursor += w + gap;
      if (!opts.repeat && placed >= types.length) break;
    }
    return placed;
  }

  function createApplianceWall(plan, wallId, opts) {
    const wall = (plan.walls || []).find((w) => w.id === wallId);
    if (!wall) return 0;
    const L = wallLength(wall);
    const types = L < 3600 ? ['fridge', 'washer', 'microwave'] :
      ['fridge', 'dishwasher', 'oven', 'microwave', 'wallcab', 'rangehood', 'washer', 'sideboard', 'aircon'];
    return placeAlongWall(plan, wall, types, Object.assign({ repeat: true, gap: 30 }, opts || {}));
  }

  function createUpperCabinets(plan, wallId, opts) {
    const wall = (plan.walls || []).find((w) => w.id === wallId);
    if (!wall) return 0;
    const def = MR.Catalog.get('wallcab');
    const mount = Math.min(num(opts && opts.mount, 1500), Math.max(0, wall.height - def.h));
    return placeAlongWall(plan, wall, ['wallcab'],
      Object.assign({ repeat: true, gap: 20, mount: mount }, opts || {}, { mount: mount }));
  }

  function createSocketRow(plan, wallId, opts) {
    const wall = (plan.walls || []).find((w) => w.id === wallId);
    if (!wall) return 0;
    return placeAlongWall(plan, wall, ['socket', 'socket', 'switch'],
      Object.assign({ repeat: true, gap: 80 }, opts || {}));
  }

  function activeLevel(plan) {
    return (plan.levels || []).find((lv) => lv.id === plan.settings.activeLevelId) || (plan.levels || [])[0] || null;
  }
  function levelElevation(plan, levelId) {
    const lv = (plan.levels || []).find((x) => x.id === levelId) || (plan.levels || [])[0];
    return lv ? lv.elevation : 0;
  }
  function addLevel(plan) {
    const levels = plan.levels || (plan.levels = []);
    const top = levels.reduce((m, lv) => Math.max(m, lv.elevation + lv.height), -Infinity);
    const above = levels.filter((lv) => lv.elevation >= 0).length;
    const level = {
      id: uid('L'), name: above === 0 ? '1F' : '第 ' + (above + 1) + ' 层',
      elevation: (Number.isFinite(top) ? top : 0) + 200, height: 2600
    };
    levels.push(level);
    plan.settings.activeLevelId = level.id;
    return level;
  }
  function addBasement(plan) {
    const levels = plan.levels || (plan.levels = []);
    const bottom = levels.reduce((m, lv) => Math.min(m, lv.elevation), Infinity);
    const height = 2600;
    const count = levels.filter((lv) => lv.elevation < 0).length;
    const level = {
      id: uid('L'), name: 'B' + (count + 1),
      elevation: (Number.isFinite(bottom) ? bottom : 0) - height - 200,
      height
    };
    levels.unshift(level); // 保持选择列表由低到高
    plan.settings.activeLevelId = level.id;
    return level;
  }
  /** 把家具移到另一楼层；离开原墙时改为落地摆放 */
  function moveFurnitureToLevel(plan, f, levelId) {
    if (!f || !levelId) return false;
    const level = (plan.levels || []).find((lv) => lv.id === levelId);
    if (!level || f.levelId === level.id) return false;
    f.levelId = level.id;
    f.auto = false;
    if (f.wallId) {
      const wall = (plan.walls || []).find((w) => w.id === f.wallId);
      if (!wall || (wall.levelId || 'L1') !== level.id) {
        f.wallId = null;
        f.mount = 0;
      }
    }
    return true;
  }

  /** 按标高找到当前层正下方的楼层（用于下层参考底图） */
  function levelBelow(plan, levelId) {
    const lv = (plan.levels || []).find((x) => x.id === levelId);
    if (!lv) return null;
    return (plan.levels || [])
      .filter((x) => x.elevation < lv.elevation)
      .sort((a, b) => b.elevation - a.elevation)[0] || null;
  }
  function duplicateLevel(plan, levelId) {
    const src = (plan.levels || []).find((lv) => lv.id === levelId);
    if (!src) return null;
    // 副本放在所有楼层之上，避免与现有上层重叠
    const top = (plan.levels || []).reduce((m, lv) => Math.max(m, lv.elevation + lv.height), -Infinity);
    const level = Object.assign({}, src, {
      id: uid('L'), name: (src.name + ' 副本').slice(0, 20),
      elevation: (Number.isFinite(top) ? top : 0) + 200
    });
    plan.levels.push(level);
    const idMap = {};
    ['walls', 'openings', 'rooms', 'furniture'].forEach((key) => {
      (plan[key] || []).filter((o) => o.levelId === src.id).forEach((o) => {
        const copy = JSON.parse(JSON.stringify(o));
        copy.id = uid(key[0]);
        copy.levelId = level.id;
        idMap[o.id] = copy.id;
        plan[key].push(copy);
      });
    });
    (plan.openings || []).filter((o) => o.levelId === level.id && idMap[o.wallId]).forEach((o) => { o.wallId = idMap[o.wallId]; });
    (plan.furniture || []).filter((f) => f.levelId === level.id && idMap[f.wallId]).forEach((f) => { f.wallId = idMap[f.wallId]; });
    plan.settings.activeLevelId = level.id;
    return level;
  }
  function deleteLevel(plan, levelId) {
    if ((plan.levels || []).length <= 1) return false;
    plan.levels = plan.levels.filter((lv) => lv.id !== levelId);
    ['walls', 'openings', 'rooms', 'furniture'].forEach((key) => {
      plan[key] = (plan[key] || []).filter((o) => o.levelId !== levelId);
    });
    if (plan.settings.activeLevelId === levelId) plan.settings.activeLevelId = plan.levels[0].id;
    return true;
  }
  function objectsForLevel(plan, key, levelId) {
    return (plan[key] || []).filter((o) => (o.levelId || 'L1') === levelId);
  }
  /** 返回只含指定层对象的浅拷贝，对象引用保持不变，拖拽仍作用于原方案 */
  function planForLevel(plan, levelId) {
    const id = levelId || (plan.settings && plan.settings.activeLevelId) || ((plan.levels || [])[0] || {}).id;
    const inLevel = (o) => !!o && (o.levelId || 'L1') === id;
    return Object.assign({}, plan, {
      walls: (plan.walls || []).filter(inLevel),
      openings: (plan.openings || []).filter(inLevel),
      rooms: (plan.rooms || []).filter(inLevel),
      furniture: (plan.furniture || []).filter(inLevel)
    });
  }

  MR.State = {
    STORAGE_KEY, THEMES, uid, createEmptyPlan, demoPlan, normalize, serialize, parse,
    save, load, clearSaved, themeById, wallLength, wallDir, wallNormal, wallPoint,
    wallColor, wallAngle, setWallLength, setWallAngle, floorColor, baseColor, furnitureColor, effective, applyTheme,
    guessCategory, addFurniture, autoFurnish, nearestWall, attachToWall, reattachFurniture,
    wallSide, clampOpeningToWall, moveFurnitureToLevel,
    placeAlongWall, createApplianceWall, createUpperCabinets, createSocketRow,
    activeLevel, levelElevation, levelBelow, addLevel, addBasement, duplicateLevel, deleteLevel,
    objectsForLevel, planForLevel
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
