/* 纯逻辑回归测试：node tests/test-core.js */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
['catalog.js', 'geometry.js', 'state.js', 'fprec-import.js', 'draw2d.js'].forEach((f) => require(path.join(root, 'js', f)));
const MR = globalThis.MR;
const S = MR.State, G = MR.Geom;

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name); }

console.log('状态模型与几何测试');

test('内置示例可创建、序列化并还原', () => {
  const p = S.demoPlan();
  assert.ok(p.walls.length >= 8 && p.rooms.length >= 4);
  assert.ok(p.furniture.length > 10);
  const p2 = S.parse(S.serialize(p));
  assert.equal(p2.walls.length, p.walls.length);
  assert.equal(p2.furniture.length, p.furniture.length);
  assert.deepEqual(p2.rooms[0].polygon, p.rooms[0].polygon);
});

test('normalize 过滤异常数据而不抛错', () => {
  const p = S.normalize({
    walls: [{ a: [0, 0], b: [1000, 0], thickness: -5, panels: [{ color: 'red' }] }],
    openings: [{ wallId: 'missing', width: -1 }],
    rooms: [{ polygon: [] }],
    furniture: [{ type: 'unknown', x: NaN }],
    theme: { wall: 'not-a-color' }
  });
  assert.equal(p.walls.length, 1);
  assert.equal(p.walls[0].thickness, 40);
  assert.equal(p.walls[0].panels[0].color, p.theme.accent);
  assert.equal(p.openings.length, 0, '失效墙引用的门窗应丢弃');
  assert.equal(p.rooms.length, 0);
  assert.equal(p.furniture.length, 1);
  assert.ok(/^#[0-9a-f]{6}$/i.test(p.theme.wall));
});

test('主题应用后所有跟随主题的颜色改变，自定义颜色保持', () => {
  const p = S.demoPlan();
  const w = p.walls[0]; w.color = '#123456';
  const before = S.wallColor(p, p.walls[1]);
  S.applyTheme(p, 'industrial');
  assert.notEqual(S.wallColor(p, p.walls[1]), before);
  assert.equal(S.wallColor(p, w), '#123456');
  assert.equal(p.theme.id, 'industrial');
});

test('墙体长度、方向与取点计算正确', () => {
  const w = { a: [0, 0], b: [3000, 4000] };
  assert.equal(S.wallLength(w), 5000);
  assert.deepEqual(S.wallDir(w), [0.6, 0.8]);
  assert.deepEqual(S.wallPoint(w, 2500), [1500, 2000]);
  assert.deepEqual(S.wallNormal(w), [-0.8, 0.6]);
});

test('矩形房间自动识别：面积与顶点正确', () => {
  const walls = [[[0, 0], [6000, 0]], [[6000, 0], [6000, 5000]], [[6000, 5000], [0, 5000]], [[0, 5000], [0, 0]]]
    .map(([a, b]) => ({ a, b, thickness: 200 }));
  const rooms = G.detectRooms(walls, 100);
  assert.equal(rooms.length, 1, '应识别出一个闭合房间');
  assert.ok(Math.abs(G.polygonArea(rooms[0]) - 29e6) / 29e6 < 0.06);
  assert.ok(rooms[0].length >= 4 && rooms[0].length <= 8);
});

test('两个相邻房间可分别识别', () => {
  const walls = [
    [[0, 0], [8000, 0]], [[8000, 0], [8000, 4000]], [[8000, 4000], [0, 4000]], [[0, 4000], [0, 0]],
    [[4000, 0], [4000, 4000]]
  ].map(([a, b]) => ({ a, b, thickness: 160 }));
  const rooms = G.detectRooms(walls, 100);
  assert.equal(rooms.length, 2);
  assert.ok(rooms.every((r) => G.polygonArea(r) > 1.5e6));
});

test('吸附优先端点，其次墙面，最后网格', () => {
  const walls = [{ a: [0, 0], b: [2000, 0], thickness: 200 }];
  assert.deepEqual(G.snap([30, 40], walls, 100, 100).point, [0, 0]);
  const onWall = G.snap([1000, 20], walls, 100, 100);
  assert.equal(onWall.kind, 'wall');
  assert.equal(G.snap([1050, 350], walls, 100, 100).kind, 'grid');
});

test('点在多边形判定不受凹形影响', () => {
  const poly = [[0, 0], [4000, 0], [4000, 4000], [2000, 4000], [2000, 1000], [0, 1000]];
  assert.equal(G.pointInPolygon([1000, 500], poly), true);
  assert.equal(G.pointInPolygon([3000, 3000], poly), true);
  assert.equal(G.pointInPolygon([1000, 3000], poly), false);
});

test('fprec 结果导入：门窗投影落在宿主墙上，房间/家具齐全', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'fprec-minimal.json'), 'utf8'));
  assert.equal(MR.FprecImport.isFprecDocument(raw), true);
  const p = MR.FprecImport.importFprec(raw, '测试户型');
  assert.ok(p.walls.length > 5);
  assert.ok(p.rooms.length > 2);
  assert.ok(p.openings.length > 2);
  p.openings.forEach((o) => {
    const w = p.walls.find((x) => x.id === o.wallId);
    assert.ok(w, '门窗必须挂在存在的墙上');
    assert.ok(o.t >= -1 && o.t <= S.wallLength(w) + 1);
    assert.ok(o.width > 0 && o.height > 0);
  });
  p.furniture.forEach((f) => {
    assert.ok(MR.Catalog.get(f.type), '家具类型必须在目录中: ' + f.type);
    assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y));
  });
  assert.equal(S.parse(S.serialize(p)).furniture.length, p.furniture.length);
});

test('识别样例方案符合前端数据模型', () => {
  ['example.json', 'example2.json', 'example4.json'].forEach((name) => {
    const file = path.join(root, 'samples', name);
    if (!fs.existsSync(file)) return;
    const p = S.normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
    const coords = [].concat(...p.walls.map((w) => [w.a, w.b]));
    assert.ok(coords.every((c) => Math.abs(c[0]) < 100000 && Math.abs(c[1]) < 100000));
    assert.ok(p.rooms.every((r) => r.polygon.length >= 3));
    assert.ok(p.furniture.every((f) => MR.Catalog.get(f.type)));
    assert.equal(MR.FprecImport.isFprecDocument(JSON.parse(fs.readFileSync(file, 'utf8'))), false,
      '导出的方案不能被误判为 fprec 识别结果');
  });
});

test('保存的方案与 fprec 识别结果可被正确区分', () => {
  const saved = JSON.parse(S.serialize(S.demoPlan()));
  assert.equal(MR.FprecImport.isFprecDocument(saved), false);
  assert.equal(MR.FprecImport.isFprecDocument(S.createEmptyPlan('空方案')), false);
  assert.equal(MR.FprecImport.isFprecDocument({ schema: 'fprec/0.2' }), true);
  assert.equal(MR.FprecImport.isFprecDocument({ level: { walls: [] } }), true);
  assert.equal(MR.FprecImport.isFprecDocument({ levels: [{ walls: [], rooms: [] }] }), true);
  // 与“打开”相同的分支逻辑：方案走 normalize，不应丢失任何对象
  const restored = MR.FprecImport.isFprecDocument(saved) ? null : S.normalize(saved);
  assert.equal(restored.walls.length, saved.walls.length);
  assert.equal(restored.rooms.length, saved.rooms.length);
  assert.equal(restored.furniture.length, saved.furniture.length);
});

test('挂墙家具安装高度与贴墙字段可持久化', () => {
  const p = S.demoPlan();
  const f = S.addFurniture(p, 'wallcab', 0, 0);
  assert.equal(f.mount, 1500);
  f.wallId = p.walls[0].id;
  const p2 = S.parse(S.serialize(p));
  const f2 = p2.furniture.find((x) => x.id === f.id);
  assert.equal(f2.mount, 1500);
  assert.equal(f2.wallId, p.walls[0].id);
  const bad = S.normalize({ furniture: [{ type: 'wallcab', mount: 99999 }] });
  assert.equal(bad.furniture[0].mount, 4000);
});

test('一键布置重复执行不叠加自动家具，且保留手动家具', () => {
  const p = S.demoPlan();
  const manual = S.addFurniture(p, 'sofa', 2400, 2000, { color: '#112233' });
  S.autoFurnish(p);
  const afterFirst = p.furniture.length;
  S.autoFurnish(p);
  assert.equal(p.furniture.length, afterFirst, '重复一键布置不应叠加');
  assert.ok(p.furniture.some((f) => f.id === manual.id && f.color === '#112233'), '手动家具必须保留');
  assert.ok(p.furniture.filter((f) => f.auto).length > 0);
});

test('电器墙沿墙紧凑排布并跳过门窗，重复调用不叠加', () => {
  const p = S.createEmptyPlan('电器墙测试');
  const wall = { id: 'wall-1', a: [0, 0], b: [9000, 0], thickness: 240, height: 2800, kind: 'interior', color: null, baseboard: { enabled: true, height: 90, color: null }, panels: [] };
  p.walls.push(wall);
  p.openings.push({ id: 'o1', wallId: wall.id, t: 2000, width: 900, height: 2100, sill: 0, type: 'door', color: null, frameColor: null, panes: 2 });
  const n = S.createApplianceWall(p, wall.id);
  assert.ok(n >= 5, '长墙应能放下多件电器');
  assert.equal(p.furniture.length, n);
  assert.ok(p.furniture.every((f) => f.wallId === wall.id));
  p.furniture.forEach((f) => {
    const pr = G.projectOnSegment([f.x, f.y], wall.a, wall.b);
    const def = MR.Catalog.get(f.type);
    assert.ok(pr.t >= 0 && pr.t <= 9000);
    assert.ok(pr.dist >= wall.thickness / 2, '挂墙家具不能埋进墙里');
    assert.ok(f.mount + f.height <= wall.height + 1, '吊柜顶部不能穿出墙顶');
    assert.ok(Math.abs(pr.t - 2000) > (900 + def.w) / 2 - 1, '不能压住门洞');
  });
  const before = p.furniture.length;
  S.createApplianceWall(p, wall.id);
  assert.equal(p.furniture.length, before);
});

test('整墙吊柜统一安装到 1.5m 且贴墙对齐', () => {
  const p = S.createEmptyPlan('吊柜测试');
  const wall = { id: 'w', a: [0, 0], b: [6000, 0], thickness: 200, kind: 'interior', height: 2800 };
  p.walls.push(wall);
  const n = S.createUpperCabinets(p, wall.id);
  assert.equal(n, 5);
  assert.ok(p.furniture.every((f) => f.type === 'wallcab' && f.mount === 1500 && f.wallId === wall.id));
});

test('主题预设对象不会被方案改色污染', () => {
  const original = S.themeById('cream').wall;
  const p = S.createEmptyPlan();
  p.theme.wall = '#123456';
  assert.equal(S.themeById('cream').wall, original);
  const loaded = S.normalize({ theme: { id: 'cream', wall: '#654321' } });
  assert.equal(loaded.theme.wall, '#654321');
  assert.equal(S.themeById('cream').wall, original);
  S.applyTheme(loaded, 'modern');
  assert.equal(loaded.theme.id, 'modern');
  assert.equal(S.themeById('cream').wall, original);
});

test('墙面移动或改高后挂件重新贴合且不穿出墙顶', () => {
  const p = S.createEmptyPlan('重贴测试');
  p.walls.push({ id: 'w', a: [0, 0], b: [6000, 0], thickness: 200, height: 1800, kind: 'interior' });
  const n = S.createUpperCabinets(p, 'w');
  assert.ok(n > 0);
  assert.ok(p.furniture.every((f) => f.mount + f.height <= 1800), '低墙上吊柜必须下移');
  const before = p.furniture.map((f) => ({ t: f.t, y: f.y }));
  p.walls[0].a = [0, 3000];
  p.walls[0].b = [6000, 3000];
  p.walls[0].thickness = 400;
  S.reattachFurniture(p);
  assert.ok(p.furniture.every((f, i) => Math.abs(f.t - before[i].t) < 1 && f.y > before[i].y + 2900), '挂件应跟随墙移动');
  assert.ok(p.furniture.every((f) => G.projectOnSegment([f.x, f.y], p.walls[0].a, p.walls[0].b).dist >= 200));
});

test('失效墙引用被清除，未知家具类型保留原始 type', () => {
  const p = S.normalize({
    walls: [{ id: 'w1', a: [0, 0], b: [1000, 0] }],
    openings: [{ wallId: 'missing' }],
    furniture: [{ id: 'f1', type: 'customGadget', x: 10, y: 20, mount: 100 }, { id: 'f2', wallId: 'missing' }]
  });
  assert.equal(p.openings.length, 0);
  assert.equal(p.furniture[0].type, 'customGadget');
  assert.equal(p.furniture[0].width, MR.Catalog.items[0].w);
  assert.equal(p.furniture[1].wallId, null);
});

test('空楼层或缺少楼层数据的 fprec 结果给出明确错误', () => {
  assert.throws(() => MR.FprecImport.importFprec({ levels: [] }), /楼层数据/);
  assert.throws(() => MR.FprecImport.importFprec({}), /有效/);
});

test('插座排可沿墙密集安装', () => {
  const p = S.createEmptyPlan('插座测试');
  p.walls.push({ id: 'w', a: [0, 0], b: [4000, 0], thickness: 200, height: 2800, kind: 'interior' });
  const n = S.createSocketRow(p, 'w');
  assert.ok(n >= 20);
  assert.ok(p.furniture.every((f) => ['socket', 'switch'].indexOf(f.type) >= 0 && f.wallId === 'w'));
});

test('旧数据兼容：缺少 levels/levelId 时归到第一层', () => {
  const p = S.normalize({
    walls: [{ id: 'w1', a: [0, 0], b: [3000, 0] }],
    rooms: [{ id: 'r1', polygon: [[0, 0], [3000, 0], [3000, 3000], [0, 3000]] }],
    furniture: [{ id: 'f1', type: 'sofa', x: 1000, y: 1000 }]
  });
  assert.equal(p.levels.length, 1);
  assert.equal(p.levels[0].id, 'L1');
  assert.equal(p.levels[0].elevation, 0);
  assert.equal(p.settings.activeLevelId, 'L1');
  [p.walls[0], p.rooms[0], p.furniture[0]].forEach((o) => assert.equal(o.levelId, 'L1'));
  assert.equal(S.objectsForLevel(p, 'walls', 'L1').length, 1);
  assert.equal(S.levelElevation(p, 'L1'), 0);
});

test('楼层新增、复制与删除保持对象归属和门窗引用', () => {
  const p = S.createEmptyPlan('loft');
  const w = { id: 'w1', levelId: 'L1', a: [0, 0], b: [3000, 0], thickness: 200, height: 2800, kind: 'interior' };
  p.walls.push(w);
  p.openings.push({ id: 'o1', levelId: 'L1', wallId: 'w1', t: 1000, width: 900, height: 2100, sill: 0, type: 'door' });
  const f = S.addFurniture(p, 'wallcab', 1000, 300, { levelId: 'L1', mount: 1500 });
  S.attachToWall(f, w, 800);

  const added = S.addLevel(p);
  assert.equal(added.elevation, p.levels[0].elevation + p.levels[0].height + 200);
  assert.equal(p.settings.activeLevelId, added.id);
  assert.equal(S.objectsForLevel(p, 'walls', added.id).length, 0);

  const dup = S.duplicateLevel(p, 'L1');
  assert.ok(dup);
  assert.equal(S.objectsForLevel(p, 'walls', dup.id).length, 1);
  assert.equal(S.objectsForLevel(p, 'openings', dup.id).length, 1);
  assert.equal(S.objectsForLevel(p, 'furniture', dup.id).length, 1);
  assert.equal(S.parse(S.serialize(p)).settings.activeLevelId, dup.id, '活动层应随方案持久化');
  const newWall = S.objectsForLevel(p, 'walls', dup.id)[0];
  assert.notEqual(newWall.id, w.id);
  assert.equal(S.objectsForLevel(p, 'openings', dup.id)[0].wallId, newWall.id);
  assert.equal(S.objectsForLevel(p, 'furniture', dup.id)[0].wallId, newWall.id);

  assert.equal(S.deleteLevel(p, added.id), true);
  assert.equal(S.deleteLevel(p, dup.id), true);
  assert.equal(S.objectsForLevel(p, 'walls', dup.id).length, 0);
  assert.equal(S.deleteLevel(p, p.levels[0].id), false, '至少保留一个楼层');
});

test('fprec 多层识别结果导入全部楼层并保留独立标高', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'fprec-minimal.json'), 'utf8'));
  const second = JSON.parse(JSON.stringify(raw.levels[0]));
  second.id = 'LOFT2';
  second.name = 'LOFT 2F';
  second.wall_height_mm = 2600;
  raw.levels.push(second);

  const p = MR.FprecImport.importFprec(raw, '双层户型');
  assert.equal(p.levels.length, 2);
  assert.equal(p.settings.activeLevelId, 'L1');
  assert.equal(p.levels[1].id, 'L2');
  assert.equal(p.levels[1].name, 'LOFT 2F');
  assert.equal(p.levels[1].elevation, 3000);
  assert.equal(p.levels[1].height, 2600);
  assert.ok(p.walls.some((w) => w.levelId === 'L2'));
  assert.ok(p.rooms.some((r) => r.levelId === 'L2'));
  assert.ok(p.openings.some((o) => o.levelId === 'L2'));
  const ids = p.walls.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length, '跨层墙体 id 不得冲突');
  p.openings.forEach((o) => {
    const w = p.walls.find((x) => x.id === o.wallId);
    assert.ok(w, '门窗必须挂在存在的墙上');
    assert.equal(w.levelId, o.levelId, '门窗宿主墙必须同层');
  });
  assert.ok(p.furniture.some((f) => f.levelId === 'L2'), '第二层也应自动布置家具');
  const restored = S.parse(S.serialize(p));
  assert.equal(restored.levels.length, 2);
  assert.ok(restored.furniture.some((f) => f.levelId === 'L2'));
});

test('fprec 多层按各层墙高累计标高', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'fprec-minimal.json'), 'utf8'));
  const clone = (name, h) => {
    const lv = JSON.parse(JSON.stringify(raw.levels[0]));
    lv.name = name;
    lv.wall_height_mm = h;
    return lv;
  };
  raw.levels = [clone('F1', 2800), clone('F2', 2600), clone('F3', 2200)];
  const p = MR.FprecImport.importFprec(raw, '三层');
  assert.deepEqual(p.levels.map((lv) => [lv.id, lv.elevation, lv.height]),
    [['L1', 0, 2800], ['L2', 3000, 2600], ['L3', 5800, 2200]]);
  assert.equal(p.settings.activeLevelId, 'L1');
});

test('目录提供 loft 楼梯，新家具默认归属活动层', () => {
  const stairs = MR.Catalog.get('stairs');
  assert.ok(stairs && stairs.shape === 'stairs' && stairs.h >= 2800);
  const p = S.createEmptyPlan('层高测试');
  const added = S.addLevel(p);
  const f = S.addFurniture(p, 'stairs', 500, 500, { mount: 0 });
  assert.equal(f.levelId, added.id);
  assert.equal(S.levelElevation(p, f.levelId), added.elevation);
  const lower = S.addFurniture(p, 'stairs', 500, 500, { levelId: 'L1' });
  assert.equal(lower.height, added.elevation, '楼梯总高应自动接到上层地面');
  const custom = S.addFurniture(p, 'stairs', 0, 0, { levelId: 'L1', height: 2500 });
  assert.equal(custom.height, 2500, '显式指定的楼梯高度不应被覆盖');
});

test('normalize 保留已有楼层与活动层，缺失 levelId 归到首层', () => {
  const p = S.normalize({
    settings: { wallHeight: 3200, activeLevelId: 'L2' },
    levels: [
      { id: 'L2', name: '夹层', elevation: 3000, height: 2400 },
      { id: 'L3', name: '阁楼', elevation: 5400, height: 2200 }
    ],
    walls: [{ id: 'w1', a: [0, 0], b: [1000, 0] }],
    rooms: [{ id: 'r1', polygon: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]] }]
  });
  assert.deepEqual(p.levels.map((lv) => lv.id), ['L2', 'L3']);
  assert.equal(p.settings.activeLevelId, 'L2');
  assert.equal(p.walls[0].levelId, 'L2');
  assert.equal(p.rooms[0].levelId, 'L2');
  assert.equal(p.levels[0].height, 2400);
});

test('旧方案无 levels 时默认层高跟随 wallHeight', () => {
  const p = S.normalize({ settings: { wallHeight: 3200 }, walls: [] });
  assert.equal(p.levels.length, 1);
  assert.equal(p.levels[0].height, 3200);
  assert.equal(p.settings.activeLevelId, 'L1');
});

test('同户型多层的自动布置互不覆盖', () => {
  const p = S.createEmptyPlan('loft');
  const roomPoly = [[0, 0], [5000, 0], [5000, 4000], [0, 4000]];
  p.walls.push({ id: 'w1', levelId: 'L1', a: [0, 0], b: [5000, 0], thickness: 200, height: 2800, kind: 'interior' });
  p.rooms.push({ id: 'r1', levelId: 'L1', name: '客厅', category: 'living', polygon: roomPoly, floorColor: null });
  const lv2 = S.addLevel(p);
  p.rooms.push({ id: 'r2', levelId: lv2.id, name: '客厅', category: 'living', polygon: roomPoly, floorColor: null });

  S.autoFurnish(p);
  const count = (levelId) => p.furniture.filter((f) => f.levelId === levelId).length;
  const l1 = count('L1'), l2 = count(lv2.id);
  assert.ok(l1 > 0 && l2 > 0, '两层都应自动布置家具');
  S.autoFurnish(p);
  assert.equal(count('L1'), l1, '重复布置不应叠加第一层家具');
  assert.equal(count(lv2.id), l2, '重复布置不应叠加第二层家具');
});

test('挂墙家具不会跨层吸附', () => {
  const p = S.createEmptyPlan('loft');
  const lv2 = S.addLevel(p);
  p.walls.push({ id: 'w2', levelId: lv2.id, a: [0, 0], b: [3000, 0], thickness: 200, height: 2800 });
  const f = S.addFurniture(p, 'wallcab', 1000, 300, { levelId: 'L1', mount: 1500 });
  f.wallId = 'w2';
  S.reattachFurniture(p);
  assert.equal(f.wallId, null, '第一层家具不应吸附到第二层墙上');
});

test('删除楼层只移除该层对象', () => {
  const p = S.createEmptyPlan('loft');
  const lv2 = S.addLevel(p);
  p.walls.push({ id: 'a', levelId: 'L1', a: [0, 0], b: [1000, 0], thickness: 200, height: 2800 });
  p.walls.push({ id: 'b', levelId: lv2.id, a: [0, 0], b: [1000, 0], thickness: 200, height: 2800 });
  p.furniture.push({ id: 'f1', levelId: 'L1', type: 'sofa', x: 0, y: 0, rotation: 0, width: 2000, depth: 900, height: 820, mount: 0, wallId: null });
  p.furniture.push({ id: 'f2', levelId: lv2.id, type: 'sofa', x: 0, y: 0, rotation: 0, width: 2000, depth: 900, height: 820, mount: 0, wallId: null });

  assert.equal(S.deleteLevel(p, lv2.id), true);
  assert.deepEqual(p.walls.map((w) => w.levelId), ['L1']);
  assert.deepEqual(p.furniture.map((f) => f.levelId), ['L1']);
});

test('复制楼层放在最上层之上，避免与已有楼层重叠', () => {
  const p = S.createEmptyPlan('复制楼层');
  const upper = S.addLevel(p);
  const dup = S.duplicateLevel(p, p.levels[0].id);
  assert.ok(dup);
  assert.equal(dup.elevation, upper.elevation + upper.height + 200);
});

test('挂墙家具按落点所在侧吸附，移动墙体后仍保持同一侧', () => {
  const p = S.createEmptyPlan('贴墙');
  const wall = { id: 'w', levelId: 'L1', a: [0, 0], b: [6000, 0], thickness: 200, height: 2800 };
  p.walls.push(wall);
  const tv = S.addFurniture(p, 'tv', 3000, -500, { levelId: 'L1' });
  assert.equal(S.wallSide(wall, [tv.x, tv.y]), -1);
  S.attachToWall(tv, wall, 3000, S.wallSide(wall, [tv.x, tv.y]));
  assert.ok(tv.y < 0, '落点在墙上方时应吸附到上方');
  assert.equal(tv.rotation, 180);
  assert.equal(tv.t, 3000);
  wall.a = [0, 800]; wall.b = [6000, 800]; wall.thickness = 300;
  S.reattachFurniture(p);
  assert.ok(tv.y < 800, '重新贴墙应保持原来的墙面一侧');
  assert.equal(tv.t, 3000);
});

test('挂墙家具沿墙拖动后更新挂点而不是弹回', () => {
  const p = S.createEmptyPlan('沿墙滑动');
  const wall = { id: 'w', levelId: 'L1', a: [0, 0], b: [6000, 0], thickness: 200, height: 2800 };
  p.walls.push(wall);
  const cab = S.addFurniture(p, 'wallcab', 1000, -500, { levelId: 'L1' });
  S.attachToWall(cab, wall, 1000, -1);
  cab.x = 2500; cab.y = -295; // 模拟 2D 拖拽后的位置
  const pr = G.projectOnSegment([cab.x, cab.y], wall.a, wall.b);
  cab.t = Math.round(pr.t * S.wallLength(wall));
  S.reattachFurniture(p);
  assert.equal(cab.t, 2500);
  assert.ok(cab.y < 0 && cab.x === 2500);
});

test('门窗越界数据载入时自动收进墙体', () => {
  const p = S.normalize({
    walls: [{ id: 'w', a: [0, 0], b: [3000, 0], thickness: 200, height: 2800 }],
    openings: [
      { id: 'a', wallId: 'w', t: 0, width: 2000, height: 2100, sill: 0, type: 'door' },
      { id: 'b', wallId: 'w', t: 3000, width: 2000, height: 2100, sill: 0, type: 'door' }
    ]
  });
  assert.equal(p.openings.length, 2);
  p.openings.forEach((o) => {
    assert.ok(o.t - o.width / 2 >= -0.01, '门窗左端不能越出墙体');
    assert.ok(o.t + o.width / 2 <= 3000.01, '门窗右端不能越出墙体');
  });
});

test('planForLevel 只返回指定层对象，levelBelow 选择最近下层', () => {
  const p = S.normalize({
    levels: [
      { id: 'B1', name: 'B1', elevation: -2800, height: 2600 },
      { id: 'L1', name: '1F', elevation: 0, height: 2800 },
      { id: 'L2', name: '2F', elevation: 3000, height: 2600 }
    ],
    walls: [
      { id: 'wb', levelId: 'B1', a: [0, 0], b: [1000, 0] },
      { id: 'w1', levelId: 'L1', a: [0, 0], b: [1000, 0] },
      { id: 'w2', levelId: 'L2', a: [0, 0], b: [1000, 0] }
    ],
    rooms: [
      { id: 'rb', levelId: 'B1', name: '地下', polygon: [[0, 0], [1000, 0], [1000, 1000]] },
      { id: 'r1', levelId: 'L1', name: '一层', polygon: [[0, 0], [1000, 0], [1000, 1000]] }
    ],
    furniture: [
      { id: 'fb', type: 'chair', levelId: 'B1', x: 500, y: 500 },
      { id: 'f1', type: 'chair', levelId: 'L1', x: 500, y: 500 }
    ]
  });
  const l1 = S.planForLevel(p, 'L1');
  assert.deepEqual(l1.walls.map((w) => w.id), ['w1']);
  assert.deepEqual(l1.rooms.map((r) => r.id), ['r1']);
  assert.deepEqual(l1.furniture.map((f) => f.id), ['f1']);
  assert.equal(p.walls.length, 3, '过滤不能修改原方案');
  assert.deepEqual(S.planForLevel(p, 'B1').walls.map((w) => w.id), ['wb']);
  assert.equal(S.levelBelow(p, 'L2').id, 'L1');
  assert.equal(S.levelBelow(p, 'L1').id, 'B1');
  assert.equal(S.levelBelow(p, 'B1'), null);
});

test('draw2d 渲染下层参考虚线与楼层标注', () => {
  const p = S.normalize({
    levels: [
      { id: 'L1', name: '1F', elevation: 0, height: 2800 },
      { id: 'L2', name: '2F', elevation: 3000, height: 2600 }
    ],
    walls: [
      { id: 'w1', levelId: 'L1', a: [0, 0], b: [4000, 0] },
      { id: 'w2', levelId: 'L2', a: [0, 2000], b: [4000, 2000] }
    ],
    rooms: [
      { id: 'r1', levelId: 'L1', name: '一层', polygon: [[0, 0], [4000, 0], [4000, 3000]] },
      { id: 'r2', levelId: 'L2', name: '二层', polygon: [[0, 0], [4000, 0], [4000, 3000]] }
    ]
  });
  const calls = [];
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'measureText') return (text) => ({ width: String(text).length * 6 });
      if (prop in target) return target[prop];
      return (...args) => { calls.push([prop, args]); };
    },
    set(target, prop, value) { target[prop] = value; return true; }
  });
  const canvas = {
    getContext: () => ctx,
    getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }),
    addEventListener() {},
    style: {}
  };
  const hooks = {
    getPlan: () => S.planForLevel(p, 'L2'),
    getUnderlay: () => ({ level: p.levels[0], plan: S.planForLevel(p, 'L1') }),
    getUI: () => ({
      showGrid: false, showLabels: false, showFurniture: false, showUnderlay: true,
      selection: null, tool: 'select', spaceDown: false, measurements: []
    }),
    onStatus() {}, onSelect() {}, onBegin() {}, onChange() {}, onCommit() {},
    onAddWall() {}, onAddOpening() {}, onDetectRooms() {}, onMeasure() {}, onRotateFurniture() {}
  };
  const view = MR.Draw2D.create(canvas, hooks);
  view.resize();
  assert.ok(calls.some(([name, args]) => name === 'setLineDash' && args[0] && args[0][0] === 7),
    '应使用虚线绘制下层参考');
  assert.ok(calls.some(([name, args]) => name === 'fillText' && String(args[0]).includes('下层参考')),
    '应显示下层参考标注');
});

test('包围盒重叠率用于识别仍然是同一房间', () => {
  const a = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
  const b = [[200, 0], [4200, 0], [4200, 3000], [200, 3000]];
  assert.ok(MR.Geom.bboxOverlapRatio(a, b) > 0.9);
  assert.equal(MR.Geom.bboxOverlapRatio(a, [[5000, 5000], [6000, 5000], [6000, 6000]]), 0);
});

test('手动调整后的自动家具不会被一键布置删除', () => {
  const p = S.demoPlan();
  const item = p.furniture.find((f) => f.auto);
  assert.ok(item, '示例方案应包含自动家具');
  item.auto = false;
  item.x += 100;
  const id = item.id;
  S.autoFurnish(p);
  assert.ok(p.furniture.some((f) => f.id === id), '手动调整过的家具应保留');
});

test('家具可移动到其他楼层，离开原墙后改为落地', () => {
  const p = S.normalize({
    levels: [
      { id: 'L1', name: '1F', elevation: 0, height: 2800 },
      { id: 'L2', name: '2F', elevation: 3000, height: 2600 }
    ],
    walls: [{ id: 'w1', levelId: 'L1', a: [0, 0], b: [4000, 0], thickness: 200, height: 2800 }],
    furniture: [{ id: 'f1', type: 'tv', levelId: 'L1', x: 2000, y: 200, mount: 900, wallId: 'w1' }]
  });
  const f = p.furniture[0];
  assert.equal(S.moveFurnitureToLevel(p, f, 'L2'), true);
  assert.equal(f.levelId, 'L2');
  assert.equal(f.wallId, null);
  assert.equal(f.mount, 0);
  assert.equal(S.moveFurnitureToLevel(p, f, 'L2'), false);
  assert.equal(S.moveFurnitureToLevel(p, f, '不存在'), false);
});

test('墙体可按长度和角度精确修改', () => {
  const w = { a: [1000, 2000], b: [5000, 2000] };
  assert.equal(S.wallLength(w), 4000);
  assert.equal(S.wallAngle(w), 0);
  S.setWallLength(w, 6000);
  assert.equal(Math.round(S.wallLength(w)), 6000);
  assert.deepEqual(w.a, [1000, 2000]);
  assert.equal(w.b[1], 2000);
  S.setWallAngle(w, 90);
  assert.equal(Math.round(S.wallLength(w)), 6000);
  assert.ok(Math.abs(w.b[0] - 1000) < 0.01 && Math.abs(w.b[1] - 8000) < 0.01);
  assert.equal(S.wallAngle(w), 90);
  S.setWallAngle(w, -90);
  assert.equal(S.wallAngle(w), 270);
  S.setWallLength(w, 10);
  assert.equal(S.wallLength(w), 100, '墙长应保留最小值');
});

test('单击选中不入撤销栈，真正拖动才入栈', () => {
  const plan = S.normalize({
    levels: [{ id: 'L1', name: '1F', elevation: 0, height: 2800 }],
    walls: [{ id: 'w1', levelId: 'L1', a: [0, 0], b: [4000, 0], thickness: 200, height: 2800 }]
  });
  plan.settings.activeLevelId = 'L1';
  const listeners = {};
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'measureText') return (text) => ({ width: String(text).length * 6 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; }
  });
  const canvas = {
    getContext: () => ctx,
    getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }),
    addEventListener(name, fn) { listeners[name] = fn; },
    setPointerCapture() {}, releasePointerCapture() {},
    style: {}
  };
  let begins = 0, commits = 0;
  MR.Draw2D.create(canvas, {
    getPlan: () => plan,
    getUI: () => ({
      tool: 'select', showGrid: false, showLabels: false, showFurniture: false,
      showUnderlay: false, selection: null, spaceDown: false, measurements: []
    }),
    onSelect() {}, onStatus() {}, onBegin() { begins++; }, onChange() {}, onCommit() { commits++; },
    onAddWall() {}, onAddOpening() {}, onDetectRooms() {}, onMeasure() {}, onRotateFurniture() {}
  }).resize();
  const evt = (x, y) => ({ clientX: x, clientY: y, button: 0, pointerId: 1, preventDefault() {} });
  listeners.pointerdown(evt(200, 30));
  listeners.pointerup(evt(200, 30));
  assert.equal(begins, 0, '单击选中不应产生撤销记录');
  assert.equal(commits, 1);
  listeners.pointerdown(evt(200, 30));
  listeners.pointermove(evt(260, 30));
  listeners.pointerup(evt(260, 30));
  assert.equal(begins, 1, '拖动应只入栈一次');
});

test('地下室使用负标高，楼层上下关系与序列化正确', () => {
  const p = S.createEmptyPlan('地下室');
  const b = S.addBasement(p);
  assert.equal(b.elevation, -2800);
  assert.equal(b.height, 2600);
  assert.equal(p.settings.activeLevelId, b.id);
  assert.equal(p.levels[0].id, b.id, '地下室应排在楼层列表最前');
  assert.equal(S.levelBelow(p, 'L1').id, b.id);
  assert.equal(S.levelBelow(p, b.id), null);
  const restored = S.normalize(JSON.parse(S.serialize(p)));
  assert.equal(restored.levels.find((lv) => lv.id === b.id).elevation, -2800);
  const upper = S.addLevel(p);
  assert.equal(upper.elevation, 3000, '地上层仍应从 L1 墙顶开始');
  const b2 = S.addBasement(p);
  assert.equal(b2.elevation, -5600, '第二个地下室应继续向下');
  assert.equal(b2.name, 'B2');
});

test('只有地下室时新增地上层从地面 0 开始', () => {
  const p = S.normalize({
    levels: [{ id: 'B1', name: 'B1', elevation: -2800, height: 2600 }]
  });
  const ground = S.addLevel(p);
  assert.equal(ground.elevation, 0);
});

console.log('\n全部通过：' + passed + ' 项');
