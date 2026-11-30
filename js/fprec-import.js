/* 将 floor-plan 仓库(fprec v0.2)生成的结构化 JSON 直接导入为可编辑设计 */
(function (global) {
  'use strict';
  const MR = global.MR = global.MR || {};
  const S = MR.State, G = MR.Geom;

  function importFprec(raw, name) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels || (raw.level && [raw.level]))) {
      throw new Error('不是有效的 fprec 户型识别结果');
    }
    const levels = Array.isArray(raw.levels) && raw.levels.length ? raw.levels :
      (raw.level && typeof raw.level === 'object' ? [raw.level] : []);
    if (!levels.length || !levels[0] || typeof levels[0] !== 'object') {
      throw new Error('识别结果中没有可用的楼层数据');
    }
    const plan = S.createEmptyPlan(name || (levels.length > 1 ? '识别户型（第 1 层 / 共 ' + levels.length + ' 层）' : '识别户型'));
    plan.source = 'fprec';
    const level = levels[0];
    const wallMap = {};
    plan.settings.wallHeight = Math.max(1800, Math.min(5000, Number(level.wall_height_mm) || 2800));
    (level.walls || []).forEach((w) => {
      if (!w.a || !w.b) return;
      const mapped = {
        id: String(w.id || S.uid('w')),
        a: [Number(w.a[0]) || 0, Number(w.a[1]) || 0],
        b: [Number(w.b[0]) || 0, Number(w.b[1]) || 0],
        thickness: Math.max(40, Math.min(600, Number(w.thickness) || 200)),
        height: plan.settings.wallHeight,
        kind: w.kind === 'exterior' ? 'exterior' : 'interior',
        color: null,
        baseboard: { enabled: true, height: 90, color: null },
        panels: []
      };
      wallMap[mapped.id] = mapped;
      plan.walls.push(mapped);
    });
    (level.openings || []).forEach((o) => {
      const w = wallMap[o.host_wall];
      if (!w || !o.a || !o.b) return;
      const mid = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
      const pr = G.projectOnSegment(mid, w.a, w.b);
      plan.openings.push({
        id: String(o.id || S.uid('o')), wallId: w.id,
        t: Math.round(pr.t * S.wallLength(w)),
        width: Math.max(200, Math.min(4000, Number(o.width) || 900)),
        height: Math.max(300, Math.min(2800, Number(o.height) || 2100)),
        sill: o.type === 'window' ? Math.max(0, Number(o.sill) || 900) : 0,
        type: o.type === 'window' ? 'window' : 'door',
        color: null, frameColor: null, panes: 2
      });
    });
    (level.rooms || []).forEach((r) => {
      const poly = (r.polygon || []).map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]);
      if (poly.length < 3) return;
      const label = String(r.label || r.id || '房间');
      plan.rooms.push({
        id: String(r.id || S.uid('r')), name: label,
        category: S.guessCategory((r.category || '') + ' ' + label),
        polygon: poly, floorColor: null
      });
    });
    if (!plan.rooms.length) {
      plan.rooms = G.detectRooms(plan.walls).map((poly, i) => ({
        id: S.uid('r'), name: '房间 ' + (i + 1), category: 'other', polygon: poly, floorColor: null
      }));
    }
    S.autoFurnish(plan);
    return S.normalize(plan);
  }

  MR.FprecImport = { importFprec };
})(typeof globalThis !== 'undefined' ? globalThis : window);
