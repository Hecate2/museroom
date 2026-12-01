/* 应用编排：工具、属性面板、主题、持久化、识别与 3D 视图 */
(function (global) {
  'use strict';
  const MR = global.MR, S = MR.State, G = MR.Geom;
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.prototype.slice.call(document.querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mm = (v) => Math.round(Number(v) || 0);

  let plan = S.load() || S.demoPlan();
  const ui = { tool: 'select', wallTool: 'select', wallId: null, selection: null, showGrid: true, showLabels: true, showFurniture: true, showUnderlay: true, measurements: [], spaceDown: false, wallPreset: { gap: 30, mount: null } };
  let undoStack = [], redoStack = [], catalogCat = 'all', three = null, wallView = null, activeView = '2d';
  let isolate3dLevel = false;
  let showCeilings = false;
  let basementHintShown = false;
  let recFile = null;
  const inputSnapshots = new WeakMap();

  function currentLevelId() {
    if (!plan || !plan.levels || !plan.levels.length) return 'L1';
    if (!plan.settings) plan.settings = {};
    if (!plan.levels.some((lv) => lv.id === plan.settings.activeLevelId)) plan.settings.activeLevelId = plan.levels[0].id;
    return plan.settings.activeLevelId;
  }
  /** 2D / 墙面视角只编辑当前层；浅拷贝过滤数组，对象引用不变，拖拽仍作用于原方案 */
  function scopedPlan() {
    return S.planForLevel(plan, currentLevelId());
  }
  /** 3D 可切换为仅当前层，方便在 loft 中检查被上层遮挡的房间 */
  function planFor3D() {
    if (!isolate3dLevel) return plan;
    const lv = S.activeLevel(plan);
    if (!lv) return plan;
    return Object.assign(scopedPlan(), {
      levels: [lv],
      settings: Object.assign({}, plan.settings, { activeLevelId: lv.id })
    });
  }

  const canvas = $('#planCanvas');
  const view = MR.Draw2D.create(canvas, {
    getPlan: () => scopedPlan(),
    getUnderlay: () => {
      if (!ui.showUnderlay) return null;
      const lv = S.levelBelow(plan, currentLevelId());
      return lv ? { level: lv, plan: S.planForLevel(plan, lv.id) } : null;
    },
    getUI: () => ui,
    onSelect: (sel) => {
      ui.selection = sel;
      if (sel && sel.kind === 'wall') ui.wallId = sel.id;
      refreshUI();
      if (three && activeView === '3d') three.setSelection(sel);
    },
    onStatus: (t) => { $('#statusText').textContent = t; },
    onBegin: () => pushUndo(),
    onChange: () => { /* 拖拽过程中只更新 2D，结束时统一保存 */ },
    onCommit: () => commit(),
    onAddWall: (a, b) => {
      const lv = S.activeLevel(plan);
      pushUndo();
      plan.walls.push({ id: S.uid('w'), levelId: currentLevelId(), a, b, thickness: 120, height: lv ? lv.height : plan.settings.wallHeight, kind: 'interior', color: null, baseboard: { enabled: true, height: 90, color: null }, panels: [] });
      commit(); toast('已添加墙体');
    },
    onAddOpening: (w, p, type) => addOpening(w, p, type),
    onDetectRooms: (p) => detectRooms(p),
    onMeasure: (a, b) => { ui.measurements.push({ a, b }); if (ui.measurements.length > 12) ui.measurements.shift(); render(); },
    onRotateFurniture: (id) => rotateFurniture(id, 90)
  });

  function toast(msg, isError) {
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }
  const snapshot = () => JSON.stringify(plan);
  function pushUndo() {
    undoStack.push(snapshot());
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
    updateHistoryButtons();
  }
  function updateHistoryButtons() {
    $('#btnUndo').disabled = !undoStack.length;
    $('#btnRedo').disabled = !redoStack.length;
  }
  function commit() {
    if (ui.selection && ui.selection.kind === 'furniture') {
      const f = plan.furniture.find((x) => x.id === ui.selection.id);
      if (f && f.wallId) {
        const w = plan.walls.find((x) => x.id === f.wallId);
        const pr = w ? G.projectOnSegment([f.x, f.y], w.a, w.b) : null;
        if (!w || !pr || pr.dist > 1200) f.wallId = null;
        else {
          f.t = Math.round(pr.t * S.wallLength(w));
          f.side = S.wallSide(w, [f.x, f.y]); // 拖到墙另一侧时翻转贴墙方向
        }
      }
    }
    S.reattachFurniture(plan);
    S.save(plan);
    $('#saveState').textContent = '已自动保存 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    refreshUI(); render();
    sync3D();
  }
  function render() {
    if (activeView === 'wall' && wallView) wallView.render();
    else view.render();
  }
  function refreshUI() {
    $('#planName').value = plan.name;
    const counts = plan.walls.length + ' 面墙 · ' + plan.openings.length + ' 个门窗 · ' + plan.rooms.length + ' 个房间 · ' + plan.furniture.length + ' 件家具';
    $('#statsText').textContent = counts + '　|　主题：' + plan.theme.name;
    $('#toggleSnap').checked = plan.settings.snap !== false;
    $('#gridSize').value = Math.round((plan.settings.grid || 100) / 10);
    refreshLevels();
    if (activeView === 'wall') populateWallSelect();
    renderInspector();
  }
  function sync3D() {
    if (three && activeView === '3d') {
      three.setState(planFor3D());
      three.setSelection(ui.selection);
    }
  }

  /* ---------- 工具与画布操作 ---------- */
  function setTool(tool) {
    ui.tool = tool;
    $$('.tool-btn').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    $('#stageHint').textContent = ({
      select: '单击选中 · 拖动移动 · 双击家具旋转 · Delete 删除',
      wall: '按住拖动画墙，端点自动吸附；闭合后可用「房间」工具识别',
      door: '单击墙体添加门；选中后可调整宽度与位置',
      window: '单击墙体添加窗；选中后可调整宽度、窗台高度',
      room: '单击任意位置，从已画出的闭合墙体中识别房间',
      measure: '从起点拖到终点测量距离',
      pan: '拖动平移视图；滚轮缩放'
    })[tool] || '';
  }
  function addOpening(w, p, type) {
    const L = S.wallLength(w);
    if (L < 260) { toast('墙体太短，无法添加门窗', true); return; }
    const width = Math.min(type === 'window' ? 1500 : 900, Math.max(200, L - 120));
    const rawT = G.projectOnSegment(p, w.a, w.b).t * L;
    const half = width / 2;
    const t = Math.max(half, Math.min(L - half, rawT));
    const clash = plan.openings.some((o) => o.wallId === w.id && Math.abs(o.t - t) < (o.width + width) / 2 + 60);
    if (clash) { toast('这里已有洞口，请换一个位置', true); return; }
    pushUndo();
    const sill = type === 'window' ? Math.min(900, Math.max(0, w.height - 300)) : 0;
    const o = {
      id: S.uid('o'), levelId: currentLevelId(), wallId: w.id, t: Math.round(t), width,
      height: type === 'window' ? Math.max(300, Math.min(1300, w.height - sill)) : Math.max(300, Math.min(2100, w.height)),
      sill, type, color: null, frameColor: null, panes: 2
    };
    plan.openings.push(o);
    S.clampOpeningToWall(w, o);
    ui.selection = { kind: 'opening', id: o.id };
    commit(); toast('已添加' + (type === 'window' ? '窗户' : '门'));
  }
  function detectRooms(p) {
    const levelId = currentLevelId();
    const scoped = scopedPlan();
    const polys = G.detectRooms(scoped.walls, 100);
    if (!polys.length) { toast('没有找到闭合房间', true); return; }
    const used = new Set();
    const updates = [], fresh = [];
    polys.forEach((poly) => {
      let best = null, bestRatio = 0.5;
      scoped.rooms.forEach((r) => {
        if (used.has(r.id)) return;
        const ratio = G.bboxOverlapRatio(poly, r.polygon);
        if (ratio > bestRatio) { bestRatio = ratio; best = r; }
      });
      if (best) { used.add(best.id); updates.push({ room: best, poly }); }
      else fresh.push(poly);
    });
    if (!updates.length && !fresh.length) { toast('房间没有变化', true); return; }
    pushUndo();
    updates.forEach(({ room, poly }) => { room.polygon = poly; });
    fresh.forEach((poly, i) => {
      plan.rooms.push({
        id: S.uid('r'), levelId,
        name: '房间 ' + (scoped.rooms.length + i + 1),
        category: 'other', polygon: poly, floorColor: null
      });
    });
    commit();
    const parts = [];
    if (updates.length) parts.push('更新 ' + updates.length + ' 个');
    if (fresh.length) parts.push('新增 ' + fresh.length + ' 个');
    toast('已' + parts.join('，') + '房间');
  }
  function removeSelection() {
    const sel = ui.selection;
    if (!sel) return;
    pushUndo();
    let extra = '';
    if (sel.kind === 'wall') {
      const openings = plan.openings.filter((o) => o.wallId === sel.id).length;
      const mounted = plan.furniture.filter((f) => f.wallId === sel.id).length;
      if (openings || mounted) extra = '（含 ' + openings + ' 个门窗、' + mounted + ' 件挂墙家具）';
      plan.walls = plan.walls.filter((w) => w.id !== sel.id);
      plan.openings = plan.openings.filter((o) => o.wallId !== sel.id);
      plan.furniture = plan.furniture.filter((f) => f.wallId !== sel.id);
    } else if (sel.kind === 'opening') plan.openings = plan.openings.filter((o) => o.id !== sel.id);
    else if (sel.kind === 'furniture') plan.furniture = plan.furniture.filter((f) => f.id !== sel.id);
    else if (sel.kind === 'panel') plan.walls.forEach((w) => { w.panels = w.panels.filter((p) => p.id !== sel.id); });
    else if (sel.kind === 'room') plan.rooms = plan.rooms.filter((r) => r.id !== sel.id);
    ui.selection = null;
    commit();
    if (extra) toast('已删除墙体' + extra + '，可撤销');
  }
  function rotateFurniture(id, delta) {
    const f = plan.furniture.find((x) => x.id === id);
    if (!f || f.locked) return;
    pushUndo();
    f.auto = false;
    f.rotation = (f.rotation + delta) % 360;
    commit();
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    plan = JSON.parse(undoStack.pop());
    ui.selection = null; updateHistoryButtons(); renderTheme(); renderCatalog(); commit();
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    plan = JSON.parse(redoStack.pop());
    ui.selection = null; updateHistoryButtons(); renderTheme(); renderCatalog(); commit();
  }

  /* ---------- 属性面板 ---------- */
  function colorField(label, value, act, id) {
    return '<div class="field"><label>' + esc(label) + '</label><div class="color-row">' +
      '<input type="color" data-act="' + act + '" data-id="' + esc(id || '') + '" value="' + esc(value) + '">' +
      '<code>' + esc(value) + '</code></div></div>';
  }
  function numField(label, act, value, id, extra) {
    return '<div class="field"><label>' + esc(label) + '</label><input type="number" data-act="' + act + '" data-id="' + esc(id || '') + '" value="' + Math.round(value) + '" ' + (extra || '') + '></div>';
  }
  function selectedObject() {
    const sel = ui.selection;
    if (!sel) return null;
    const panels = [].concat(...plan.walls.map((w) => w.panels || []));
    const list = sel.kind === 'wall' ? plan.walls : sel.kind === 'opening' ? plan.openings : sel.kind === 'room' ? plan.rooms : sel.kind === 'furniture' ? plan.furniture : sel.kind === 'panel' ? panels : [];
    return list.find((x) => x.id === sel.id) || null;
  }

  function renderInspector() {
    const box = $('#inspector');
    const sel = ui.selection;
    const obj = selectedObject();
    const label = sel && obj ? ({ wall: '墙体', opening: '门窗', furniture: '家具', panel: '墙面板材', room: '房间' })[sel.kind] : '未选中';
    $('#selLabel').textContent = label;
    if (!sel || !obj) {
      box.innerHTML = '<div class="empty">在画布中单击墙、门窗、房间或家具<br>即可在这里调整颜色与尺寸<br><br>按 <b>W</b> 画墙、<b>F</b> 加窗、<b>R</b> 识别房间</div>';
      return;
    }
    if (sel.kind === 'wall') box.innerHTML = wallInspector(obj);
    else if (sel.kind === 'opening') box.innerHTML = openingInspector(obj);
    else if (sel.kind === 'furniture') box.innerHTML = furnitureInspector(obj);
    else if (sel.kind === 'panel') box.innerHTML = panelInspector(obj);
    else box.innerHTML = roomInspector(obj);
  }

  function wallInspector(w) {
    const L = S.wallLength(w);
    let h = '<div class="tag ' + (w.kind === 'exterior' ? 'blue' : '') + '">' + (w.kind === 'exterior' ? '外墙' : '内墙') + ' · 长 ' + (L / 1000).toFixed(2) + ' m</div>';
    h += '<div class="subhead">整面墙颜色</div>';
    h += colorField('墙面主色（覆盖主题）', S.wallColor(plan, w), 'wall-color', w.id);
    h += '<button class="mini-btn" data-act="wall-color-reset" data-id="' + w.id + '">恢复为主题色 ' + plan.theme.wall + '</button>';
    h += '<div class="subhead">墙体尺寸</div>';
    h += '<div class="field-row">' +
      numField('长度 mm', 'wall-length', L, w.id, 'min="100" max="100000" step="10"') +
      numField('角度 °', 'wall-angle', S.wallAngle(w), w.id, 'step="1"') + '</div>';
    h += '<div class="field-row">' +
      numField('厚度 mm', 'wall-thickness', w.thickness, w.id, 'min="40" max="600"') +
      numField('高度 mm', 'wall-height', w.height, w.id, 'min="1800" max="5000"') + '</div>';
    h += '<div class="field"><label>墙体类型</label><div class="segment">' +
      '<button data-act="wall-kind" data-id="' + w.id + '" data-v="interior" class="' + (w.kind === 'interior' ? 'active' : '') + '">内墙</button>' +
      '<button data-act="wall-kind" data-id="' + w.id + '" data-v="exterior" class="' + (w.kind === 'exterior' ? 'active' : '') + '">外墙</button></div></div>';
    h += '<div class="subhead">踢脚线</div>';
    h += '<label class="check-row"><input type="checkbox" data-act="base-enabled" data-id="' + w.id + '" ' + (w.baseboard.enabled ? 'checked' : '') + '> 显示踢脚线</label>';
    h += '<div class="field"><label>高度 ' + w.baseboard.height + ' mm</label><input type="range" data-act="base-height" data-id="' + w.id + '" min="0" max="300" step="5" value="' + w.baseboard.height + '"></div>';
    h += colorField('踢脚线颜色', S.baseColor(plan, w), 'base-color', w.id);
    h += '<div class="subhead">局部色板材 <button class="mini-btn" data-act="panel-add" data-id="' + w.id + '">＋ 添加</button></div>';
    if (!w.panels.length) h += '<p class="hint">还没有板材。添加后可设置沿墙范围、离地高度和任意颜色，实现撞色、护墙板等局部效果。</p>';
    w.panels.forEach((pn) => {
      const pct = (v) => Math.round(v / L * 100);
      h += '<div class="panel-card"><div class="card-head"><span class="tag">墙面 ' + pct(pn.t0) + '%–' + pct(pn.t1) + ' · 离地 ' + Math.round(pn.y0) + '–' + Math.round(pn.y1) + '</span>' +
        '<span class="card-actions"><button class="mini-btn danger" data-act="panel-del" data-id="' + pn.id + '">删除</button></span></div>' +
        '<div class="inline-color"><input type="color" data-act="panel-color" data-id="' + pn.id + '" value="' + esc(pn.color) + '">' +
        '<div class="field-row" style="flex:1">' +
        numField('起 cm', 'panel-t0', pn.t0 / 10, pn.id) + numField('止 cm', 'panel-t1', pn.t1 / 10, pn.id) +
        '</div></div><div class="field-row" style="margin-top:5px">' +
        numField('离地底 cm', 'panel-y0', pn.y0 / 10, pn.id) + numField('离地顶 cm', 'panel-y1', pn.y1 / 10, pn.id) +
        '</div></div>';
    });
    h += '<div class="subhead">快捷布置这面墙</div>';
    const presetMount = ui.wallPreset.mount == null
      ? Math.min(1500, Math.max(0, w.height - 700)) : ui.wallPreset.mount;
    h += '<div class="field-row">' + numField('间距 mm', 'preset-gap', ui.wallPreset.gap, w.id, 'min="0" max="500" step="10"') +
      numField('吊柜离地 mm', 'preset-mount', presetMount, w.id, 'min="0" max="3000" step="50"') + '</div>';
    h += '<div class="quick-grid">' +
      '<button class="mini-btn" data-act="wall-appliances" data-id="' + w.id + '">电器墙</button>' +
      '<button class="mini-btn" data-act="wall-cabinets" data-id="' + w.id + '">整墙吊柜</button>' +
      '<button class="mini-btn" data-act="wall-sockets" data-id="' + w.id + '">插座 / 开关排</button></div>';
    h += '<p class="hint">沿墙紧凑排布并自动贴墙对齐，跳过门窗；间距与吊柜高度可自定义，摆好后仍可逐件微调。</p>';
    const onWall = plan.openings.filter((o) => o.wallId === w.id);
    if (onWall.length) {
      h += '<div class="subhead">墙上的门窗</div>';
      onWall.forEach((o) => { h += '<button class="mini-btn" style="margin:0 4px 4px 0" data-act="select-opening" data-id="' + o.id + '">' + (o.type === 'window' ? '窗' : '门') + ' ' + Math.round(o.t / 10) + ' cm</button>'; });
    }
    h += '<button class="btn-danger" data-act="delete" data-id="' + w.id + '">删除这面墙</button>';
    return h;
  }

  function openingInspector(o) {
    const w = plan.walls.find((x) => x.id === o.wallId);
    let h = '<div class="tag ' + (o.type === 'window' ? 'blue' : 'green') + '">' + (o.type === 'window' ? '窗户' : '门') + ' · ' + (w ? '位于 ' + (S.wallLength(w) / 1000).toFixed(2) + ' m 墙上' : '') + '</div>';
    h += '<div class="field"><label>类型</label><div class="segment">' +
      '<button class="' + (o.type === 'door' ? 'active' : '') + '" data-act="op-type" data-id="' + o.id + '" data-v="door">门</button>' +
      '<button class="' + (o.type === 'window' ? 'active' : '') + '" data-act="op-type" data-id="' + o.id + '" data-v="window">窗</button></div></div>';
    h += '<div class="field-row">' + numField('宽度 mm', 'op-width', o.width, o.id, 'min="200" max="4000" step="50"') +
      numField('高度 mm', 'op-height', o.height, o.id, 'min="300" max="2800" step="50"') + '</div>';
    h += '<div class="field-row">' + numField('距墙起点 cm', 'op-t', o.t / 10, o.id) +
      numField('窗台/离地 mm', 'op-sill', o.sill, o.id, 'min="0" max="2000"') + '</div>';
    h += colorField(o.type === 'window' ? '玻璃颜色' : '门扇颜色', o.color || (o.type === 'window' ? plan.theme.glass : plan.theme.wood), 'op-color', o.id);
    h += colorField('边框颜色', o.frameColor || (o.type === 'window' ? '#6E8FA6' : '#8C745E'), 'op-frame', o.id);
    if (o.type === 'window') h += numField('玻璃分格数', 'op-panes', o.panes, o.id, 'min="1" max="4"');
    h += '<button class="btn-danger" data-act="delete" data-id="' + o.id + '">删除门窗</button>';
    return h;
  }

  function furnitureInspector(f) {
    const def = MR.Catalog.get(f.type);
    let h = '<div class="tag">' + esc((def && def.name) || f.type) + ' · ' + ((f.width * f.depth) / 1e6).toFixed(2) + ' m²</div>';
    h += colorField('物品颜色（覆盖主题）', S.furnitureColor(plan, f), 'f-color', f.id);
    h += '<button class="mini-btn" data-act="f-color-reset" data-id="' + f.id + '">恢复为' + esc((def && def.colorKey) || '主题') + '色</button>';
    h += '<div class="subhead">安装高度</div>';
    h += numField('离地 mm（0 为落地）', 'f-mount', f.mount, f.id, 'min="0" max="4000" step="10"');
    h += '<div class="segment">' + [0, 900, 1500, 2100].map((v) =>
      '<button data-act="f-mount-preset" data-id="' + f.id + '" data-v="' + v + '" class="' + (f.mount === v ? 'active' : '') + '">' +
      (v === 0 ? '落地' : (v / 1000).toFixed(1) + 'm') + '</button>').join('') + '</div>';
    if (f.wallId) h += '<p class="hint">已贴附墙体；删除该墙时此物品会一起删除。</p>';
    h += '<div class="subhead">尺寸与位置</div>';
    h += '<div class="field"><label>所在楼层</label><select data-act="f-level" data-id="' + f.id + '">' +
      plan.levels.map((lv) => '<option value="' + esc(lv.id) + '" ' + (f.levelId === lv.id ? 'selected' : '') + '>' +
        esc(lv.name) + '</option>').join('') + '</select></div>';
    h += '<div class="field"><label>旋转 ' + Math.round(f.rotation) + '°</label><input type="range" data-act="f-rotation" data-id="' + f.id + '" min="0" max="359" step="1" value="' + f.rotation + '"></div>';
    h += '<div class="field-row">' + numField('宽 mm', 'f-width', f.width, f.id, 'min="100"') + numField('深 mm', 'f-depth', f.depth, f.id, 'min="100"') + '</div>';
    h += '<div class="field-row">' + numField('高 mm', 'f-height', f.height, f.id, 'min="50"') + numField('X 坐标 cm', 'f-x', f.x / 10, f.id) + '</div>';
    h += numField('Y 坐标 cm', 'f-y', f.y / 10, f.id);
    h += '<label class="check-row"><input type="checkbox" data-act="f-lock" data-id="' + f.id + '" ' + (f.locked ? 'checked' : '') + '> 锁定位置</label>';
    h += '<button class="mini-btn" data-act="f-rotate" data-id="' + f.id + '">旋转 90°</button>';
    h += '<button class="btn-danger" data-act="delete" data-id="' + f.id + '">删除物品</button>';
    return h;
  }

  function panelInspector(pn) {
    const host = plan.walls.find((w) => (w.panels || []).some((p) => p.id === pn.id));
    let h = '<div class="tag blue">局部板材 · ' + (host ? '位于 ' + (S.wallLength(host) / 1000).toFixed(2) + ' m 墙' : '未挂墙') + '</div>';
    h += colorField('板材颜色', pn.color, 'panel-color', pn.id);
    h += '<p class="hint">在墙面视角里可直接拖动板材和四边调整范围；这里可输入精确数值。</p>';
    h += '<div class="subhead">沿墙位置</div><div class="field-row">' +
      numField('起点 cm', 'panel-t0', pn.t0 / 10, pn.id) +
      numField('终点 cm', 'panel-t1', pn.t1 / 10, pn.id) + '</div>';
    h += '<div class="subhead">离地高度</div><div class="field-row">' +
      numField('底部 cm', 'panel-y0', pn.y0 / 10, pn.id) +
      numField('顶部 cm', 'panel-y1', pn.y1 / 10, pn.id) + '</div>';
    h += '<button class="btn-danger" data-act="delete" data-id="' + pn.id + '">删除板材</button>';
    return h;
  }

  function roomInspector(r) {
    let h = '<div class="tag">' + (G.polygonArea(r.polygon) / 1e6).toFixed(2) + ' m² · ' + r.polygon.length + ' 个角点</div>';
    h += '<div class="field"><label>房间名称</label><input type="text" data-act="r-name" data-id="' + r.id + '" value="' + esc(r.name) + '" maxlength="20"></div>';
    h += '<div class="field"><label>房间类型</label><select data-act="r-category" data-id="' + r.id + '">' +
      MR.Catalog.categories.map((c) => '<option value="' + c.id + '" ' + (r.category === c.id ? 'selected' : '') + '>' + c.name + '</option>').join('') + '</select></div>';
    h += colorField('地面颜色', S.floorColor(plan, r), 'r-color', r.id);
    h += '<button class="mini-btn" data-act="r-furnish" data-id="' + r.id + '">按房间类型布置家具</button>';
    h += '<button class="btn-danger" data-act="delete" data-id="' + r.id + '">删除房间（保留家具）</button>';
    return h;
  }

  function findById(id) {
    const all = [].concat(plan.walls, plan.openings, plan.furniture, plan.rooms, ...plan.walls.map((w) => w.panels));
    return all.find((x) => x.id === id);
  }
  /** 墙长/角度/厚度/高度变化后，把门窗和板材收回墙内，并让挂墙家具重新贴合 */
  function syncWallContents(w) {
    const L = S.wallLength(w);
    plan.openings.filter((o) => o.wallId === w.id).forEach((o) => S.clampOpeningToWall(w, o));
    (w.panels || []).forEach((pn) => {
      pn.t0 = Math.max(0, Math.min(L, pn.t0));
      pn.t1 = Math.max(pn.t0, Math.min(L, pn.t1));
    });
    S.reattachFurniture(plan);
  }
  function liveEdit(el, fn) {
    if (!inputSnapshots.has(el)) inputSnapshots.set(el, snapshot());
    fn();
    S.save(plan); render(); sync3D();
  }
  function commitLive(el) {
    const s = inputSnapshots.get(el);
    if (s && s !== snapshot()) { undoStack.push(s); if (undoStack.length > 40) undoStack.shift(); redoStack.length = 0; updateHistoryButtons(); }
    inputSnapshots.delete(el);
    refreshUI();
  }

  $('#inspector').addEventListener('input', (e) => {
    const el = e.target, act = el.dataset.act, id = el.dataset.id;
    if (!act) return;
    const v = el.type === 'checkbox' ? el.checked : (el.type === 'number' || el.type === 'range' ? Number(el.value) : el.value);
    // 快捷布置参数只保存在 UI 中，重绘属性面板时不能丢失用户输入
    if (act === 'preset-gap') { ui.wallPreset.gap = Math.max(0, Math.min(500, v || 0)); return; }
    if (act === 'preset-mount') { ui.wallPreset.mount = Math.max(0, Math.min(3000, v || 0)); return; }
    const o = findById(id);
    if (!o) return;
    if (act === 'f-rotation' || act === 'f-width' || act === 'f-depth' || act === 'f-height' ||
      act === 'f-mount' || act === 'f-x' || act === 'f-y') o.auto = false;
    if (act === 'wall-color') o.color = v;
    else if (act === 'base-color') o.baseboard.color = v;
    else if (act === 'base-height') o.baseboard.height = v;
    else if (act === 'base-enabled') o.baseboard.enabled = v;
    else if (act === 'panel-color') o.color = v;
    else if (act === 'panel-t0') o.t0 = v * 10;
    else if (act === 'panel-t1') o.t1 = v * 10;
    else if (act === 'panel-y0') o.y0 = v * 10;
    else if (act === 'panel-y1') o.y1 = v * 10;
    else if (act === 'op-color') o.color = v;
    else if (act === 'op-frame') o.frameColor = v;
    else if (act === 'op-t') o.t = v * 10;
    else if (act === 'op-width') o.width = Math.max(200, v);
    else if (act === 'op-height') o.height = Math.max(300, v);
    else if (act === 'op-sill') o.sill = Math.max(0, v);
    else if (act === 'op-panes') o.panes = Math.max(1, Math.min(4, v));
    else if (act === 'f-color') o.color = v;
    else if (act === 'f-level') {
      if (S.moveFurnitureToLevel(plan, o, v)) {
        plan.settings.activeLevelId = v;
        ui.wallId = null;
        toast('已移到 ' + ((S.activeLevel(plan) || {}).name || '目标楼层'));
      }
    }
    else if (act === 'f-rotation') o.rotation = v;
    else if (act === 'f-width') o.width = Math.max(100, v);
    else if (act === 'f-depth') o.depth = Math.max(100, v);
    else if (act === 'f-height') o.height = Math.max(50, v);
    else if (act === 'f-mount') {
      const host = plan.walls.find((w) => w.id === o.wallId);
      o.mount = Math.max(0, Math.min(4000, host ? host.height - o.height : 4000, v));
    }
    else if (act === 'f-x') o.x = v * 10;
    else if (act === 'f-y') o.y = v * 10;
    else if (act === 'f-lock') o.locked = v;
    else if (act === 'r-name') {
      o.name = v;
      // 用户给房间命名后，若类型还是“其他”，按名称自动推断一次
      if (o.category === 'other') {
        const guessed = S.guessCategory(v);
        if (guessed !== 'other') o.category = guessed;
      }
    }
    else if (act === 'r-category') o.category = v;
    else if (act === 'r-color') o.floorColor = v;
    else if (act === 'wall-length') S.setWallLength(o, Math.max(100, Math.min(100000, v)));
    else if (act === 'wall-angle') S.setWallAngle(o, v);
    else if (act === 'wall-thickness') o.thickness = Math.max(40, v);
    else if (act === 'wall-height') o.height = Math.max(1800, v);
    if (act === 'op-t' || act === 'op-width') S.clampOpeningToWall(plan.walls.find((w) => w.id === o.wallId), o);
    liveEdit(el, () => {});
  });
  $('#inspector').addEventListener('change', (e) => {
    const act = e.target.dataset.act;
    // 墙尺寸输入过程中不做收口，避免输入中间值（如 1 → 1500）误缩门窗/板材
    if (act === 'wall-length' || act === 'wall-angle' || act === 'wall-thickness' || act === 'wall-height') {
      const o = findById(e.target.dataset.id);
      if (o) { syncWallContents(o); S.save(plan); render(); sync3D(); }
    }
    if (act) commitLive(e.target);
  });
  $('#inspector').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    if (act === 'delete') { removeSelection(); return; }
    const presetOpts = () => ({
      gap: Math.max(0, Math.min(500, ui.wallPreset.gap)),
      mount: ui.wallPreset.mount != null ? ui.wallPreset.mount : 1500
    });
    if (act === 'wall-appliances') {
      pushUndo();
      const n = S.createApplianceWall(plan, id, presetOpts());
      commit(); toast(n ? '已沿墙布置 ' + n + ' 件电器/柜体' : '墙面太短，没有可放置的空间');
      return;
    }
    if (act === 'wall-cabinets') {
      pushUndo();
      const n = S.createUpperCabinets(plan, id, presetOpts());
      commit(); toast(n ? '已安装 ' + n + ' 组吊柜' : '墙面太短，没有可放置的空间');
      return;
    }
    if (act === 'wall-sockets') {
      pushUndo();
      const n = S.createSocketRow(plan, id, presetOpts());
      commit(); toast(n ? '已安装 ' + n + ' 个插座 / 开关' : '墙面太短，没有可放置的空间');
      return;
    }
    const o = findById(id);
    if (!o) return;
    if (act === 'wall-color-reset') { pushUndo(); o.color = null; commit(); }
    else if (act === 'f-color-reset') { pushUndo(); o.color = null; commit(); }
    else if (act === 'wall-kind') { pushUndo(); o.kind = b.dataset.v; commit(); }
    else if (act === 'panel-add') {
      pushUndo();
      const L = S.wallLength(o);
      o.panels.push({ id: S.uid('p'), t0: L * 0.1, t1: L * 0.55, y0: 0, y1: Math.min(1200, o.height * 0.45), color: plan.theme.accent });
      commit();
    } else if (act === 'panel-del') {
      pushUndo();
      plan.walls.forEach((w) => { w.panels = w.panels.filter((p) => p.id !== id); });
      commit();
    } else if (act === 'select-opening') {
      ui.selection = { kind: 'opening', id }; refreshUI();
    } else if (act === 'op-type') {
      pushUndo(); o.type = b.dataset.v;
      if (o.type === 'window') { o.sill = 900; o.height = 1300; o.width = Math.max(o.width, 1200); }
      else { o.sill = 0; o.height = 2100; }
      commit();
    } else if (act === 'f-rotate') rotateFurniture(id, 90);
    else if (act === 'f-mount-preset') {
      pushUndo();
      o.auto = false;
      const host = plan.walls.find((w) => w.id === o.wallId);
      o.mount = Math.max(0, Math.min(Number(b.dataset.v) || 0, host ? host.height - o.height : 4000));
      commit();
    }
    else if (act === 'r-furnish') { pushUndo(); S.autoFurnish(plan, id); commit(); toast('已按房间类型布置家具'); }
  });

  /* ---------- 主题 ---------- */
  function renderTheme() {
    $('#themePresets').innerHTML = S.THEMES.map((t) =>
      '<button class="theme-chip ' + (plan.theme.id === t.id ? 'active' : '') + '" data-theme="' + t.id + '">' +
      '<span class="dots"><i style="background:' + t.wall + '"></i><i style="background:' + t.floor + '"></i><i style="background:' + t.accent + '"></i></span>' + esc(t.name) + '</button>').join('');
    const keys = [['wall', '墙面'], ['floor', '地面'], ['wood', '木质'], ['fabric', '布艺'], ['metal', '金属'], ['accent', '强调色']];
    $('#themeColors').innerHTML = keys.map(([k, label]) =>
      '<div class="color-field"><label>' + label + '</label><input type="color" data-theme-color="' + k + '" value="' + esc(plan.theme[k]) + '"></div>').join('');
  }
  $('#themePresets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme]');
    if (!b) return;
    pushUndo(); S.applyTheme(plan, b.dataset.theme); ui.selection = null; commit(); renderTheme(); toast('已应用主题：' + plan.theme.name);
  });
  $('#themeColors').addEventListener('input', (e) => {
    const k = e.target.dataset.themeColor;
    if (!k) return;
    if (!inputSnapshots.has(e.target)) inputSnapshots.set(e.target, snapshot());
    plan.theme[k] = e.target.value;
    plan.theme.id = 'custom'; plan.theme.name = '自定义';
    render(); sync3D();
    $$('.theme-chip').forEach((c) => c.classList.remove('active'));
    $('#saveState').textContent = '未保存';
  });
  $('#themeColors').addEventListener('change', (e) => { if (e.target.dataset.themeColor) { commitLive(e.target); renderTheme(); } });

  /* ---------- 家具目录 ---------- */
  function renderCatalog() {
    const q = $('#catalogSearch').value.trim().toLowerCase();
    $('#catTabs').innerHTML = [{ id: 'all', name: '全部' }].concat(MR.Catalog.categories)
      .map((c) => '<button data-cat="' + c.id + '" class="' + (catalogCat === c.id ? 'active' : '') + '">' + c.name + '</button>').join('');
    const items = MR.Catalog.items.filter((it) => (catalogCat === 'all' || it.cat === catalogCat) &&
      (!q || (it.name + it.type).toLowerCase().indexOf(q) >= 0));
    $('#catalogList').innerHTML = items.length ? items.map((it) => {
      const c = plan.theme[it.colorKey] || plan.theme.wood;
      return '<div class="cat-item" draggable="true" data-type="' + it.type + '" title="拖到画布中：' + esc(it.name) + '">' +
        '<div class="swatch" style="background:' + c + '">' + esc(it.label) + '</div>' +
        '<div class="name">' + esc(it.name) + '</div><div class="size">' + (it.w / 1000).toFixed(1) + '×' + (it.d / 1000).toFixed(1) + ' m' +
        (it.mount ? ' · <b class="mount-tag">挂墙</b>' : '') + '</div></div>';
    }).join('') : '<div class="empty-note">没有匹配的家具</div>';
  }
  $('#catTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (b) { catalogCat = b.dataset.cat; renderCatalog(); }
  });
  $('#catalogSearch').addEventListener('input', renderCatalog);
  $('#catalogList').addEventListener('dragstart', (e) => {
    const item = e.target.closest('[data-type]');
    if (!item) return;
    e.dataTransfer.setData('text/plain', item.dataset.type);
    e.dataTransfer.effectAllowed = 'copy';
  });
  canvas.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  canvas.addEventListener('drop', (e) => {
    e.preventDefault();
    const type = e.dataTransfer.getData('text/plain');
    const def = MR.Catalog.get(type);
    if (!def) return;
    const r = canvas.getBoundingClientRect();
    const p = view.screenToWorld([e.clientX - r.left, e.clientY - r.top]);
    pushUndo();
    const f = S.addFurniture(plan, type, Math.round(p[0]), Math.round(p[1]));
    const near = S.nearestWall(scopedPlan(), p, 800);
    if (f && near && MR.Catalog.isMountable(type)) S.attachToWall(f, near.wall, near.t, S.wallSide(near.wall, p));
    ui.selection = f ? { kind: 'furniture', id: f.id } : null;
    commit(); toast(f && f.wallId ? '已贴墙安装：' + def.name : '已添加：' + def.name);
  });

  /* ---------- 顶栏与全局事件 ---------- */
  $$('.tool-btn').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  function planHasContent(p) {
    return ['walls', 'openings', 'rooms', 'furniture'].some((k) => (p[k] || []).length > 0);
  }
  $('#btnNew').addEventListener('click', () => {
    if (planHasContent(plan) && !confirm('当前方案包含内容，确定新建空白方案吗？')) return;
    pushUndo(); plan = S.createEmptyPlan('我的新家'); ui.selection = null; ui.measurements = []; commit(); renderTheme(); view.fit(); toast('已新建空白方案');
  });
  $('#btnDemo').addEventListener('click', () => {
    if (planHasContent(plan) && !confirm('加载示例会替换当前方案，确定继续吗？')) return;
    pushUndo(); plan = S.demoPlan(); ui.selection = null; ui.measurements = []; commit(); renderTheme(); view.fit(); toast('已加载示例方案');
  });
  $('#btnOpen').addEventListener('click', () => $('#fileOpen').click());
  $('#fileOpen').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        let raw = JSON.parse(String(reader.result));
        pushUndo();
        // 本软件导出的方案同样带 levels 字段，不能仅凭 levels 判定为识别结果
        plan = MR.FprecImport.isFprecDocument(raw)
          ? MR.FprecImport.importFprec(raw, file.name.replace(/\.[^.]+$/, ''))
          : S.normalize(raw);
        ui.selection = null; ui.measurements = []; commit(); renderTheme(); view.fit(); toast('方案已打开');
      } catch (err) { toast('无法打开方案：' + err.message, true); }
    };
    reader.readAsText(file);
    e.target.value = '';
  });
  $('#btnSave').addEventListener('click', () => {
    const blob = new Blob([S.serialize(plan)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (plan.name || '我的家').replace(/[\\/:*?"<>|]/g, '_') + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('方案已导出为 JSON');
  });
  $('#planName').addEventListener('input', (e) => {
    plan.name = e.target.value || '我的家';
    S.save(plan);
    $('#saveState').textContent = '已自动保存';
  });
  $('#planName').addEventListener('change', () => commit());
  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);
  $('#btnFit').addEventListener('click', () => { if (activeView === '3d' && three) three.setView('orbit'); else view.fit(); });
  $('#zoomIn').addEventListener('click', () => view.zoom(1.2));
  $('#zoomOut').addEventListener('click', () => view.zoom(1 / 1.2));
  $('#viewUnderlay').addEventListener('click', () => {
    ui.showUnderlay = !ui.showUnderlay;
    $('#viewUnderlay').classList.toggle('active', ui.showUnderlay);
    render();
  });
  $('#toggleGrid').addEventListener('change', (e) => { ui.showGrid = e.target.checked; render(); });
  $('#toggleLabels').addEventListener('change', (e) => { ui.showLabels = e.target.checked; render(); });
  $('#toggleFurniture').addEventListener('change', (e) => { ui.showFurniture = e.target.checked; render(); });
  $('#toggleSnap').addEventListener('change', (e) => {
    plan.settings.snap = e.target.checked;
    S.save(plan); render();
    toast(e.target.checked ? '已开启吸附' : '已关闭吸附');
  });
  $('#gridSize').addEventListener('change', (e) => {
    const cm = Math.max(5, Math.min(100, Math.round(Number(e.target.value) || 10)));
    plan.settings.grid = cm * 10;
    e.target.value = cm;
    S.save(plan); render();
    toast('网格已设为 ' + cm + ' cm');
  });
  $('#btnAutoFurnish').addEventListener('click', () => {
    pushUndo(); S.autoFurnish(plan); commit(); toast('已生成全屋初始摆设');
  });
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => $('#' + b.dataset.close).classList.add('hidden')));
  $('#btnHelp').addEventListener('click', () => $('#helpModal').classList.remove('hidden'));
  $('#btnFocus').addEventListener('click', () => {
    const on = document.body.classList.toggle('focus-mode');
    $('#btnFocus').classList.toggle('active', on);
    // 等浏览器完成布局后用新尺寸重绘三类画布
    setTimeout(() => {
      view.resize();
      if (wallView) wallView.resize();
      if (three) three.resize();
    }, 60);
    toast(on ? '专注模式：已隐藏两侧面板' : '已退出专注模式');
  });

  /* ---------- 楼层 / 夹层 ---------- */
  function refreshLevels() {
    const sel = $('#levelSelect');
    if (!sel) return;
    const levels = plan.levels || [];
    sel.innerHTML = levels.map((lv) => {
      const cm = Math.round(lv.elevation / 10);
      return '<option value="' + esc(lv.id) + '">' + esc(lv.name) + ' · ' +
        (cm > 0 ? '+' : '') + cm + ' cm</option>';
    }).join('');
    sel.value = currentLevelId();
    const lv = S.activeLevel(plan) || levels[0];
    $('#levelElevation').value = lv ? Math.round(lv.elevation / 10) : 0;
    $('#levelHeight').value = lv ? Math.round(lv.height / 10) : 280;
    $('#btnDelLevel').disabled = levels.length <= 1;
    const hasLower = !!S.levelBelow(plan, currentLevelId());
    $('#viewUnderlay').disabled = !hasLower;
    $('#viewUnderlay').classList.toggle('active', ui.showUnderlay && hasLower);
  }
  function changeLevel(act) {
    if (act === 'delete' && (plan.levels || []).length <= 1) { toast('至少保留一个楼层', true); return; }
    if (act === 'delete') {
      const lv = S.activeLevel(plan) || {};
      const count = ['walls', 'openings', 'rooms', 'furniture']
        .reduce((n, k) => n + S.objectsForLevel(plan, k, lv.id).length, 0);
      if (!confirm('删除楼层「' + (lv.name || '') + '」及其上的 ' + count + ' 个对象？')) return;
    }
    pushUndo();
    let level = null;
    if (act === 'add') level = S.addLevel(plan);
    else if (act === 'basement') level = S.addBasement(plan);
    else if (act === 'duplicate') level = S.duplicateLevel(plan, currentLevelId());
    else if (act === 'delete') {
      const name = (S.activeLevel(plan) || {}).name || '楼层';
      S.deleteLevel(plan, currentLevelId());
      ui.selection = null; ui.wallId = null;
      commit(); toast('已删除楼层：' + name); return;
    }
    ui.selection = null; ui.wallId = null;
    commit();
    if (activeView === '2d') view.fit();
    toast(level ? '已切换到 ' + level.name : '楼层已更新');
  }
  function editLevel(field, value) {
    const lv = S.activeLevel(plan);
    if (!lv) return;
    const valMm = Math.round((Number(value) || 0) * 10);
    const next = field === 'elevation'
      ? Math.max(-50000, Math.min(200000, valMm))
      : Math.max(180, Math.min(500, valMm));
    if (next === lv[field]) return;
    pushUndo();
    const oldHeight = lv.height;
    lv[field] = next;
    let synced = 0;
    if (field === 'height') {
      const walls = S.objectsForLevel(plan, 'walls', lv.id);
      if (walls.length) {
        const following = walls.filter((w) => w.height === oldHeight);
        // 墙高本来都跟随层高时自动同步；有自定义墙高时先询问
        if (following.length === walls.length ||
          confirm('是否把本层 ' + walls.length + ' 面墙的高度也改为 ' + (next / 10) + ' cm？')) {
          walls.forEach((w) => { w.height = next; });
          synced = walls.length;
          S.reattachFurniture(plan);
        }
      }
    }
    commit();
    if (synced) toast('层高已更新，并同步了 ' + synced + ' 面墙');
  }
  $('#levelSelect').addEventListener('change', (e) => {
    // 切换楼层是视图操作：不写撤销历史，也不重置缩放/平移，便于对照下层参考
    plan.settings.activeLevelId = e.target.value;
    ui.selection = null; ui.wallId = null;
    commit();
    toast('已切换到 ' + ((S.activeLevel(plan) || {}).name || '楼层'));
  });
  $('#btnAddLevel').addEventListener('click', () => changeLevel('add'));
  $('#btnAddBasement').addEventListener('click', () => changeLevel('basement'));
  $('#btnDupLevel').addEventListener('click', () => changeLevel('duplicate'));
  $('#btnDelLevel').addEventListener('click', () => changeLevel('delete'));
  $('#levelElevation').addEventListener('change', (e) => editLevel('elevation', e.target.value));
  $('#levelHeight').addEventListener('change', (e) => editLevel('height', e.target.value));

  function levelWalls() { return S.objectsForLevel(plan, 'walls', currentLevelId()); }
  function currentWall() {
    const walls = levelWalls();
    return walls.find((w) => w.id === ui.wallId) || walls[0] || null;
  }
  function populateWallSelect() {
    const sel = $('#wallSelect');
    const walls = levelWalls();
    sel.innerHTML = walls.map((w, i) =>
      '<option value="' + esc(w.id) + '">墙面 ' + (i + 1) + ' · ' + (S.wallLength(w) / 1000).toFixed(1) + ' m</option>').join('');
    if (!walls.some((w) => w.id === ui.wallId)) ui.wallId = walls[0] && walls[0].id;
    if (ui.wallId) sel.value = ui.wallId;
  }
  function ensureWallView() {
    if (wallView) return;
    if (!MR.WallView || !MR.WallView.create) { toast('墙面视角模块未加载', true); return; }
    wallView = MR.WallView.create($('#wallCanvas'), {
      getPlan: () => scopedPlan(),
      getWall: () => currentWall(),
      getUI: () => ({ selection: ui.selection, tool: ui.wallTool, showLabels: ui.showLabels }),
      onSelect: (sel) => { ui.selection = sel; refreshUI(); render(); },
      onBegin: () => pushUndo(),
      onChange: () => {},
      onCommit: () => commit(),
      onAddFurniture: (type, t, mount) => {
        const w = currentWall(), def = MR.Catalog.get(type);
        if (!w || !def) return;
        pushUndo();
        const f = S.addFurniture(plan, type, 0, 0, {
          levelId: w.levelId,
          mount: Math.min(mount, Math.max(0, w.height - def.h))
        });
        if (f) {
          const L = S.wallLength(w);
          const half = Math.min(f.width / 2, L / 2);
          const along = Math.max(half, Math.min(L - half, t));
          f.t = Math.round(along);
          S.attachToWall(f, w, along);
        }
        ui.selection = f ? { kind: 'furniture', id: f.id } : null;
        commit(); toast('已挂墙：' + def.name);
      },
      onStatus: (text) => { $('#statusText').textContent = text; }
    });
  }
  function setActiveView(which) {
    activeView = which;
    $('#view2d').classList.toggle('active', which === '2d');
    $('#viewWall').classList.toggle('active', which === 'wall');
    $('#view3d').classList.toggle('active', which === '3d');
    $('#canvasWrap').classList.toggle('hidden', which !== '2d');
    $('#wallWrap').classList.toggle('hidden', which !== 'wall');
    $('#threeWrap').classList.toggle('hidden', which !== '3d');
    $$('.view3d-only').forEach((b) => b.classList.toggle('hidden', which !== '3d'));
    $$('.view2d-only').forEach((b) => b.classList.toggle('hidden', which !== '2d'));
    if (which === 'wall') {
      ensureWallView();
      if (!wallView) { setActiveView('2d'); return; }
      populateWallSelect();
      wallView.setTool(ui.wallTool);
      setTimeout(() => wallView.resize(), 30);
    }
    if (which === '3d') {
      if (!MR.Render3D || !MR.Render3D.create) { toast('3D 模块未加载', true); setActiveView('2d'); return; }
      if (!three) {
        three = MR.Render3D.create($('#threeWrap'), {
          onSelect: (sel) => { ui.selection = sel; refreshUI(); render(); },
          onMoveFurniture: (id, x, y, rot) => {
            const f = plan.furniture.find((v) => v.id === id);
            if (!f) return;
            pushUndo();
            if (f.wallId && Math.hypot(x - f.x, y - f.y) > 50) f.wallId = null;
            f.auto = false;
            if (plan.settings.snap !== false) {
              const grid = plan.settings.grid || 100;
              x = Math.round(x / grid) * grid;
              y = Math.round(y / grid) * grid;
            }
            f.x = Math.round(x); f.y = Math.round(y); if (Number.isFinite(rot)) f.rotation = rot;
            commit();
          }
        });
      }
      three.setState(planFor3D());
      three.setSelection(ui.selection);
      setTimeout(() => { three.resize(); }, 30);
      const lv = S.activeLevel(plan);
      if (lv && lv.elevation < 0 && !isolate3dLevel && !basementHintShown) {
        basementHintShown = true;
        toast('地下室在地面以下，可点右上角「层」只查看当前层');
      }
    }
    if (three) three.setSelection(ui.selection);
    render();
  }
  $('#view2d').addEventListener('click', () => setActiveView('2d'));
  $('#viewWall').addEventListener('click', () => setActiveView('wall'));
  $('#view3d').addEventListener('click', () => setActiveView('3d'));
  $('#wallSelect').addEventListener('change', (e) => {
    ui.wallId = e.target.value; ui.selection = null; refreshUI(); render();
  });
  function setWallTool(tool) {
    ui.wallTool = tool;
    $('#wallToolSelect').classList.toggle('active', tool === 'select');
    $('#wallToolPanel').classList.toggle('active', tool === 'panel');
    if (wallView) wallView.setTool(tool);
  }
  $('#wallToolSelect').addEventListener('click', () => setWallTool('select'));
  $('#wallToolPanel').addEventListener('click', () => setWallTool('panel'));
  $('#wallFit').addEventListener('click', () => { if (wallView) wallView.resize(); });
  ['Orbit', 'Top', 'Front'].forEach((name) => {
    $('#view' + name).addEventListener('click', () => { if (three) three.setView(name.toLowerCase()); });
  });
  $('#viewLevel').addEventListener('click', () => {
    isolate3dLevel = !isolate3dLevel;
    $('#viewLevel').classList.toggle('active', isolate3dLevel);
    if (three) {
      three.setState(planFor3D());
      three.setSelection(ui.selection);
    }
    toast(isolate3dLevel ? '3D 仅显示当前楼层' : '3D 显示全部楼层');
  });
  $('#viewCeiling').addEventListener('click', () => {
    showCeilings = !showCeilings;
    $('#viewCeiling').classList.toggle('active', showCeilings);
    if (three) three.setCeilings(showCeilings);
    toast(showCeilings ? '已显示吊顶' : '已隐藏吊顶');
  });
  global.addEventListener('resize', () => { view.resize(); if (wallView) wallView.resize(); if (three) three.resize(); });

  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName);
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.code === 'Space') { ui.spaceDown = true; e.preventDefault(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelection(); return; }
    if (e.key === 'Escape') {
      ui.selection = null; setTool('select'); refreshUI(); render();
      if (three) three.setSelection(null);
      return;
    }
    const sel = selectedObject();
    if (e.key.toLowerCase() === 'r' && sel && sel.kind === 'furniture') { rotateFurniture(sel.id, e.shiftKey ? 15 : 90); return; }
    const map = { v: 'select', w: 'wall', d: 'door', f: 'window', r: 'room', m: 'measure', h: 'pan' };
    const t = map[e.key.toLowerCase()];
    if (t && !e.ctrlKey && !e.metaKey) setTool(t);
  });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space') ui.spaceDown = false; });

  /* ---------- 户型图识别 ---------- */
  $('#btnRecognize').addEventListener('click', () => { $('#recModal').classList.remove('hidden'); $('#recStatus').textContent = ''; });
  const dz = $('#recDrop');
  dz.addEventListener('click', () => $('#recFile').click());
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault(); dz.classList.remove('over');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) chooseRecFile(e.dataTransfer.files[0]);
  });
  $('#recFile').addEventListener('change', (e) => { if (e.target.files && e.target.files[0]) chooseRecFile(e.target.files[0]); });
  function chooseRecFile(file) {
    if (!/^image\//.test(file.type)) { toast('请选择图片文件', true); return; }
    recFile = file;
    $('#recStatus').textContent = '已选择：' + file.name + '（' + Math.round(file.size / 1024) + ' KB）';
    dz.querySelector('strong').textContent = file.name;
  }
  $('#recBtn').addEventListener('click', async () => {
    if (!recFile) { $('#recStatus').textContent = '请先选择一张户型图'; return; }
    const status = $('#recStatus');
    status.textContent = '正在连接本地识别服务…';
    async function serviceAvailable(url) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 2500);
      try {
        const res = await fetch(url + '/api/health', { signal: ctl.signal });
        return res.ok;
      } catch (err) { return false; }
      finally { clearTimeout(timer); }
    }
    // 同一服务同时提供网页与识别 API；静态托管时才回退到本机 8765 端口
    let base = '';
    if (!(await serviceAvailable(base))) {
      base = 'http://127.0.0.1:8765';
      if (!(await serviceAvailable(base))) {
        status.innerHTML = '未检测到识别服务。请在项目目录运行 <code>python3 server/app.py</code>，再用浏览器打开 <code>http://localhost:8765</code>。';
        return;
      }
    }
    status.textContent = '识别中，大型户型图可能需要 20–60 秒…';
    $('#recBtn').disabled = true;
    try {
      const fd = new FormData();
      fd.append('image', recFile);
      const res = await fetch(base + '/api/recognize', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || !data.plan) throw new Error(data.error || '识别失败');
      pushUndo();
      plan = S.normalize(data.plan);
      ui.selection = null; ui.measurements = [];
      commit(); renderTheme(); view.fit();
      $('#recModal').classList.add('hidden');
      toast('识别完成：' + plan.walls.length + ' 面墙、' + plan.rooms.length + ' 个房间，已自动生成家具');
    } catch (err) {
      status.textContent = '识别失败：' + err.message;
    } finally { $('#recBtn').disabled = false; }
  });

  /* ---------- 启动 ---------- */
  setTool('select');
  renderTheme();
  renderCatalog();
  refreshUI();
  view.resize();
  requestAnimationFrame(() => view.fit());
  if (!S.load()) S.save(plan);
})(typeof globalThis !== 'undefined' ? globalThis : window);
