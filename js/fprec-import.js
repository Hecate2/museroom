/* 将 floor-plan 仓库(fprec v0.2)生成的结构化 JSON 直接导入为可编辑的多层设计 */
(function (global) {
  'use strict';
  const MR = global.MR = global.MR || {};
  const S = MR.State, G = MR.Geom;

  /**
   * 区分 fprec 识别结果与本软件导出的方案。
   * 两者都有 levels 字段，但只有 fprec 的层内直接包含 walls/rooms/openings。
   */
  function isFprecDocument(raw) {
    if (!raw || typeof raw !== 'object') return false;
    if (typeof raw.schema === 'string' && /^fprec\b/i.test(raw.schema)) return true;
    const hasFloorObjects = (lv) => !!lv && typeof lv === 'object' &&
      (Array.isArray(lv.walls) || Array.isArray(lv.rooms) ||
        Array.isArray(lv.openings) || lv.wall_height_mm != null);
    if (Array.isArray(raw.levels) && raw.levels.length) return raw.levels.some(hasFloorObjects);
    return hasFloorObjects(raw.level);
  }

  function importFprec(raw, name) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels || (raw.level && [raw.level]))) {
      throw new Error('不是有效的 fprec 户型识别结果');
    }
    const levels = Array.isArray(raw.levels) && raw.levels.length ? raw.levels :
      (raw.level && typeof raw.level === 'object' ? [raw.level] : []);
    if (!levels.length || !levels[0] || typeof levels[0] !== 'object') {
      throw new Error('识别结果中没有可用的楼层数据');
    }
    const plan = S.createEmptyPlan(name || (levels.length > 1 ? '识别 loft 户型（' + levels.length + ' 层）' : '识别户型'));
    plan.source = 'fprec';
    plan.settings.wallHeight = Math.max(1800, Math.min(5000, Number(levels[0].wall_height_mm) || 2800));
    let elevation = 0;
    plan.levels = levels.map((lv, i) => {
      const height = Math.max(1800, Math.min(5000, Number(lv.wall_height_mm) || plan.settings.wallHeight));
      const level = {
        id: 'L' + (i + 1),
        name: String(lv.name || (i === 0 ? '1F' : 'LOFT ' + i)).slice(0, 20),
        elevation: elevation,
        height: height
      };
      elevation += height + 200; // 200mm 楼板厚度
      return level;
    });
    plan.settings.activeLevelId = plan.levels[0].id;

    levels.forEach((level, li) => {
      const levelId = plan.levels[li].id;
      const wallHeight = plan.levels[li].height;
      const wallMap = {};
      const levelWalls = [];

      (level.walls || []).forEach((w, wi) => {
        if (!w.a || !w.b) return;
        const mapped = {
          id: String(w.id || S.uid('w')) + '@' + levelId,
          levelId,
          a: [Number(w.a[0]) || 0, Number(w.a[1]) || 0],
          b: [Number(w.b[0]) || 0, Number(w.b[1]) || 0],
          thickness: Math.max(40, Math.min(600, Number(w.thickness) || 200)),
          height: wallHeight,
          kind: w.kind === 'exterior' ? 'exterior' : 'interior',
          color: null,
          baseboard: { enabled: true, height: 90, color: null },
          panels: []
        };
        wallMap[String(w.id || wi)] = mapped;
        levelWalls.push(mapped);
        plan.walls.push(mapped);
      });

      (level.openings || []).forEach((o) => {
        const w = wallMap[String(o.host_wall)];
        if (!w || !o.a || !o.b) return;
        const mid = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
        const pr = G.projectOnSegment(mid, w.a, w.b);
        plan.openings.push({
          id: String(o.id || S.uid('o')) + '@' + levelId,
          levelId,
          wallId: w.id,
          t: Math.round(pr.t * S.wallLength(w)),
          width: Math.max(200, Math.min(4000, Number(o.width) || 900)),
          height: Math.max(300, Math.min(2800, Number(o.height) || 2100)),
          sill: o.type === 'window' ? Math.max(0, Number(o.sill) || 900) : 0,
          type: o.type === 'window' ? 'window' : 'door',
          color: null, frameColor: null, panes: 2
        });
      });

      let added = 0;
      (level.rooms || []).forEach((r, ri) => {
        const poly = (r.polygon || []).map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]);
        if (poly.length < 3) return;
        const label = String(r.label || r.id || '房间');
        plan.rooms.push({
          id: String(r.id || S.uid('r')) + '@' + levelId,
          levelId,
          name: label,
          category: S.guessCategory((r.category || '') + ' ' + label),
          polygon: poly, floorColor: null
        });
        added++;
      });
      if (!added) {
        G.detectRooms(levelWalls).forEach((poly, i) => {
          plan.rooms.push({
            id: S.uid('r'), levelId,
            name: '房间 ' + (i + 1), category: 'other', polygon: poly, floorColor: null
          });
        });
      }
    });

    S.autoFurnish(plan);
    return S.normalize(plan);
  }

  MR.FprecImport = { importFprec, isFprecDocument };
})(typeof globalThis !== 'undefined' ? globalThis : window);
