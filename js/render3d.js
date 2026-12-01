/* 3D 漫游渲染器：基于全局 THREE r128 + THREE.OrbitControls，单位统一为米（输入数据为 mm） */
(function (global) {
  'use strict';

  const MR = global.MR = global.MR || {};
  const THREE = global.THREE;

  const MM = 0.001;
  const DEG = Math.PI / 180;
  const SELECT_COLOR = 0x2F80ED;

  function arr(v) { return Array.isArray(v) ? v : []; }
  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /** 兼容旧数据：没有 levels 时视作一个地面高度为 0 的楼层 */
  function normalizeLevels(plan) {
    const settings = plan && plan.settings && typeof plan.settings === 'object' ? plan.settings : {};
    const fallbackHeight = Math.max(0, num(settings.wallHeight, 2800));
    const raw = arr(plan && plan.levels).filter((l) => l && typeof l === 'object');
    if (!raw.length) {
      return [{ id: '__default__', name: '1F', elevation: 0, height: fallbackHeight }];
    }
    return raw.map((l, i) => ({
      id: l.id != null && String(l.id) !== '' ? String(l.id) : ('L' + (i + 1)),
      name: typeof l.name === 'string' ? l.name : ('L' + (i + 1)),
      elevation: num(l.elevation, 0),
      height: Math.max(0, num(l.height, fallbackHeight))
    }));
  }

  function levelIdOf(obj) {
    const v = obj && obj.levelId;
    return v != null && String(v) !== '' ? String(v) : null;
  }

  function shade(hex, amt) {
    let s = typeof hex === 'string' ? hex.trim() : '';
    if (s.charAt(0) === '#') s = s.slice(1);
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return '#CCCCCC';
    const step = (c) => Math.round(clamp(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt), 0, 255));
    return '#' + [step(parseInt(s.slice(0, 2), 16)), step(parseInt(s.slice(2, 4), 16)), step(parseInt(s.slice(4, 6), 16))]
      .map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function themeColor(plan, key) {
    const t = plan && plan.theme && typeof plan.theme === 'object' ? plan.theme : {};
    if (typeof t[key] === 'string') return t[key];
    const first = MR.State && MR.State.THEMES && MR.State.THEMES[0];
    return first && typeof first[key] === 'string' ? first[key] : '#CCCCCC';
  }

  function effectiveColor(plan, hex, key) {
    if (MR.State && typeof MR.State.effective === 'function') return MR.State.effective(plan, hex, key);
    return typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : themeColor(plan, key);
  }

  function wallLengthMm(w) {
    const a = w && w.a, b = w && w.b;
    if (!Array.isArray(a) || !Array.isArray(b)) return 0;
    return Math.hypot(num(b[0], 0) - num(a[0], 0), num(b[1], 0) - num(a[1], 0));
  }

  function signedArea(pts) {
    let s = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    }
    return s / 2;
  }

  function subtractRect(rect, cut) {
    const ix0 = Math.max(rect.x0, cut.x0), ix1 = Math.min(rect.x1, cut.x1);
    const iy0 = Math.max(rect.y0, cut.y0), iy1 = Math.min(rect.y1, cut.y1);
    if (ix1 <= ix0 || iy1 <= iy0) return [rect];
    const out = [];
    if (rect.x0 < ix0) out.push({ x0: rect.x0, x1: ix0, y0: rect.y0, y1: rect.y1 });
    if (ix1 < rect.x1) out.push({ x0: ix1, x1: rect.x1, y0: rect.y0, y1: rect.y1 });
    if (rect.y0 < iy0) out.push({ x0: ix0, x1: ix1, y0: rect.y0, y1: iy0 });
    if (iy1 < rect.y1) out.push({ x0: ix0, x1: ix1, y0: iy1, y1: rect.y1 });
    return out.filter((r) => r.x1 - r.x0 > 0.5 && r.y1 - r.y0 > 0.5);
  }

  function subtractRects(rects, cuts) {
    let out = rects.slice();
    cuts.forEach((cut) => {
      const next = [];
      out.forEach((r) => subtractRect(r, cut).forEach((piece) => next.push(piece)));
      out = next;
    });
    return out;
  }

  function newBucket() { return { geometries: new Set(), materials: new Set() }; }

  function disposeBucket(bucket) {
    if (!bucket) return;
    bucket.geometries.forEach((g) => { try { g.dispose(); } catch (e) {} });
    bucket.materials.forEach((m) => { try { m.dispose(); } catch (e) {} });
    bucket.geometries.clear();
    bucket.materials.clear();
  }

  function create(container, options) {
    if (!THREE) throw new Error('MR.Render3D 需要全局 THREE r128');
    if (!container || !container.appendChild) throw new Error('MR.Render3D.create 需要一个 DOM 容器');
    options = options || {};

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    if (THREE.sRGBEncoding !== undefined) renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = true;
    if (THREE.PCFSoftShadowMap !== undefined) renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const dom = renderer.domElement;
    dom.style.display = 'block';
    dom.style.width = '100%';
    dom.style.height = '100%';
    dom.style.touchAction = 'none';
    container.appendChild(dom);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#E9EEF3');
    const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 1200);
    camera.position.set(8, 7, 10);
    camera.lookAt(0, 0, 0);

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const tmpVec = new THREE.Vector3();
    // 默认鸟瞰方向：水平方位保持原样，仰角约 55°，家具与地面布局更清晰。
    const ORBIT_DIR = new THREE.Vector3(0.62, 1.62, 0.95).normalize();

    let baseBucket = newBucket();
    let rootBucket = newBucket();
    let highlightBucket = newBucket();
    let activeBucket = baseBucket;
    let materialCache = new Map();

    let currentPlan = null;
    let root = null;
    let selection = null;
    let highlight = null;
    let drag = null;
    let controls = null;
    let currentView = 'orbit';
    let showCeilings = false;
    let frameKeyState = null;
    let rafId = null;
    let resizeObserver = null;
    let disposed = false;

    const pickables = [];
    const objectIndex = new Map();
    let activePick = null;

    function setActiveBucket(bucket) {
      activeBucket = bucket;
      materialCache = new Map();
    }

    function trackedGeometry(g) { activeBucket.geometries.add(g); return g; }
    function trackedMaterial(m) { activeBucket.materials.add(m); return m; }

    function standardMaterial(color, o) {
      o = o || {};
      const roughness = o.roughness == null ? 0.78 : o.roughness;
      const metalness = o.metalness || 0;
      const opacity = o.opacity == null ? 1 : o.opacity;
      const transparent = !!o.transparent;
      const side = o.side || THREE.FrontSide;
      const depthWrite = o.depthWrite == null ? true : !!o.depthWrite;
      const key = [color, roughness, metalness, opacity, transparent ? 1 : 0, side, depthWrite ? 1 : 0].join('|');
      let m = materialCache.get(key);
      if (m) return m;
      m = trackedMaterial(new THREE.MeshStandardMaterial({
        color: color || '#CCCCCC',
        roughness: roughness,
        metalness: metalness,
        transparent: transparent,
        opacity: opacity,
        side: side,
        depthWrite: depthWrite
      }));
      materialCache.set(key, m);
      return m;
    }

    function addPick(mesh, pick) {
      const p = pick || activePick;
      if (!p || !p.kind || p.id == null) return;
      mesh.userData.pick = { kind: String(p.kind), id: String(p.id) };
      pickables.push(mesh);
    }

    function box(parent, w, h, d, color, o) {
      o = o || {};
      const geo = trackedGeometry(new THREE.BoxGeometry(
        Math.max(0.0005, num(w, 0.01)),
        Math.max(0.0005, num(h, 0.01)),
        Math.max(0.0005, num(d, 0.01))
      ));
      const material = color && color.isMaterial ? color : standardMaterial(color, o);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(num(o.x, 0), num(o.y, 0), num(o.z, 0));
      if (o.rotation) mesh.rotation.set(num(o.rotation.x, 0), num(o.rotation.y, 0), num(o.rotation.z, 0));
      mesh.castShadow = o.castShadow !== false;
      mesh.receiveShadow = o.receiveShadow !== false;
      if (o.renderOrder) mesh.renderOrder = o.renderOrder;
      parent.add(mesh);
      addPick(mesh, o.pick);
      return mesh;
    }

    function cylinder(parent, rTop, rBottom, h, color, o) {
      o = o || {};
      const geo = trackedGeometry(new THREE.CylinderGeometry(
        Math.max(0.001, num(rTop, 0.01)), Math.max(0.001, num(rBottom, 0.01)),
        Math.max(0.001, num(h, 0.01)), num(o.segments, 16)
      ));
      const material = color && color.isMaterial ? color : standardMaterial(color, o);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(num(o.x, 0), num(o.y, 0), num(o.z, 0));
      if (o.rotation) mesh.rotation.set(num(o.rotation.x, 0), num(o.rotation.y, 0), num(o.rotation.z, 0));
      mesh.castShadow = o.castShadow !== false;
      mesh.receiveShadow = o.receiveShadow !== false;
      parent.add(mesh);
      addPick(mesh, o.pick);
      return mesh;
    }

    function sphere(parent, r, color, o) {
      o = o || {};
      const geo = trackedGeometry(new THREE.SphereGeometry(Math.max(0.001, num(r, 0.01)), num(o.segments, 14), num(o.rings, 10)));
      const material = color && color.isMaterial ? color : standardMaterial(color, o);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(num(o.x, 0), num(o.y, 0), num(o.z, 0));
      mesh.castShadow = o.castShadow !== false;
      mesh.receiveShadow = o.receiveShadow !== false;
      parent.add(mesh);
      addPick(mesh, o.pick);
      return mesh;
    }

    function torus(parent, radius, tube, color, o) {
      o = o || {};
      const geo = trackedGeometry(new THREE.TorusGeometry(
        Math.max(0.001, num(radius, 0.01)), Math.max(0.001, num(tube, 0.002)), 10, 24
      ));
      const material = color && color.isMaterial ? color : standardMaterial(color, o);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(num(o.x, 0), num(o.y, 0), num(o.z, 0));
      if (o.rotation) mesh.rotation.set(num(o.rotation.x, 0), num(o.rotation.y, 0), num(o.rotation.z, 0));
      mesh.castShadow = o.castShadow !== false;
      mesh.receiveShadow = o.receiveShadow !== false;
      parent.add(mesh);
      addPick(mesh, o.pick);
      return mesh;
    }

    function indexKey(kind, id) { return String(kind) + ':' + String(id); }
    function indexObject(kind, id, obj) { objectIndex.set(indexKey(kind, id), obj); }

    /* ---------- 灯光与地台 ---------- */
    setActiveBucket(baseBucket);
    const ground = new THREE.Mesh(
      trackedGeometry(new THREE.PlaneGeometry(400, 400)),
      standardMaterial('#D9DEE4', { roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.025;
    ground.receiveShadow = true;
    scene.add(ground);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x8f9aa6, 0.72));
    scene.add(new THREE.AmbientLight(0xffffff, 0.18));
    const fill = new THREE.DirectionalLight(0xffffff, 0.28);
    fill.position.set(-7, 8, -6);
    scene.add(fill);
    const sun = new THREE.DirectionalLight(0xffffff, 0.72);
    sun.position.set(8, 14, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0005;
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 100;
    sun.shadow.camera.left = -12;
    sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12;
    sun.shadow.camera.bottom = -12;
    scene.add(sun);
    scene.add(sun.target);

    dom.addEventListener('pointerdown', onPointerDown, true);
    dom.addEventListener('pointermove', onPointerMove, true);
    dom.addEventListener('pointerup', onPointerUp, true);
    dom.addEventListener('pointercancel', onPointerUp, true);
    dom.addEventListener('contextmenu', onContextMenu);
    global.addEventListener('resize', onWindowResize);

    controls = new THREE.OrbitControls(camera, dom);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.screenSpacePanning = false;
    controls.minDistance = 1.2;
    controls.maxDistance = 250;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.update();

    if (global.ResizeObserver) {
      try {
        resizeObserver = new global.ResizeObserver(function () { resize(); });
        resizeObserver.observe(container);
      } catch (e) { resizeObserver = null; }
    }

    /* ---------- 场景构建 ---------- */

    function setState(plan) {
      if (disposed) return;
      const p = plan && typeof plan === 'object' ? plan : {};
      const baseTheme = (MR.State && MR.State.THEMES && MR.State.THEMES[0]) || {};
      const settings = p.settings && typeof p.settings === 'object' ? p.settings : {};
      const levels = normalizeLevels(p);
      currentPlan = {
        version: p.version,
        id: p.id,
        name: p.name,
        theme: Object.assign({}, baseTheme, p.theme && typeof p.theme === 'object' ? p.theme : {}),
        settings: {
          grid: num(settings.grid, 100),
          snap: settings.snap !== false,
          wallHeight: num(settings.wallHeight, 2800),
          activeLevelId: settings.activeLevelId != null && String(settings.activeLevelId) !== ''
            ? String(settings.activeLevelId)
            : (levels[0] && levels[0].id)
        },
        levels: levels,
        walls: arr(p.walls),
        openings: arr(p.openings),
        rooms: arr(p.rooms),
        furniture: arr(p.furniture)
      };
      const frameInfo = structuralFrameInfo();
      const nextFrameKey = frameInfo ? frameInfo.key : null;
      const shouldFrame = !!nextFrameKey && nextFrameKey !== frameKeyState;
      if (shouldFrame) frameKeyState = nextFrameKey;
      rebuild();
      if (shouldFrame) framePlan(frameInfo);
    }

    function setCeilings(show) {
      const next = !!show;
      if (next === showCeilings) return;
      showCeilings = next;
      if (currentPlan) rebuild();
    }

    function currentLevels() {
      if (currentPlan && Array.isArray(currentPlan.levels) && currentPlan.levels.length) return currentPlan.levels;
      return normalizeLevels(null);
    }

    /** 旧对象或无效 levelId 一律落到第一层，保持原有行为 */
    function levelFor(obj) {
      const list = currentLevels();
      const id = levelIdOf(obj);
      if (id) {
        const found = list.find((l) => String(l.id) === id);
        if (found) return found;
      }
      return list[0] || { id: '', elevation: 0, height: 0 };
    }

    function elevationOf(obj) { return num(levelFor(obj).elevation, 0); }

    /** 楼板厚度取本层地面与下层墙顶之间的结构空隙；最低层用 200mm 底板 */
    function slabThicknessFor(level) {
      const y = num(level && level.elevation, 0);
      const below = currentLevels()
        .filter((l) => num(l.elevation, 0) < y)
        .sort((a, b) => num(b.elevation, 0) - num(a.elevation, 0))[0];
      if (!below) return 200;
      return clamp(y - (num(below.elevation, 0) + Math.max(0, num(below.height, 0))), 80, 400);
    }

    function rebuild() {
      clearHighlight();
      if (root) {
        scene.remove(root);
        disposeBucket(rootBucket);
      }
      rootBucket = newBucket();
      setActiveBucket(rootBucket);
      root = new THREE.Group();
      scene.add(root);
      pickables.length = 0;
      objectIndex.clear();
      activePick = null;

      scene.background = new THREE.Color(shade(themeColor(currentPlan, 'wall'), 0.55));
      // 有地下室时隐藏地面，避免从上方俯视时被 y=0 的地面遮挡
      ground.visible = !currentLevels().some((l) => num(l.elevation, 0) < 0);
      buildFloors();
      buildCeilings();
      buildWalls();
      buildFurniture();
      updateLightForPlan();
      scene.updateMatrixWorld(true);
      updateHighlight();
    }

    function buildFloors() {
      activePick = null;
      currentPlan.rooms.forEach((room) => {
        const poly = arr(room.polygon).filter((p) => Array.isArray(p) && p.length >= 2)
          .map((p) => [num(p[0], 0), num(p[1], 0)]);
        if (poly.length < 3) return;
        const elevation = elevationOf(room);
        const shapePts = poly.map((p) => [p[0] * MM, -p[1] * MM]);
        if (signedArea(shapePts) < 0) shapePts.reverse();
        const shape = new THREE.Shape(shapePts.map((p) => new THREE.Vector2(p[0], p[1])));
        const level = levelFor(room);
        const slabMm = slabThicknessFor(level);
        const geo = trackedGeometry(new THREE.ExtrudeGeometry(shape, {
          depth: slabMm * MM, bevelEnabled: false, steps: 1
        }));
        geo.rotateX(-Math.PI / 2);
        const color = MR.State && MR.State.floorColor
          ? MR.State.floorColor(currentPlan, room)
          : effectiveColor(currentPlan, room.floorColor, 'floor');
        const floor = new THREE.Mesh(geo, [
          standardMaterial(color, { roughness: 0.92, side: THREE.DoubleSide }),
          standardMaterial(shade(color, -0.22), { roughness: 0.95, side: THREE.DoubleSide })
        ]);
        floor.position.y = elevation * MM - 0.002;
        floor.castShadow = false;
        floor.receiveShadow = true;
        root.add(floor);

        const lineGeo = trackedGeometry(new THREE.BufferGeometry().setFromPoints(
          poly.map((p) => new THREE.Vector3(p[0] * MM, 0.004, p[1] * MM))
        ));
        const line = new THREE.LineLoop(lineGeo, new THREE.LineBasicMaterial({
          color: shade(color, -0.3), transparent: true, opacity: 0.38
        }));
        line.position.y = elevation * MM;
        rootBucket.materials.add(line.material);
        root.add(line);
      });
    }

    function buildCeilings() {
      if (!showCeilings) return;
      activePick = null;
      const color = shade(themeColor(currentPlan, 'wall'), 0.18);
      currentPlan.rooms.forEach((room) => {
        const poly = arr(room.polygon).filter((p) => Array.isArray(p) && p.length >= 2)
          .map((p) => [num(p[0], 0), num(p[1], 0)]);
        if (poly.length < 3) return;
        const level = levelFor(room);
        const shapePts = poly.map((p) => [p[0] * MM, -p[1] * MM]);
        if (signedArea(shapePts) < 0) shapePts.reverse();
        const shape = new THREE.Shape(shapePts.map((p) => new THREE.Vector2(p[0], p[1])));
        const geo = trackedGeometry(new THREE.ShapeGeometry(shape));
        geo.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geo, standardMaterial(color, {
          roughness: 0.96, side: THREE.DoubleSide
        }));
        mesh.position.y = (num(level.elevation, 0) + Math.max(0, num(level.height, 2800))) * MM - 0.01;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        root.add(mesh);
      });
    }

    function openingRect(o, wall) {
      const L = wallLengthMm(wall);
      const H = clamp(num(wall.height, currentPlan.settings.wallHeight), 1800, 5000);
      const width = clamp(num(o.width, 900), 200, 4000);
      const center = clamp(num(o.t, L / 2), 0, L);
      let t0 = clamp(center - width / 2, 0, L);
      let t1 = clamp(center + width / 2, 0, L);
      if (t1 - t0 < 20) {
        const mid = (t0 + t1) / 2;
        t0 = clamp(mid - 10, 0, L);
        t1 = clamp(mid + 10, 0, L);
      }
      const sill = clamp(num(o.sill, 0), 0, H);
      const maxH = Math.max(50, H - sill);
      const h = Math.min(Math.max(50, num(o.height, 2100)), maxH);
      return { o: o, t0: t0, t1: t1, y0: sill, y1: sill + h };
    }

    function buildWalls() {
      const cutsByWall = new Map();
      currentPlan.walls.forEach((w) => cutsByWall.set(String(w.id), []));
      currentPlan.openings.forEach((o) => {
        const wall = currentPlan.walls.find((w) => String(w.id) === String(o.wallId));
        if (!wall) return;
        const list = cutsByWall.get(String(wall.id)) || [];
        list.push(openingRect(o, wall));
        cutsByWall.set(String(wall.id), list);
      });

      currentPlan.walls.forEach((w) => {
        const id = String(w.id || ('w-' + currentPlan.walls.indexOf(w)));
        const a = Array.isArray(w.a) ? w.a : [0, 0];
        const b = Array.isArray(w.b) ? w.b : [1000, 0];
        const dx = num(b[0], 0) - num(a[0], 0);
        const dy = num(b[1], 0) - num(a[1], 0);
        const L = Math.hypot(dx, dy);
        if (L < 10) return;
        const H = clamp(num(w.height, currentPlan.settings.wallHeight), 1800, 5000);
        const T = clamp(num(w.thickness, 200), 40, 600) * MM;
        const cuts = cutsByWall.get(id) || [];
        const cutRects = cuts.map((c) => ({ x0: c.t0, x1: c.t1, y0: c.y0, y1: c.y1 }));

        const group = new THREE.Group();
        // 墙组整体抬升到本层地坪；洞口、门扇/玻璃、板材与踢脚线均为其子对象，自动跟随。
        group.position.set(num(a[0], 0) * MM, elevationOf(w) * MM, num(a[1], 0) * MM);
        group.rotation.y = -Math.atan2(dy, dx);
        root.add(group);
        indexObject('wall', id, group);

        const wallColor = MR.State && MR.State.wallColor
          ? MR.State.wallColor(currentPlan, w)
          : effectiveColor(currentPlan, w.color, 'wall');
        const wallMat = standardMaterial(wallColor, { roughness: 0.94 });
        activePick = { kind: 'wall', id: id };
        subtractRects([{ x0: 0, x1: L, y0: 0, y1: H }], cutRects).forEach((r) => {
          box(group, (r.x1 - r.x0) * MM, (r.y1 - r.y0) * MM, T, wallMat, {
            x: (r.x0 + r.x1) / 2 * MM, y: (r.y0 + r.y1) / 2 * MM, z: 0
          });
        });

        const panelT = 0.008;
        arr(w.panels).forEach((pn) => {
          const rect = {
            x0: clamp(num(pn.t0, 0), 0, L), x1: clamp(num(pn.t1, 500), 0, L),
            y0: clamp(num(pn.y0, 0), 0, H), y1: clamp(num(pn.y1, 1200), 0, H)
          };
          if (rect.x1 - rect.x0 < 1 || rect.y1 - rect.y0 < 1) return;
          const mat = standardMaterial(effectiveColor(currentPlan, pn.color, 'accent'), { roughness: 0.82 });
          subtractRects([rect], cutRects).forEach((r) => {
            const wm = (r.x1 - r.x0) * MM, hm = (r.y1 - r.y0) * MM;
            const xm = (r.x0 + r.x1) / 2 * MM, ym = (r.y0 + r.y1) / 2 * MM;
            [1, -1].forEach((sign) => {
              box(group, wm, hm, panelT, mat, {
                x: xm, y: ym, z: sign * (T / 2 + panelT / 2 + 0.002)
              });
            });
          });
        });

        if (w.baseboard && w.baseboard.enabled === false) {
          activePick = null;
        } else {
          const baseH = clamp(num(w.baseboard && w.baseboard.height, 90), 0, Math.min(300, H));
          if (baseH > 1) {
            const baseT = 0.018;
            const baseColor = MR.State && MR.State.baseColor
              ? MR.State.baseColor(currentPlan, w)
              : effectiveColor(currentPlan, w.baseboard && w.baseboard.color, 'white');
            const baseMat = standardMaterial(baseColor, { roughness: 0.75 });
            subtractRects([{ x0: 0, x1: L, y0: 0, y1: baseH }], cutRects).forEach((r) => {
              const wm = (r.x1 - r.x0) * MM;
              const xm = (r.x0 + r.x1) / 2 * MM;
              [1, -1].forEach((sign) => {
                box(group, wm, baseH * MM, baseT, baseMat, {
                  x: xm, y: baseH * MM / 2, z: sign * (T / 2 + baseT / 2 + 0.0025)
                });
              });
            });
          }
          activePick = null;
        }

        cuts.forEach((c) => buildOpening(group, c, T));
      });
    }

    function buildOpening(wallGroup, info, T) {
      const o = info.o || {};
      const id = String(o.id || ('o-' + Math.random().toString(36).slice(2, 8)));
      const group = new THREE.Group();
      group.position.set((info.t0 + info.t1) / 2 * MM, 0, 0);
      wallGroup.add(group);
      indexObject('opening', id, group);
      activePick = { kind: 'opening', id: id };

      const w = (info.t1 - info.t0) * MM;
      const h = (info.y1 - info.y0) * MM;
      const y0 = info.y0 * MM;
      const y1 = info.y1 * MM;
      const midY = (y0 + y1) / 2;
      const halfW = w / 2;
      const isDoor = o.type !== 'window';
      const frameW = Math.min(0.06, Math.max(0.025, w * 0.12));
      const frameD = 0.035;
      const zFace = T / 2 + frameD / 2 + 0.003;
      const frameColor = effectiveColor(currentPlan, o.frameColor, isDoor ? 'wood' : 'white');
      const frameMat = standardMaterial(frameColor, { roughness: 0.6 });

      [1, -1].forEach((sign) => {
        box(group, frameW, h + 2 * frameW, frameD, frameMat, {
          x: -halfW - frameW / 2, y: midY, z: sign * zFace
        });
        box(group, frameW, h + 2 * frameW, frameD, frameMat, {
          x: halfW + frameW / 2, y: midY, z: sign * zFace
        });
        box(group, w + 2 * frameW, frameW, frameD, frameMat, {
          x: 0, y: y1 + frameW / 2, z: sign * zFace
        });
        if (y0 > 0.03) {
          box(group, w + 2 * frameW, frameW, frameD, frameMat, {
            x: 0, y: y0 - frameW / 2, z: sign * zFace
          });
        }
      });

      if (isDoor) {
        const leafColor = effectiveColor(currentPlan, o.color, 'wood');
        const leafMat = standardMaterial(leafColor, { roughness: 0.72 });
        const leafT = Math.max(0.025, Math.min(0.05, T * 0.45));
        const leafW = Math.max(0.05, w - 0.025);
        const leafH = Math.max(0.05, h - 0.02);
        box(group, leafW, leafH, leafT, leafMat, { x: 0, y: midY, z: 0 });
        const handleMat = standardMaterial(themeColor(currentPlan, 'metal'), { roughness: 0.35, metalness: 0.6 });
        [1, -1].forEach((sign) => {
          const insetMat = standardMaterial(shade(leafColor, sign > 0 ? -0.08 : 0.08), { roughness: 0.78 });
          [0.28, 0.72].forEach((f) => {
            box(group, leafW * 0.72, leafH * 0.3, 0.006, insetMat, {
              x: 0, y: y0 + leafH * f, z: sign * (leafT / 2 + 0.004)
            });
          });
          sphere(group, Math.max(0.012, Math.min(0.024, leafW * 0.03)), handleMat, {
            x: leafW * 0.36, y: midY, z: sign * (leafT / 2 + 0.022)
          });
        });
      } else {
        const glassColor = effectiveColor(currentPlan, o.color, 'glass');
        box(group, Math.max(0.02, w - 0.012), Math.max(0.02, h - 0.012), 0.012, glassColor, {
          x: 0, y: midY, z: 0, roughness: 0.12, metalness: 0,
          transparent: true, opacity: 0.48, depthWrite: false, castShadow: false
        });
        const panes = clamp(Math.round(num(o.panes, 2)), 1, 4);
        const mullionMat = standardMaterial(frameColor, { roughness: 0.58 });
        for (let i = 1; i < panes; i++) {
          box(group, 0.035, h, 0.045, mullionMat, { x: -halfW + w * i / panes, y: midY, z: 0 });
        }
        if (panes >= 3) box(group, w, 0.035, 0.045, mullionMat, { x: 0, y: midY, z: 0 });
      }
      activePick = null;
    }

    function buildFurniture() {
      activePick = null;
      currentPlan.furniture.forEach((f, i) => {
        const id = String(f.id || ('f-' + i));
        const def = MR.Catalog && MR.Catalog.get ? MR.Catalog.get(f.type) : null;
        const W = clamp(num(f.width, def && def.w || 600), 100, 12000) * MM;
        const D = clamp(num(f.depth, def && def.d || 600), 100, 12000) * MM;
        const H = clamp(num(f.height, def && def.h || 600), 50, 5000) * MM;
        const color = MR.State && MR.State.furnitureColor
          ? MR.State.furnitureColor(currentPlan, f)
          : effectiveColor(currentPlan, f.color, def && def.colorKey || 'wood');
        const group = new THREE.Group();
        // mount 是相对本层地面的高度（壁挂/吊柜等），不再是相对世界 y=0。
        group.position.set(num(f.x, 0) * MM, elevationOf(f) * MM + num(f.mount, 0) * MM, num(f.y, 0) * MM);
        group.rotation.y = -num(f.rotation, 0) * DEG;
        root.add(group);
        indexObject('furniture', id, group);
        activePick = { kind: 'furniture', id: id };
        try {
          buildFurnitureShape(group, (def && def.shape) || 'box', W, D, H, color, currentPlan, f);
        } finally {
          activePick = null;
        }
      });
    }

    function buildFurnitureShape(g, shape, W, D, H, p, plan, f) {
      const C = {
        wood: themeColor(plan, 'wood'), fabric: themeColor(plan, 'fabric'),
        metal: themeColor(plan, 'metal'), dark: themeColor(plan, 'dark'),
        white: themeColor(plan, 'white'), glass: themeColor(plan, 'glass'),
        accent: themeColor(plan, 'accent'), plant: themeColor(plan, 'plant')
      };
      const m = (color, o) => standardMaterial(color, o);

      const legs4 = (h, color, r) => {
        const rr = r || Math.max(0.012, Math.min(W, D) * 0.026);
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((s) => {
          cylinder(g, rr, rr * 0.85, h, color, {
            x: s[0] * (W / 2 - rr * 2), y: h / 2, z: s[1] * (D / 2 - rr * 2), segments: 10
          });
        });
      };

      switch (shape) {
        case 'sofa': {
          const n = W > 2.2 ? 3 : 2;
          box(g, W, H * 0.34, D, m(shade(p, -0.08)), { y: H * 0.17 });
          box(g, W, H * 0.16, D * 0.9, m(shade(p, 0.08)), { y: H * 0.4, z: D * 0.02 });
          box(g, W, H * 0.58, D * 0.18, m(shade(p, -0.16)), { y: H * 0.58, z: -D / 2 + D * 0.09 });
          box(g, W * 0.09, H * 0.5, D, m(shade(p, -0.06)), { x: -W / 2 + W * 0.045, y: H * 0.5 });
          box(g, W * 0.09, H * 0.5, D, m(shade(p, -0.06)), { x: W / 2 - W * 0.045, y: H * 0.5 });
          for (let i = 0; i < n; i++) {
            box(g, W / n * 0.9, H * 0.12, D * 0.7, m(shade(p, 0.2)), {
              x: -W / 2 + W / n * (i + 0.5), y: H * 0.5, z: D * 0.08
            });
          }
          legs4(H * 0.12, m(C.dark), Math.min(W, D) * 0.02);
          break;
        }
        case 'bed': {
          box(g, W, H * 0.3, D, m(shade(p, -0.12)), { y: H * 0.15 });
          box(g, W * 0.96, H * 0.22, D * 0.94, m(shade(p, 0.16)), { y: H * 0.41 });
          box(g, W * 0.96, H * 0.1, D * 0.52, m(shade(p, -0.02)), { y: H * 0.57, z: D * 0.18 });
          box(g, W, H * 0.72, D * 0.08, m(shade(p, -0.2)), { y: H * 0.44, z: -D / 2 + D * 0.04 });
          for (let i = 0; i < 2; i++) {
            box(g, W * 0.38, H * 0.1, D * 0.22, m(C.white), {
              x: (i ? 1 : -1) * W * 0.22, y: H * 0.58, z: -D * 0.3
            });
          }
          break;
        }
        case 'table': {
          const topT = Math.min(H, clamp(H * 0.12, 0.02, 0.07));
          box(g, W, topT, D, m(p), { y: H - topT / 2 });
          box(g, W * 0.9, topT * 0.5, D * 0.88, m(shade(p, -0.12)), { y: H - topT * 1.5 });
          legs4(H - topT, m(shade(p, -0.18)));
          break;
        }
        case 'chair': {
          const seatY = H * 0.48;
          const seatT = Math.min(H * 0.12, 0.08);
          box(g, W, seatT, D, m(p), { y: seatY });
          box(g, W, H * 0.42, D * 0.1, m(shade(p, -0.08)), { y: H * 0.72, z: -D / 2 + D * 0.05 });
          legs4(seatY - seatT / 2, m(shade(p, -0.25)), Math.min(W, D) * 0.022);
          break;
        }
        case 'cabinet':
        case 'wardrobe': {
          box(g, W, H, D, m(p), { y: H / 2 });
          const doors = W > 1.2 ? 2 : 1;
          const doorW = W / doors;
          const faceZ = D / 2 + 0.004;
          for (let i = 0; i < doors; i++) {
            const x = -W / 2 + doorW * (i + 0.5);
            box(g, doorW * 0.92, H * 0.9, 0.008, m(shade(p, -0.1)), { x: x, y: H / 2, z: faceZ });
            const hx = i === 0 ? x + doorW * 0.36 : x - doorW * 0.36;
            cylinder(g, 0.008, 0.008, H * 0.16, m(C.metal, { metalness: 0.55, roughness: 0.38 }), {
              x: hx, y: H / 2, z: faceZ + 0.018
            });
          }
          if (shape === 'wardrobe') {
            box(g, W * 1.02, H * 0.04, D * 1.02, m(shade(p, -0.24)), { y: H * 0.02 });
          }
          break;
        }
        case 'tv': {
          const screenH = H * 0.72;
          box(g, W, screenH, D, m(shade(p, -0.12)), { y: H * 0.56 });
          box(g, W * 0.94, screenH * 0.88, 0.008, m(C.dark, { roughness: 0.25 }), {
            y: H * 0.56, z: D / 2 + 0.006
          });
          box(g, W * 0.22, H * 0.08, D * 1.6, m(C.dark), { y: H * 0.04 });
          break;
        }
        case 'rug': {
          box(g, W, H, D, m(p), { y: H / 2, castShadow: false });
          box(g, W * 0.92, H * 0.4, D * 0.86, m(shade(p, 0.16)), {
            y: H + 0.002, castShadow: false
          });
          break;
        }
        case 'plant': {
          const potH = H * 0.22;
          const potR = Math.min(W, D) * 0.24;
          cylinder(g, potR * 0.85, potR, potH, m(C.wood), { y: potH / 2 });
          cylinder(g, potR * 0.78, potR * 0.78, 0.02, m(C.dark), { y: potH + 0.01 });
          cylinder(g, W * 0.02, W * 0.03, H * 0.45, m(shade(C.plant, -0.35)), { y: potH + H * 0.22 });
          for (let i = 0; i < 7; i++) {
            const a = i * Math.PI * 2 / 7;
            sphere(g, Math.min(W, D) * (i % 2 ? 0.13 : 0.16), m(shade(p, i % 2 ? 0.12 : -0.08)), {
              x: Math.cos(a) * W * 0.18,
              y: potH + H * (0.36 + (i % 3) * 0.16),
              z: Math.sin(a) * D * 0.18
            });
          }
          break;
        }
        case 'lamp': {
          cylinder(g, W * 0.22, W * 0.26, H * 0.035, m(shade(p, -0.2), { metalness: 0.4 }), { y: H * 0.018 });
          cylinder(g, W * 0.018, W * 0.018, H * 0.7, m(shade(p, -0.05), { metalness: 0.5 }), { y: H * 0.37 });
          cylinder(g, W * 0.1, W * 0.28, H * 0.22, m(shade(p, 0.18)), { y: H * 0.86 });
          sphere(g, H * 0.035, m(C.white), { y: H * 0.79, castShadow: false });
          break;
        }
        case 'counter': {
          box(g, W, H * 0.88, D, m(p), { y: H * 0.44 });
          box(g, W * 1.02, H * 0.12, D * 1.04, m(C.white, { roughness: 0.32 }), { y: H * 0.94 });
          const doors = Math.max(1, Math.round(W / 0.6));
          for (let i = 0; i < doors; i++) {
            box(g, W / doors * 0.9, H * 0.68, 0.008, m(shade(p, -0.12)), {
              x: -W / 2 + W / doors * (i + 0.5), y: H * 0.42, z: D / 2 + 0.005
            });
          }
          if (W > 1.3) {
            box(g, W * 0.28, 0.01, D * 0.38, m(C.dark, { metalness: 0.4 }), {
              x: W * 0.22, y: H * 1.006, z: 0
            });
          }
          break;
        }
        case 'fridge': {
          box(g, W, H, D, m(p, { roughness: 0.5, metalness: 0.15 }), { y: H / 2 });
          box(g, W * 0.96, 0.008, 0.006, m(shade(p, -0.42)), { y: H * 0.62, z: D / 2 + 0.005 });
          cylinder(g, 0.009, 0.009, H * 0.22, m(C.metal, { metalness: 0.6, roughness: 0.3 }), {
            x: W * 0.36, y: H * 0.44, z: D / 2 + 0.02
          });
          break;
        }
        case 'washer': {
          box(g, W, H, D, m(p, { roughness: 0.55 }), { y: H / 2 });
          const r = Math.min(W, D) * 0.3;
          cylinder(g, r, r, 0.018, m(C.dark), { y: H * 0.5, z: D / 2 + 0.012, rotation: { x: Math.PI / 2 } });
          cylinder(g, r * 0.78, r * 0.78, 0.02,
            m(C.glass, { transparent: true, opacity: 0.55, roughness: 0.1, depthWrite: false }),
            { y: H * 0.5, z: D / 2 + 0.025, rotation: { x: Math.PI / 2 } });
          break;
        }
        case 'shelf': {
          const t = clamp(Math.min(W, D) * 0.045, 0.02, 0.05);
          box(g, t, H, D, m(shade(p, -0.12)), { x: -W / 2 + t / 2, y: H / 2 });
          box(g, t, H, D, m(shade(p, -0.12)), { x: W / 2 - t / 2, y: H / 2 });
          box(g, W, t, D, m(shade(p, -0.18)), { y: t / 2 });
          for (let i = 1; i <= 4; i++) {
            const y = H * i / 5;
            box(g, W - 2 * t, t * 0.8, D * 0.92, m(p), { y: y });
            for (let j = 0; j < 4; j++) {
              const bw = (W - 2 * t) / 6;
              box(g, bw, H * 0.12, D * 0.5,
                m(j % 2 ? C.accent : C.fabric, { roughness: 0.9 }), {
                  x: -W / 2 + t + bw * (j + 0.6), y: y + H * 0.06 + t / 2, z: D * 0.05
                });
            }
          }
          break;
        }
        case 'toilet': {
          const r = Math.min(W, D) * 0.3;
          cylinder(g, r * 0.9, r, H * 0.45, m(p), { y: H * 0.23, z: D * 0.05 });
          box(g, W * 0.9, H * 0.42, D * 0.28, m(p), { y: H * 0.66, z: -D * 0.34 });
          torus(g, r * 0.86, r * 0.12, m(C.white), {
            y: H * 0.48, z: D * 0.05, rotation: { x: -Math.PI / 2 }
          });
          box(g, W * 0.78, H * 0.05, D * 0.5, m(C.white, { roughness: 0.45 }), {
            y: H * 0.52, z: D * 0.05
          });
          break;
        }
        case 'basin': {
          cylinder(g, Math.min(W, D) * 0.16, Math.min(W, D) * 0.2, H * 0.72, m(p), { y: H * 0.36 });
          cylinder(g, W * 0.42, W * 0.46, H * 0.22, m(C.white, { roughness: 0.35 }), { y: H * 0.83 });
          cylinder(g, W * 0.36, W * 0.36, 0.01, m(C.dark), { y: H * 0.945 });
          cylinder(g, 0.012, 0.012, H * 0.16, m(C.metal, { metalness: 0.6 }), {
            x: W * 0.28, y: H * 0.98, z: -D * 0.16
          });
          break;
        }
        case 'bathtub': {
          box(g, W, H, D, m(p), { y: H / 2 });
          box(g, W * 0.88, H * 0.55, D * 0.76, m(shade(p, 0.28), { roughness: 0.3 }), {
            y: H * 0.72, castShadow: false
          });
          break;
        }
        case 'shower': {
          box(g, W, H * 0.08, D, m(shade(p, -0.25)), { y: H * 0.04 });
          const glassMat = m(shade(p, 0.05), {
            transparent: true, opacity: 0.32, roughness: 0.08, depthWrite: false, castShadow: false
          });
          box(g, W, H * 0.92, 0.01, glassMat, { y: H * 0.54, z: -D / 2 + 0.01, castShadow: false });
          box(g, 0.01, H * 0.92, D, glassMat, { x: W / 2 - 0.01, y: H * 0.54, z: 0, castShadow: false });
          const frame = m(C.metal, { metalness: 0.5, roughness: 0.4 });
          box(g, 0.02, H * 0.92, 0.02, frame, { x: W / 2 - 0.01, y: H * 0.54, z: -D / 2 + 0.01 });
          box(g, W, 0.02, 0.02, frame, { y: H, z: -D / 2 + 0.01 });
          break;
        }
        case 'oven': {
          box(g, W, H, D, m(p, { roughness: 0.45 }), { y: H / 2 });
          box(g, W * 0.92, H * 0.62, 0.012, m(C.dark, { roughness: 0.18 }), {
            y: H * 0.4, z: D / 2 + 0.008
          });
          box(g, W * 0.84, 0.016, 0.02, m(C.metal, { metalness: 0.6, roughness: 0.3 }), {
            y: H * 0.72, z: D / 2 + 0.02
          });
          for (let i = 0; i < 3; i++) {
            cylinder(g, 0.012, 0.012, 0.012, m(C.metal, { metalness: 0.55 }), {
              x: W * (0.3 + i * 0.1), y: H * 0.88, z: D / 2 + 0.02,
              rotation: { x: Math.PI / 2 }
            });
          }
          break;
        }
        case 'microwave': {
          box(g, W, H, D, m(p, { roughness: 0.5 }), { y: H / 2 });
          box(g, W * 0.62, H * 0.62, 0.01, m(C.dark, { roughness: 0.2 }), {
            x: -W * 0.14, y: H * 0.52, z: D / 2 + 0.007
          });
          box(g, W * 0.2, H * 0.7, 0.012, m(shade(p, -0.22)), {
            x: W * 0.36, y: H * 0.5, z: D / 2 + 0.009
          });
          box(g, W * 0.08, H * 0.06, 0.015, m(C.accent), {
            x: W * 0.36, y: H * 0.72, z: D / 2 + 0.02
          });
          break;
        }
        case 'hood': {
          box(g, W, H * 0.55, D, m(p, { roughness: 0.42, metalness: 0.25 }), { y: H * 0.72 });
          box(g, W * 0.42, H * 0.45, D * 0.5, m(shade(p, -0.18)), { y: H * 0.26 });
          for (let i = 0; i < 4; i++) {
            box(g, W * 0.9, 0.01, 0.012, m(C.dark), {
              y: H * (0.58 + i * 0.09), z: D / 2 + 0.008
            });
          }
          break;
        }
        case 'socket': {
          box(g, W, H, D, m(p, { roughness: 0.65 }), { y: H / 2 });
          const faceZ = D / 2 + 0.002;
          box(g, W * 0.72, H * 0.46, 0.006, m(shade(p, -0.16)), { y: H * 0.5, z: faceZ });
          for (let i = 0; i < 2; i++) {
            box(g, W * 0.08, H * 0.1, 0.008, m(C.dark), {
              x: (i ? 1 : -1) * W * 0.14, y: H * 0.52, z: faceZ + 0.006
            });
          }
          break;
        }
        case 'spline': {
          box(g, W, H, D, m(p, { roughness: 0.55 }), { y: H / 2 });
          box(g, W * 0.82, H * 0.12, 0.008, m(shade(p, -0.42)), { y: H * 0.3, z: D / 2 + 0.006 });
          sphere(g, Math.min(W, D) * 0.03, m(C.accent), {
            x: W * 0.38, y: H * 0.68, z: D / 2 + 0.012, castShadow: false
          });
          break;
        }
        case 'stairs': {
          // loft 楼梯：踏步沿 depth 方向逐级升高，两侧侧板随踏步形成阶梯轮廓。
          const steps = clamp(Math.round(H / 0.18), 4, 16);
          const rise = H / steps;
          const treadD = D / steps;
          const sideT = clamp(W * 0.045, 0.02, 0.06);
          const treadW = Math.max(0.05, W - 2 * sideT);
          for (let i = 0; i < steps; i++) {
            const stepH = rise * (i + 1);
            const z = -D / 2 + treadD * (i + 0.5);
            box(g, treadW, stepH, treadD, m(shade(p, i % 2 ? -0.04 : 0.03)), { y: stepH / 2, z: z });
            box(g, treadW, Math.max(0.006, rise * 0.08), Math.min(treadD * 0.22, 0.03),
              m(shade(p, 0.18)), { y: stepH - Math.max(0.003, rise * 0.04), z: z + treadD * 0.42 });
            [-1, 1].forEach((sign) => {
              box(g, sideT, stepH, treadD, m(shade(p, -0.18)), {
                x: sign * (W / 2 - sideT / 2), y: stepH / 2, z: z
              });
            });
          }
          break;
        }
        default: {
          box(g, W, H, D, m(p), { y: H / 2 });
          break;
        }
      }
      // 保留参数引用，便于后续扩展造型细节而不改变调用签名。
      void f;
    }

    function boundsFromPoints(points) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      arr(points).forEach((p) => {
        if (!Array.isArray(p) || p.length < 2) return;
        const x = num(p[0], 0), y = num(p[1], 0);
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      });
      if (!Number.isFinite(minX)) {
        return { minX: -2000, minY: -2000, maxX: 2000, maxY: 2000, cx: 0, cy: 0, w: 4000, h: 4000 };
      }
      return {
        minX: minX, minY: minY, maxX: maxX, maxY: maxY,
        cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY
      };
    }

    function planBounds() {
      const pts = [];
      arr(currentPlan && currentPlan.walls).forEach((w) => { pts.push(w.a, w.b); });
      arr(currentPlan && currentPlan.rooms).forEach((r) => arr(r.polygon).forEach((p) => pts.push(p)));
      arr(currentPlan && currentPlan.furniture).forEach((f) => {
        const x = num(f.x, 0), y = num(f.y, 0);
        const hw = num(f.width, 600) / 2, hd = num(f.depth, 600) / 2;
        pts.push([x - hw, y - hd], [x + hw, y + hd]);
      });
      return boundsFromPoints(pts);
    }

    /** 以墙体/房间为主计算整户取景范围；家具移动不改变该范围，避免 setState 重置用户视角 */
    function structuralFrameInfo() {
      const pts = [];
      const wallHeight = num(currentPlan && currentPlan.settings && currentPlan.settings.wallHeight, 2800);
      let minYmm = Infinity;
      let maxYmm = -Infinity;

      currentLevels().forEach((l) => {
        const y0 = num(l.elevation, 0);
        minYmm = Math.min(minYmm, y0);
        maxYmm = Math.max(maxYmm, y0 + Math.max(0, num(l.height, wallHeight)));
      });

      arr(currentPlan && currentPlan.walls).forEach((w) => {
        const half = clamp(num(w.thickness, 200), 40, 600) / 2;
        const a = Array.isArray(w.a) ? w.a : null;
        const b = Array.isArray(w.b) ? w.b : null;
        if (a) {
          pts.push([num(a[0], 0) - half, num(a[1], 0) - half]);
          pts.push([num(a[0], 0) + half, num(a[1], 0) + half]);
        }
        if (b) {
          pts.push([num(b[0], 0) - half, num(b[1], 0) - half]);
          pts.push([num(b[0], 0) + half, num(b[1], 0) + half]);
        }
        const y0 = elevationOf(w);
        minYmm = Math.min(minYmm, y0);
        maxYmm = Math.max(maxYmm, y0 + clamp(num(w.height, wallHeight), 1800, 5000));
      });
      arr(currentPlan && currentPlan.rooms).forEach((r) => {
        arr(r.polygon).forEach((p) => pts.push(p));
        minYmm = Math.min(minYmm, elevationOf(r));
        maxYmm = Math.max(maxYmm, elevationOf(r));
      });
      if (!pts.length) {
        arr(currentPlan && currentPlan.furniture).forEach((f) => {
          const x = num(f.x, 0), y = num(f.y, 0);
          const hw = num(f.width, 600) / 2, hd = num(f.depth, 600) / 2;
          pts.push([x - hw, y - hd], [x + hw, y + hd]);
          const y0 = elevationOf(f);
          minYmm = Math.min(minYmm, y0);
          maxYmm = Math.max(maxYmm, y0 + num(f.mount, 0) + num(f.height, 600));
        });
      }
      if (!pts.length) return null;
      const b = boundsFromPoints(pts);
      if (!Number.isFinite(minYmm)) minYmm = 0;
      if (!Number.isFinite(maxYmm)) maxYmm = wallHeight;
      // 单层沿用原有 1800~5000mm 取景高度；多层保留真实跨层高度，保证 loft 各层完整入镜。
      const singleLevel = currentLevels().length === 1;
      const heightMm = Math.max(1, singleLevel
        ? clamp(maxYmm - minYmm, 1800, 5000)
        : maxYmm - minYmm);
      const key = [b.minX, b.minY, b.maxX, b.maxY, minYmm, heightMm].map((v) => Math.round(v / 100)).join(',');
      return { b: b, minYmm: minYmm, maxYmm: maxYmm, heightMm: heightMm, singleLevel: singleLevel, key: key };
    }

    function framePlan(info) {
      if (disposed || !controls || !info) return;
      if (container.clientWidth > 0 && container.clientHeight > 0) resize();
      const b = info.b;
      const minY = num(info.minYmm, 0) * MM;
      const hx = Math.max(0.5, (b.maxX - b.minX) / 2 * MM);
      const hz = Math.max(0.5, (b.maxY - b.minY) / 2 * MM);
      const hy = Math.max(0.6, num(info.heightMm, 2800) * MM / 2);
      const radius = Math.sqrt(hx * hx + hz * hz + hy * hy);
      const vFov = camera.fov * DEG;
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(0.2, camera.aspect));
      const halfAngle = Math.max(0.1, Math.min(vFov, hFov) / 2);
      const dist = Math.max(4, radius / Math.sin(halfAngle) * 1.12);
      // 单层保持原先略偏下的取景中心；多层取跨层中点，确保上下层都在视野内。
      const targetY = minY + (info.singleLevel ? hy * 0.75 : hy);
      const target = new THREE.Vector3(b.cx * MM, targetY, b.cy * MM);
      let dir;
      if (currentView === 'top') dir = new THREE.Vector3(0.001, 1, 0.002);
      else if (currentView === 'front') dir = new THREE.Vector3(0, 0.28, 1);
      else dir = ORBIT_DIR.clone();
      dir.normalize();
      controls.target.copy(target);
      camera.position.copy(target.clone().add(dir.multiplyScalar(dist)));
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      controls.update();
    }

    function updateLightForPlan() {
      const b = planBounds();
      const radius = Math.max(3, Math.hypot(b.w, b.h) * 0.5 * MM * 1.2);
      const cx = b.cx * MM, cz = b.cy * MM;
      sun.target.position.set(cx, 0, cz);
      sun.position.set(cx + radius * 0.7, Math.max(8, radius * 2.2), cz + radius * 0.9);
      const s = Math.max(8, radius * 1.6);
      sun.shadow.camera.left = -s;
      sun.shadow.camera.right = s;
      sun.shadow.camera.top = s;
      sun.shadow.camera.bottom = -s;
      sun.shadow.camera.far = Math.max(50, radius * 8);
      sun.shadow.camera.updateProjectionMatrix();
      sun.target.updateMatrixWorld();
    }

    /* ---------- 选中高亮 ---------- */

    function clearHighlight() {
      if (!highlight) return;
      scene.remove(highlight);
      highlight = null;
      disposeBucket(highlightBucket);
      highlightBucket = newBucket();
    }

    function inferKind(id) {
      const kinds = ['furniture', 'opening', 'wall'];
      for (let i = 0; i < kinds.length; i++) {
        if (objectIndex.has(indexKey(kinds[i], id))) return kinds[i];
      }
      return null;
    }

    function normalizeSel(sel) {
      if (!sel || typeof sel !== 'object' || sel.id == null) return null;
      const id = String(sel.id);
      const kind = sel.kind || inferKind(id);
      return kind ? { kind: String(kind), id: id } : null;
    }

    function findObject(sel) {
      if (!sel) return null;
      const id = String(sel.id);
      const kinds = sel.kind ? [sel.kind, 'furniture', 'opening', 'wall'] : ['furniture', 'opening', 'wall'];
      for (let i = 0; i < kinds.length; i++) {
        const k = indexKey(kinds[i], id);
        if (objectIndex.has(k)) return objectIndex.get(k);
      }
      return null;
    }

    function updateHighlight() {
      clearHighlight();
      const target = findObject(selection);
      if (!target) return;
      scene.updateMatrixWorld(true);
      const bbox = new THREE.Box3().setFromObject(target);
      if (bbox.isEmpty()) return;
      const size = bbox.getSize(new THREE.Vector3());
      const center = bbox.getCenter(new THREE.Vector3());
      const pad = 0.035;
      const tmpBox = new THREE.BoxGeometry(
        Math.max(0.06, size.x + pad * 2),
        Math.max(0.06, size.y + pad * 2),
        Math.max(0.06, size.z + pad * 2)
      );
      const edges = new THREE.EdgesGeometry(tmpBox);
      tmpBox.dispose();
      const mat = new THREE.LineBasicMaterial({
        color: SELECT_COLOR, transparent: true, opacity: 0.95, depthTest: false
      });
      highlightBucket.geometries.add(edges);
      highlightBucket.materials.add(mat);
      highlight = new THREE.LineSegments(edges, mat);
      highlight.position.copy(center);
      highlight.renderOrder = 9999;
      highlight.frustumCulled = false;
      scene.add(highlight);
    }

    function setSelection(sel) {
      if (disposed) return;
      selection = normalizeSel(sel);
      updateHighlight();
    }

    function emitSelect(sel) {
      const n = normalizeSel(sel);
      selection = n;
      updateHighlight();
      if (typeof options.onSelect === 'function') {
        try { options.onSelect(n); } catch (e) { console.error(e); }
      }
    }

    /* ---------- 鼠标拾取与家具拖拽 ---------- */

    function ndcFromEvent(e) {
      const rect = dom.getBoundingClientRect();
      ndc.set(
        ((num(e.clientX, 0) - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((num(e.clientY, 0) - rect.top) / Math.max(1, rect.height)) * 2 + 1
      );
      return ndc;
    }

    function pickAt(e) {
      raycaster.setFromCamera(ndcFromEvent(e), camera);
      const hits = raycaster.intersectObjects(pickables, false);
      for (let i = 0; i < hits.length; i++) {
        const pick = hits[i].object.userData.pick;
        if (pick) return { kind: pick.kind, id: pick.id };
      }
      return null;
    }

    /** 鼠标射线与指定楼层水平面求交；elevationMm 缺省为 0（兼容旧数据） */
    function pointOnFloor(e, elevationMm) {
      floorPlane.constant = -num(elevationMm, 0) * MM;
      raycaster.setFromCamera(ndcFromEvent(e), camera);
      const p = raycaster.ray.intersectPlane(floorPlane, tmpVec);
      return p ? p.clone() : null;
    }

    function findFurniture(id) {
      const sid = String(id);
      const list = arr(currentPlan && currentPlan.furniture);
      const found = list.find((f) => String(f.id) === sid);
      if (found) return found;
      const match = /^f-(\d+)$/.exec(sid);
      return match ? list[Number(match[1])] || null : null;
    }

    function snapMm(v) {
      const settings = currentPlan && currentPlan.settings ? currentPlan.settings : {};
      const grid = settings.snap === false ? 0 : num(settings.grid, 100);
      return grid >= 50 ? Math.round(v / grid) * grid : Math.round(v);
    }

    function onPointerDown(e) {
      if (disposed || e.button !== 0) return;
      const pick = pickAt(e);
      if (!pick) {
        emitSelect(null);
        return;
      }
      emitSelect(pick);
      if (pick.kind !== 'furniture') return;
      const f = findFurniture(pick.id);
      if (!f || f.locked) return;
      const elevationMm = elevationOf(f);
      const p = pointOnFloor(e, elevationMm);
      if (!p) return;
      drag = {
        id: String(pick.id),
        pointerId: e.pointerId,
        elevationMm: elevationMm,
        objectY: elevationMm * MM + num(f.mount, 0) * MM,
        offsetX: num(f.x, 0) - p.x / MM,
        offsetY: num(f.y, 0) - p.z / MM,
        startX: num(f.x, 0), startY: num(f.y, 0),
        x: num(f.x, 0), y: num(f.y, 0),
        rotation: num(f.rotation, 0),
        moved: false
      };
      controls.enabled = false;
      try { dom.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      e.stopImmediatePropagation();
    }

    function onPointerMove(e) {
      if (!drag || disposed) return;
      const p = pointOnFloor(e, drag.elevationMm);
      if (!p) return;
      const x = snapMm(p.x / MM + drag.offsetX);
      const y = snapMm(p.z / MM + drag.offsetY);
      drag.x = x;
      drag.y = y;
      if (Math.abs(x - drag.startX) > 1 || Math.abs(y - drag.startY) > 1) drag.moved = true;
      const group = findObject({ kind: 'furniture', id: drag.id });
      if (group) {
        group.position.set(x * MM, drag.objectY, y * MM);
        scene.updateMatrixWorld(true);
        updateHighlight();
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    }

    function onPointerUp(e) {
      if (!drag || disposed) return;
      const d = drag;
      drag = null;
      controls.enabled = true;
      try { dom.releasePointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      e.stopImmediatePropagation();
      if (d.moved && typeof options.onMoveFurniture === 'function') {
        try { options.onMoveFurniture(d.id, d.x, d.y, d.rotation); } catch (err) { console.error(err); }
      }
    }

    function onContextMenu(e) { e.preventDefault(); }
    function onWindowResize() { resize(); }

    /* ---------- 相机 ---------- */

    function asVec(v, fallback) {
      if (Array.isArray(v) && v.length >= 3) {
        return { x: num(v[0], fallback.x), y: num(v[1], fallback.y), z: num(v[2], fallback.z) };
      }
      if (v && typeof v === 'object') {
        return { x: num(v.x, fallback.x), y: num(v.y, fallback.y), z: num(v.z, fallback.z) };
      }
      return { x: fallback.x, y: fallback.y, z: fallback.z };
    }

    function getCameraState() {
      if (!controls || disposed) return null;
      const p = camera.position, t = controls.target;
      return {
        view: currentView,
        position: { x: p.x, y: p.y, z: p.z },
        target: { x: t.x, y: t.y, z: t.z },
        zoom: camera.zoom
      };
    }

    function setCameraState(s) {
      if (disposed || !controls || !s || typeof s !== 'object') return;
      const p = asVec(s.position, camera.position);
      const t = asVec(s.target, controls.target);
      camera.position.set(p.x, p.y, p.z);
      controls.target.set(t.x, t.y, t.z);
      if (Number.isFinite(Number(s.zoom)) && Number(s.zoom) > 0) {
        camera.zoom = Number(s.zoom);
        camera.updateProjectionMatrix();
      }
      if (s.view === 'orbit' || s.view === 'top' || s.view === 'front') currentView = s.view;
      controls.update();
    }

    function setView(mode) {
      if (disposed || !controls) return;
      currentView = mode === 'top' || mode === 'front' ? mode : 'orbit';
      const target = controls.target.clone();
      const dist = Math.max(2.5, camera.position.distanceTo(target));
      let offset;
      if (currentView === 'top') offset = new THREE.Vector3(0.001 * dist, dist, 0.002 * dist);
      else if (currentView === 'front') offset = new THREE.Vector3(0, dist * 0.28, dist);
      else offset = ORBIT_DIR.clone().multiplyScalar(dist);
      camera.position.copy(target.clone().add(offset));
      camera.lookAt(target);
      controls.update();
    }

    function focusRoom(roomId) {
      if (disposed || !controls) return;
      const room = arr(currentPlan && currentPlan.rooms).find((r) => String(r.id) === String(roomId));
      const b = room ? boundsFromPoints(arr(room.polygon)) : planBounds();
      const radius = Math.max(1.5, Math.hypot(b.w, b.h) * 0.5 * MM);
      const elevation = room ? elevationOf(room) : 0;
      const target = new THREE.Vector3(b.cx * MM, elevation * MM + Math.min(1.2, radius * 0.35), b.cy * MM);
      const d = Math.max(3.2, radius * 2);
      controls.target.copy(target);
      camera.position.copy(target.clone().add(ORBIT_DIR.clone().multiplyScalar(d)));
      camera.lookAt(target);
      currentView = 'orbit';
      controls.update();
    }

    function resize() {
      if (disposed) return;
      const rect = container.getBoundingClientRect ? container.getBoundingClientRect() : null;
      const w = Math.max(1, Math.round(container.clientWidth || (rect && rect.width) || 1));
      const h = Math.max(1, Math.round(container.clientHeight || (rect && rect.height) || 1));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      if (rafId !== null) global.cancelAnimationFrame(rafId);
      dom.removeEventListener('pointerdown', onPointerDown, true);
      dom.removeEventListener('pointermove', onPointerMove, true);
      dom.removeEventListener('pointerup', onPointerUp, true);
      dom.removeEventListener('pointercancel', onPointerUp, true);
      dom.removeEventListener('contextmenu', onContextMenu);
      global.removeEventListener('resize', onWindowResize);
      if (resizeObserver) { try { resizeObserver.disconnect(); } catch (e) {} resizeObserver = null; }
      clearHighlight();
      if (root) { scene.remove(root); root = null; }
      disposeBucket(rootBucket);
      disposeBucket(baseBucket);
      if (controls && controls.dispose) { try { controls.dispose(); } catch (e) {} }
      if (sun.shadow && sun.shadow.dispose) { try { sun.shadow.dispose(); } catch (e) {} }
      try { renderer.dispose(); } catch (e) {}
      if (renderer.forceContextLoss) { try { renderer.forceContextLoss(); } catch (e) {} }
      if (dom.parentNode === container) container.removeChild(dom);
      pickables.length = 0;
      objectIndex.clear();
      materialCache.clear();
    }

    function tick() {
      if (disposed) return;
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        controls.update();
        renderer.render(scene, camera);
      }
      rafId = global.requestAnimationFrame(tick);
    }

    setState(null);
    resize();
    rafId = global.requestAnimationFrame(tick);

    return {
      setState: setState,
      setCeilings: setCeilings,
      setSelection: setSelection,
      resize: resize,
      dispose: dispose,
      focusRoom: focusRoom,
      setView: setView,
      getCameraState: getCameraState,
      setCameraState: setCameraState
    };
  }

  MR.Render3D = { create: create };
})(typeof globalThis !== 'undefined' ? globalThis : window);
