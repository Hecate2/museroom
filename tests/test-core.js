/* 纯逻辑回归测试：node tests/test-core.js */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
['catalog.js', 'geometry.js', 'state.js', 'fprec-import.js'].forEach((f) => require(path.join(root, 'js', f)));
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
  assert.equal(p.openings[0].wallId, p.walls[0].id);
  assert.ok(p.openings[0].width >= 200);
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
  const raw = JSON.parse(fs.readFileSync('/Users/xinghao/Desktop/floor-plan/out/example.json', 'utf8'));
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
  });
});

console.log('\n全部通过：' + passed + ' 项');
