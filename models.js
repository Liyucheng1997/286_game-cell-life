// ============================================================
//  细胞模型 · 物品模型 · 动画
//  由 index.html 注入上下文 CTX 后调用：window.CellModels(CTX)
//  X = gfx.js 提供的生物材质 / SDF 网格 / 几何工具
// ============================================================
window.CellModels = function (CTX) {
  const { THREE, G, scene, rand, clamp, lerp, ease, burst, X } = CTX;
  const { bio, shell, mat, pmat, bumpy, primMesh, sdfMesh, chain, smoothPts } = X;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const UP = V3(0, 1, 0);
  const GC = {}; const cached = (k, f) => GC[k] || (GC[k] = f());
  const sphereGeo = (w = 12, h = 10) => cached('sph' + w + '_' + h, () => new THREE.SphereGeometry(1, w, h));
  const mesh = (g, m) => new THREE.Mesh(g, m);
  const len = Math.hypot;
  const v = p => V3(p[0], p[1], p[2]);

  /* ================================================================
     细胞器库
     ================================================================ */
  // 细胞核：核膜 + 核孔复合体；核仁与常染色质由材质的体积内部透出
  function makeNucleus(r, color = 0x8c5cb4, opt = {}, cfg = {}) {
    const g = new THREE.Group(), c = new THREE.Color(color), seed = rand(0, 9), s = 1 / r;
    const env = mesh(bumpy(new THREE.SphereGeometry(r, 56, 40), r * .05, 1.5 / r, seed), bio(color, { bump: [.05 * r, .055 * r, 0, .02 * r], freq: [.55 * s, .75 * s, 1.6 * s, 1.1 * s], cav: .85, mot: [.3 * s, .55], sss: .7, rough: .42, coat: .35, rimStr: .7,
      nuc: [[r * .24, r * .3, r * .22, r * (cfg.nucleolus ?? .34)]], nucC: c.clone().multiplyScalar(.2), nucA: .8, abs: 1.1 * s, gran: [cfg.dense ? .25 : .5, .8 * s, r * .13], granC: c.clone().multiplyScalar(cfg.dense ? .25 : .45), cut: false, ...opt }));
    const poreGeo = cached('pore', () => X.merge([new THREE.TorusGeometry(1, .42, 6, 8), new THREE.CircleGeometry(.62, 8).translate(0, 0, -.1)]));
    const nP = Math.round(clamp(r * r * 260, 40, 220));
    const pores = X.inst(poreGeo, mat(c.clone().lerp(new THREE.Color(0xffe8ff), .28), { roughness: .55 }), nP, (i, d) => { const dir = X.fib(i, nP).add(X.randDir().multiplyScalar(.05)).normalize(); d.position.copy(dir).multiplyScalar(r * 1.005); d.lookAt(dir.clone().multiplyScalar(r * 3)); d.scale.setScalar(r * .032); });
    g.add(env, pores); g.userData.env = env; return g;
  }
  // 线粒体：剖开的外膜 + 折叠的内嵴
  const mitoGeo = k => cached('mito' + k, () => {
    const L = [.2, .27, .34][k], bend = [.9, -.6, .5][k], R = .15, cO = new THREE.Color(0xc4532c), cI = new THREE.Color(0xf2a94e), cD = new THREE.Color(0xa83c1e);
    const body = (x, y, z) => { const xx = x - bend * (y * y - L * L * .4), yy = Math.max(-L, Math.min(L, y)); return len(xx, y - yy, z) - R * (1 + .06 * Math.sin(y * 13 + k)); };
    const f = (x, y, z) => { const d = body(x, y, z), cutP = z - .045 - .03 * Math.sin(y * 11 + x * 9);
      const outer = Math.max(Math.abs(d + .012) - .0125, cutP), ph = (y + .05 * Math.sin(x * 14 + y * 5)) * 13.5, side = Math.round(ph) % 2 ? 1 : -1, sl = Math.abs(ph - Math.round(ph)) / 13.5 - .0125;
      const cr = Math.max(d + .034, sl, side * x - .085, cutP + .035), inner = Math.max(Math.abs(d + .042) - .011, cutP + .018), matrix = Math.max(d + .05, z + .055); return Math.min(outer, X.smin(X.smin(cr, inner, .02), matrix, .02)); };
    return sdfMesh(f, [-.32, -L - .2, -.2], [.32, L + .2, .2], .0145, { slack: 1.7, project: 1, aoR: .06, aoS: 1.25, colorAt: (x, y, z, c) => { const d = body(x, y, z); if (d > -.027) c.copy(cO); else if (z < -.02 && d < -.05) c.copy(cD); else c.copy(cI); } }); });
  const mitoMat = () => bio(0xffffff, { vc: true, bump: [.006, .003, 0, .001], freq: [1.6, 3.4, 5], cav: .25, mot: [.8, .25], c2: 0xffe0b0, deep: 0x7a2a14, sss: .6, ssc: 0xff7a3a, rim: 0xffc890, rough: .42, coat: .3, cut: false });
  function makeMito(l = .5, M) { const m = mesh(mitoGeo(l < .3 ? 0 : l < .37 ? 1 : 2), M || mitoMat()); return m; }
  function scatterMitos(group, n, rmin, rmax, lens = [.25, .4], M) { M = M || mitoMat(); const out = []; for (let i = 0; i < n; i++) { const m = makeMito(rand(...lens), M); const dir = X.fib(i, n).applyAxisAngle(UP, .7).add(X.randDir().multiplyScalar(.35)).normalize(); m.position.copy(dir).multiplyScalar(rand(rmin, rmax)); m.quaternion.copy(X.qFrom(V3(0, 0, 1), dir)); m.rotateZ(rand(0, 6)); group.add(m); out.push(m); } return out; }
  // 粗面内质网：绕核层叠、带窗孔的连续片层 + 核糖体
  function makeER(r, n = 5, color = 0x7a9cb4) {
    const key = r.toFixed(2) + '_' + n, gap = .088;
    const geo = cached('er' + key, () => { const R1 = r + n * gap; const f = (x, y, z) => { const l = len(x, y, z), w = X.fbm(x * 2.1, y * 2.1, z * 2.1 + 4, 2) * .05, t = l - r + w, k = Math.floor(t / gap), sheet = Math.abs(t - (k + .5) * gap) - .016; const hole = .40 - X.simplex(x * 3.4 + k * 3, y * 3.4, z * 3.4) * .32 - Math.max(0, z * .5 + .1) * .25; const reg = Math.max(r - l - w, l - R1 + w, -z * .55 - .12 - .25 * X.simplex(x * 1.4, y * 1.4, 2)); return Math.max(sheet, (hole - .22) * .16, reg * .7); };
      return sdfMesh(f, [-R1 - .1, -R1 - .1, -R1 * .75], [R1 + .1, R1 + .1, R1 + .1], .026, { slack: 1.8, project: 1, aoR: .1, aoS: 1.1 }); });
    const g = new THREE.Group(); g.add(mesh(geo, bio(color, { vc: true, bump: [.01, .01, 0, .012], freq: [1.5, 3, 5], mot: [.6, .4], sss: .7, ssc: 0x70b0d0, rough: .45, coat: .25, cut: false })));
    const p = geo.attributes.position, nn = geo.attributes.normal, N = 620;
    g.add(X.inst(cached('ribo', () => new THREE.IcosahedronGeometry(1, 1)), mat(0x3a4a70, { roughness: .6 }), N, (i, d) => { const k = Math.floor(Math.random() * p.count); d.position.set(p.getX(k) + nn.getX(k) * .008, p.getY(k) + nn.getY(k) * .008, p.getZ(k) + nn.getZ(k) * .008); d.scale.setScalar(rand(.011, .017)); }));
    return g;
  }
  // 高尔基体：弯曲堆叠、边缘膨大的扁平囊 + 出芽小泡
  function makeGolgi(s = 1, color = 0xe0a24a) {
    const geo = cached('golgi', () => { const f = (x, y, z) => { let d = 9; const a = Math.atan2(z, x), rr = len(x, z); for (let i = 0; i < 6; i++) { const R = .47 - Math.abs(i - 2) * .05 + .05 * Math.sin(a * 3 + i * 1.7) + .03 * Math.sin(a * 7 - i), yc = -.17 + i * .072 + rr * rr * (.75 - i * .07) + .012 * Math.sin(a * 4 + i + rr * 9); const t = clamp(rr / R, 0, 1), th = .013 + .021 * t * t * t; const dx = Math.max(0, rr - R + .03); d = Math.min(d, len(dx, y - yc) * .82 - th); } return d; };
      const cA = new THREE.Color(0xffffff), cB = new THREE.Color(0xe8b8a0); return sdfMesh(f, [-.62, -.3, -.62], [.62, .55, .62], .019, { slack: 1.6, project: 1, aoR: .09, aoS: 1.2, colorAt: (x, y, z, c) => c.lerpColors(cB, cA, clamp((y + .2) * 2, 0, 1)) }); });
    const g = new THREE.Group(), m = bio(color, { vc: true, bump: [.01, .012, 0, .008], freq: [1.6, 3, 5], mot: [.5, .3], sss: .75, ssc: 0xffa040, rough: .36, coat: .4, cut: false }); g.add(mesh(geo, m));
    g.add(X.inst(sphereGeo(14, 10), m, 30, (i, d) => { const a = rand(0, 6.28), rr = rand(.42, .62); d.position.set(Math.cos(a) * rr, rand(-.12, .4), Math.sin(a) * rr); d.scale.setScalar(rand(.022, .046)); })); g.scale.setScalar(s); return g;
  }
  // 中心体：两个互相垂直的中心粒（9 组三联微管）
  function makeCentrosome(s = 1) {
    const geo = cached('centriole', () => { const parts = []; for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2; for (let j = 0; j < 3; j++) { const rr = .058 + j * .017, an = a + j * .22; parts.push(X.bake(new THREE.CylinderGeometry(.0105, .0105, .24, 7), V3(Math.cos(an) * rr, 0, Math.sin(an) * rr))); } } return X.merge(parts); });
    const g = new THREE.Group(), m = mat(0x9fe8c8, { emissive: 0x2f9f78, emissiveIntensity: .5, roughness: .4 }); const c1 = mesh(geo, m), c2 = mesh(geo, m); c2.rotation.x = Math.PI / 2; c2.position.set(.12, .02, .07);
    g.add(c1, c2, X.inst(sphereGeo(8, 6), mat(0xbff0d8, { roughness: .6 }), 46, (i, d) => { d.position.copy(X.randDir()).multiplyScalar(rand(.12, .22)); d.scale.setScalar(rand(.008, .016)); }), X.glowSprite(0x8ff0c8, .9, .22)); g.scale.setScalar(s); return g;
  }
  // 细胞质小颗粒
  function cytoDots(n, r0, r1, color, size = .03) { return X.inst(cached('ribo', () => new THREE.IcosahedronGeometry(1, 1)), mat(color, { roughness: .45 }), n, (i, d) => { d.position.copy(X.randDir()).multiplyScalar(rand(r0, r1)); d.scale.setScalar(size * rand(.6, 1.25)); }); }
  // 膜泡：半透的壁 + 致密核心
  const vesicleMat = (c, core, o = {}) => bio(c, { bump: [.04, .03, 0, .02], freq: [.6, 1.2, 1.8], nuc: [[0, 0, 0, .62]], nucC: core, nucA: .9, abs: .6, rough: .28, coat: .6, sss: .7, rimStr: .8, cut: false, ...o });
  function vesicles(n, place, c, core, size, o) { return X.inst(sphereGeo(16, 12), vesicleMat(c, core, o), n, (i, d) => { place(d.position, i); d.scale.setScalar(rand(...size)); }); }
  const inShell = (r0, r1) => p => p.copy(X.randDir()).multiplyScalar(rand(r0, r1));
  // 微绒毛（顶端圆钝，根部略粗）
  const mvGeo = (h = .3, r = .024) => cached('mv' + h + r, () => new THREE.LatheGeometry([[r * 1.35, 0], [r * 1.05, h * .12], [r, h * .5], [r, h * .9], [r * .75, h * .97], [.0001, h]].map(([x, y]) => new THREE.Vector2(x, y)), 7));

  // 有丝分裂零件：配色取自免疫荧光惯例——DNA 蓝紫、微管绿、收缩环橙红
  function addMitosisParts(inner, parts, bodyColor) {
    const chromos = new THREE.Group(); chromos.visible = false; parts.chromos = chromos;
    const geo = cached('chromatid', () => primMesh(chain(smoothPts([V3(0, -.23, 0), V3(.03, -.12, .012), V3(0, -.01, 0), V3(.03, .11, -.012), V3(-.012, .23, 0)], 12), t => .062 * (1 - .4 * Math.exp(-((t - .48) ** 2) / .006))), { cell: .016, k: .05, disp: (x, y, z) => .011 * Math.sin(y * 105 + Math.atan2(z, x)) + .008 * X.simplex(x * 22, y * 22, z * 22), dispMax: .02, pad: .06, aoR: .05 }));
    const cols = [0x6f7dff, 0x8a6cff, 0x5c93ff, 0xa06cf0, 0x5fa8ff, 0x7a74ff], km = mat(0xffd48a, { emissive: 0xffa030, emissiveIntensity: .8 });
    for (let i = 0; i < 6; i++) { const pair = new THREE.Group(), cm = bio(cols[i], { vc: true, bump: [.012, .02, 0, .01], freq: [2, 4.5, 6], cav: .9, sss: .8, rough: .4, coat: .3, emissive: cols[i], emI: .16, cut: false });
      for (let j = 0; j < 2; j++) { const s = mesh(geo, cm); s.position.x = (j ? 1 : -1) * .052; s.rotation.set(0, j ? 0 : Math.PI, (j ? -1 : 1) * .1); const k = mesh(sphereGeo(12, 8), km); k.scale.set(.02, .032, .032); k.position.set(.03, -.01, 0); s.add(k); pair.add(s); }
      pair.position.set(rand(-.5, .5), rand(-.5, .5), rand(-.5, .5)); pair.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3)); pair.scale.setScalar(.001); chromos.add(pair); }
    parts.centrosomes = [0, 1].map(() => { const c = makeCentrosome(1.2); c.position.y = .9; return c; });
    const sg = cached('spindle', () => { const T = []; for (let i = 0; i < 46; i++) { const a = i * 2.4, rr = Math.sqrt((i + .5) / 46) * .5, eq = V3(0, Math.cos(a) * rr * 2, Math.sin(a) * rr * 1.2); for (const s of [-1, 1]) { const P0 = V3(s * 1.6, 0, 0), mid = P0.clone().lerp(eq, .5); mid.y *= 1.35; mid.z *= 1.35; T.push(X.taperTube([P0, mid, eq], () => .0085, 14, 4)); } }
      for (const s of [-1, 1]) for (let i = 0; i < 26; i++) { const d = X.fib(i, 26); if (d.x * s < -.2) d.x *= -1; T.push(X.taperTube(X.walk(V3(s * 1.6, 0, 0), d, rand(.3, .65), 4, .25), t => .008 * (1 - t * .5), 8, 4)); } return X.merge(T); });
    const spindle = mesh(sg, mat(0x8ff0a8, { emissive: 0x2fbf60, emissiveIntensity: .55, roughness: .5 })); spindle.visible = false; parts.spindle = spindle;
    const pinch = mesh(new THREE.TorusGeometry(1.32, .05, 14, 120), bio(0xf07a48, { bump: [.02, 0, .02, .02], freq: [1, 3, 5], emissive: 0xa03010, emI: .4, cut: false })); pinch.rotation.y = Math.PI / 2; pinch.visible = false; parts.pinch = pinch;
    parts.daughterNuclei = [0, 1].map(() => { const n = makeNucleus(.5); n.visible = false; return n; });
    parts.daughters = [0, 1].map(() => { const d = shell(X.cellGeo(5, 2, .04), bodyColor, { wob: .012, film: [.2, .92, 1.7], gran: [.3, .8, .14], granC: 0xffffff }); const q = new THREE.Group(); scatterMitos(q, 5, .66, .78, [.18, .26]); q.children.forEach(m => m.scale.setScalar(.62)); q.add(vesicles(46, inShell(.5, .84), 0xe8dcc8, 0xa88868, [.018, .04])); d.add(q); d.scale.set(1.5, 1.1, 1.5); d.visible = false; return d; });
    inner.add(chromos, ...parts.centrosomes, spindle, pinch, ...parts.daughters, ...parts.daughterNuclei);
  }

  // 神经元：胞体、树突、轴丘是一整张连续曲面（SDF 变径胶囊的光滑并集）
  function neuronParts(cfg) {
    const { somaR = .95, nDend = 5, reach = 1, seed = 1, spines = true, cell = .062, axon = 0 } = cfg; const r = X.rng(seed), S = somaR;
    const roots = [V3(0, .3, -1).normalize()]; // 顶树突
    for (let i = 0; i < nDend - 1; i++) { const a = (i + r() * .5) / (nDend - 1) * Math.PI * 1.5 + Math.PI * .75 - Math.PI * .5; const d = V3(Math.sin(a), (r() - .55) * .7, Math.cos(a) * .8); if (d.z > .55) d.z *= -.4; roots.push(d.normalize()); }
    const hill = V3(0, -.12, 1).normalize(), prims = [{ a: V3(0, 0, .05), ra: S * .82, k: .3 }, { a: V3(0, .05, -S * .42), ra: S * .55, k: .4 }], sp = [];
    const grow = (start, dir, L, r0, depth) => { const pts = smoothPts(X.walk(start, dir, L, 6, .5, r), 14), end = pts[pts.length - 1], rf = t => Math.max(cell * .82, lerp(r0, r0 * .52, t)) * (1 + .1 * Math.sin(t * 17 + r0 * 60)); prims.push(...chain(pts, rf, { k: .09 }));
      if (spines) for (let s = 0; s < L * 13; s++) { const t = .08 + r() * .92, i = Math.min(pts.length - 2, Math.floor(t * (pts.length - 1))), p = pts[i].clone().lerp(pts[i + 1], r()), n = X.randDir(r), ax = pts[i + 1].clone().sub(pts[i]).normalize(); n.addScaledVector(ax, -n.dot(ax)).normalize(); sp.push({ p: p.addScaledVector(n, rf(t) * .92), n }); }
      if (depth > 0) { const d2 = end.clone().sub(pts[pts.length - 3]).normalize(), side = X.randDir(r); side.addScaledVector(d2, -side.dot(d2)).normalize(); for (const q of [-1, 1]) grow(end, d2.clone().addScaledVector(side, q * (.45 + r() * .4)).normalize(), L * (.55 + r() * .25), r0 * .52, depth - 1); } };
    roots.forEach((dir, i) => { const w = i ? .2 : .27; prims.push({ a: dir.clone().multiplyScalar(S * .35), b: dir.clone().multiplyScalar(S * 1.45), ra: S * (i ? .42 : .52), rb: S * w, k: .32 }); grow(dir.clone().multiplyScalar(S * 1.4), dir, (i ? 1.8 : 2.5) * reach, S * w, cfg.depth ?? 2); });
    prims.push({ a: hill.clone().multiplyScalar(S * .4), b: hill.clone().multiplyScalar(S * 1.6), ra: S * .4, rb: S * .1, k: .3 });
    if (axon) prims.push(...chain(smoothPts(X.walk(hill.clone().multiplyScalar(S * 1.55), hill, axon, 6, .25, r), 16), () => Math.max(cell * .85, S * .095), { k: .06 }));
    const geo = primMesh(prims, { cell, k: .3, aoR: .35, aoS: .9, disp: (x, y, z) => .018 * X.simplex(x * 3, y * 3, z * 3), dispMax: .02 });
    return { geo, spines: sp, hill, somaR };
  }
  const neuronMat = (c = 0x3f7fd0, o = {}) => bio(c, { vc: true, bump: [.05, .02, 0, .016], freq: [.6, 1.6, 2.6, 1.6], mot: [.25, .5], sss: .8, rough: .36, coat: .35, rimStr: .8, nuc: [[0, .02, .06, .5]], nucC: 0x24206a, nucA: .75, abs: 1.1, gran: [.5, 1.05, .09], granC: 0xa8d8ff, ...o });
  function spineMesh(list, material) {
    const geo = cached('spine', () => new THREE.LatheGeometry([[.017, -.01], [.011, .03], [.012, .055], [.03, .072], [.036, .092], [.026, .112], [.0001, .118]].map(([x, y]) => new THREE.Vector2(x, y)), 8));
    return X.inst(geo, material, list.length, (i, d) => { d.position.copy(list[i].p); d.quaternion.copy(X.qFrom(UP, list[i].n)); const s = rand(.7, 1.35); d.scale.set(s, s * rand(.8, 1.3), s); });
  }
  // 蛋白质：分子表面（原子球链的光滑并集），不同结构域有色差
  function proteinGeo(seed, size = .5, tint = 0xb0c8ff) {
    return cached('prot' + seed, () => { const r = X.rng(seed), prims = [], doms = 2 + Math.floor(r() * 2), cw = new THREE.Color(0xffffff), ct = new THREE.Color(tint);
      for (let d = 0; d < doms; d++) { const c0 = X.randDir(r).multiplyScalar(size * .42 * (d ? 1 : .25)); let p = c0.clone(); const cl = cw.clone().lerp(ct, d / Math.max(1, doms - 1)); for (let i = 0; i < 26; i++) { p.add(X.randDir(r).multiplyScalar(size * .24)); p.lerp(c0, .16); prims.push({ a: p.clone(), ra: size * (.13 + r() * .07), c: cl.getHex(), k: .05 }); } }
      const g = primMesh(prims, { cell: size * .062, k: .06, aoR: size * .3, aoS: 1.2, pad: .1 }); g.center(); return g; });
  }
  const protMat = (c, em = .35, o = {}) => bio(c, { vc: true, bump: [.02, .02, 0, .02], freq: [1, 2.2, 3], sss: .8, rough: .38, coat: .35, rimStr: .9, emissive: c, emI: em, cut: false, ...o });

  /* ================================================================
     玩家细胞
     ================================================================ */
  function buildPlayer(id, stageIdx) {
    const group = new THREE.Group(); const parts = {}; const P = { group, parts, speed: 9, r: 1.3, locked: false, update: () => {} };
    const inner = new THREE.Group(); group.add(inner); inner.position.y = 1.2; P.inner = inner;

    /* ---------- 红细胞 ---------- */
    if (id === 'rbc') {
      const matured = stageIdx >= 2;
      // 晚幼红细胞：球形、偏位的致密核、正在大量合成血红蛋白
      const sphere = shell(cached('ebl', () => X.starGeo(84, d => 1.24 + .05 * X.fbm(d.x * 1.8, d.y * 1.8, d.z * 1.8, 3))), 0xd8485a, { wob: .014, film: [.13, .9, 1.8], gran: [.15, .8, .12], granC: 0xff9a8a, rim: 0xffb0a0 }); parts.sphere = sphere;
      const nucleus = makeNucleus(.6, 0x6a3a90, {}, { dense: true, nucleolus: .22 }); nucleus.position.set(.18, .05, .1); parts.nucleus = nucleus;
      parts.organelles = scatterMitos(sphere, 6, .82, .92, [.2, .32]);
      const ribos = cytoDots(300, .68, 1.12, 0x5a2a9a, .019); parts.organelles.push(ribos); sphere.add(ribos);
      const hb = cytoDots(170, .66, 1.14, 0xe83a3a, .028); parts.organelles.push(hb); sphere.add(hb); // 血红蛋白
      const gol = makeGolgi(.5); gol.position.set(-.72, .15, .35); gol.rotation.z = 1.2; sphere.add(gol); parts.organelles.push(gol);
      sphere.add(nucleus);
      // 成熟红细胞：Evans–Fung 双凹圆盘，带轻微的弹性弯曲
      const discMat = bio(0xa51d24, { bump: [.04, .006, 0, .005], freq: [.4, 1.5, 2.2], mot: [.35, .35], cav: .4, sss: .95, back: 1, ssc: 0xff3a24, rough: .38, coat: .3, rim: 0xff8a78, rimStr: .7, rimPow: 2.6, cut: false });
      const disc = new THREE.Group(), dg = cached('rbcHi', () => { const g = X.rbcGeo().clone(), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, p.getY(i) + .05 * x * x - .035 * z * z + .02 * X.fbm(x * 1.5, 0, z * 1.5, 2)); } return X.smoothNormals(g); });
      const dm = mesh(dg, discMat); dm.scale.setScalar(1.5); disc.add(dm); disc.rotation.x = .5; parts.disc = disc; P.discMat = discMat; inner.add(sphere, disc);
      if (matured) { sphere.visible = false; disc.visible = true; } else { disc.visible = false; disc.scale.setScalar(.001); }
      const c0 = new THREE.Color(0x5a1428), c1 = new THREE.Color(0xc2201f), s0 = new THREE.Color(0x8a2050), s1 = new THREE.Color(0xff4a28);
      P.setOxy = f => { discMat.color.lerpColors(c0, c1, f); discMat.userData.u.uSSC.value.lerpColors(s0, s1, f); };
      P.setOxy(stageIdx === 3 ? 1 : matured ? .35 : .7);
      P.update = (t, dt) => { disc.rotation.y += dt * .6; disc.rotation.x = .5 + Math.sin(t * 1.3) * .15; disc.rotation.z = Math.sin(t * .9) * .1; sphere.rotation.y += dt * .35; };
    }

    /* ---------- 中性粒细胞 ---------- */
    else if (id === 'neutrophil') {
      // 表面布满褶皱与微绒毛
      const memb = shell(cached('neuM', () => X.starGeo(150, d => { const w = X.fbm(d.x * 1.6 + 3, d.y * 1.6, d.z * 1.6, 2) * .5; return 1.33 + .1 * X.fbm(d.x * 1.8, d.y * 1.8, d.z * 1.8, 3) + .1 * Math.pow(X.ridged(d.x * 3.6 + w, d.y * 3.6 + w, d.z * 3.6), 5); })), 0xb9a8e0, { wob: .02, film: [.12, .92, 1.7], rim: 0xe6d8ff, ssc: 0xa080ff }); parts.membrane = memb;
      const mv = X.inst(mvGeo(.075, .009), bio(0xb8a8dc, { cut: false, rimStr: .5 }), 620, (i, d) => { const dir = X.fib(i, 620); d.position.copy(dir).multiplyScalar(1.33); d.quaternion.copy(X.qFrom(UP, dir)); d.rotateX(rand(-.4, .4)); d.scale.y = rand(.6, 1.4); }); memb.add(mv);
      // 分叶核：3~4 叶，由细染色质丝相连
      const ng = cached('neuN', () => { const L = [[-1.25, .08], [-.42, .24], [.4, -.1], [1.2, .14]].map(([a, y]) => V3(Math.sin(a) * .58, y, Math.cos(a) * .58 - .15)), pr = []; L.forEach((c, i) => { const t = V3(Math.cos([-1.25, -.42, .4, 1.2][i]), .3, 0).multiplyScalar(.11); pr.push({ a: c.clone().sub(t), b: c.clone().add(t), ra: .27, rb: .3, k: .1 }); if (i) pr.push(...chain(smoothPts([L[i - 1], L[i - 1].clone().lerp(c, .5).multiplyScalar(1.1), c], 6), () => .06, { k: .1 })); }); return primMesh(pr, { cell: .032, k: .1, disp: (x, y, z) => .022 * X.simplex(x * 5, y * 5, z * 5), dispMax: .03, aoR: .2 }); });
      const nuc = mesh(ng, bio(0x74489e, { vc: true, bump: [.03, .05, 0, .02], freq: [1.2, 2.2, 3.5], cav: .9, sss: .7, rough: .42, coat: .35, rimStr: .7, cut: false })); parts.nucleus = nuc;
      // 三类颗粒：嗜天青（初级）、特异（次级）、明胶酶（三级）
      const gr = new THREE.Group();
      gr.add(vesicles(90, inShell(.7, 1.18), 0xa060d8, 0x4a1a80, [.055, .08]), vesicles(220, inShell(.62, 1.2), 0xe8a0c0, 0xa04878, [.032, .048]), vesicles(120, inShell(.7, 1.22), 0xf0e0c8, 0xb08858, [.02, .03]));
      scatterMitos(gr, 4, .95, 1.02, [.2, .26]); const gol = makeGolgi(.55, 0xd89a6a); gol.position.set(0, -.1, .5); gr.add(gol);
      const cs = makeCentrosome(.8); cs.position.set(0, .12, .28); gr.add(cs);
      inner.add(nuc, gr, memb);
      P.update = (t, dt) => { nuc.rotation.y += dt * .3; gr.rotation.y -= dt * .18; memb.scale.set(1 + Math.sin(t * 1.6) * .03, 1 + Math.cos(t * 1.9) * .03, 1 + Math.sin(t * 1.4) * .03); };
    }

    /* ---------- 神经元（锥体细胞） ---------- */
    else if (id === 'neuron') {
      const N = cached('pn', () => neuronParts({ somaR: .95, nDend: 6, seed: 7, reach: 1.05 }));
      const somaMat = neuronMat(0x4a93d8, { emissive: 0x1a4a9a, emI: .3, rim: 0xb8e4ff, cut: false }); const soma = mesh(N.geo, somaMat); parts.soma = soma;
      const sm = bio(0x7ab8ee, { bump: [.02, 0, 0, .01], emissive: 0x1a4a9a, emI: .3, rim: 0xc8ecff, cut: false }); parts.dendrites = spineMesh(N.spines, sm);
      const hillEnd = N.hill.clone().multiplyScalar(N.somaR * 1.55), axPts = X.walk(hillEnd, N.hill, 1.5, 5, .12, X.rng(5)); const axon = new THREE.Group(); parts.hillock = axon; const tip = axPts[axPts.length - 1];
      axon.add(mesh(X.taperTube(axPts, t => lerp(.105, .08, t), 40, 12), somaMat));
      if (stageIdx < 3) { // 生长锥：扁平掌状片足 + 丝状伪足
        const fan = cached('gcone', () => { const pr = [{ a: V3(0, 0, 0), b: V3(0, 0, .22), ra: .09, rb: .17, k: .15 }]; for (let i = 0; i < 9; i++) { const a = (i / 8 - .5) * 2.3, d = V3(Math.sin(a), 0, Math.cos(a) + .12).normalize(), p0 = d.clone().multiplyScalar(.12), p1 = d.clone().multiplyScalar(.42); pr.push({ a: p0, b: p1, ra: .1, rb: .055, k: .12 }); pr.push(...chain(smoothPts(X.walk(p1, d, .35 + (i % 3) * .14, 3, .25, X.rng(i + 3)), 6), t => lerp(.034, .021, t), { k: .03 })); } return primMesh(pr, { cell: .022, k: .12, aoR: .08 }); });
        const gm = bio(0x7fd4e8, { vc: true, bump: [.02, 0, .02, .02], freq: [1.4, 2.2, 4], sss: .9, emissive: 0x2f9fc8, emI: .55, rimStr: 1, cut: false }); const cone = mesh(fan, gm); cone.position.copy(tip); cone.quaternion.copy(X.qFrom(V3(0, 0, 1), tip.clone().sub(axPts[axPts.length - 2]).normalize())); cone.scale.set(1.15, .55, 1.15); axon.add(cone);
      } else { const cv = new THREE.CatmullRomCurve3(axPts); [.3, .78].forEach(t => { const s = mesh(myelinGeo(), myelinMat()); s.position.copy(cv.getPointAt(t)); s.quaternion.copy(X.qFrom(UP, cv.getTangentAt(t))); s.scale.set(.17, .3, .17); axon.add(s); }); }
      inner.add(soma, parts.dendrites, axon);
      P.update = t => { somaMat.emissiveIntensity = .3 + Math.sin(t * 2.4) * .14; sm.emissiveIntensity = .3 + Math.sin(t * 2.4 - .6) * .14; };
    }

    /* ---------- 上皮细胞（小肠吸收细胞） ---------- */
    else if (id === 'epithelial') {
      const round = stageIdx === 2; // 分裂期细胞变圆
      const org = new THREE.Group(); parts.organelles = org; const villi = new THREE.Group(); parts.villi = villi;
      const mvM = bio(0xf0c080, { bump: [.01, 0, 0, .01], freq: [2, 3, 6], sss: .9, ssc: 0xffa050, rough: .4, rimStr: .7, cut: false }); let body, nucleus;
      if (!round) {
        const HR = .95, HH = 1.2, RR = .2; // 圆角六棱柱，侧壁略微起伏（与邻细胞的指状交错）
        const hex = (px, py, pz) => { const hr = HR - RR, hh = HH - RR; let x = Math.abs(px), y = Math.abs(pz); const z = Math.abs(py), dd = 2 * Math.min(-.8660254 * x + .5 * y, 0); x += dd * .8660254; y -= dd * .5; const cx = clamp(x, -.57735 * hr, .57735 * hr), dx = len(x - cx, y - hr) * Math.sign(y - hr), dy = z - hh; return Math.min(Math.max(dx, dy), 0) + len(Math.max(dx, 0), Math.max(dy, 0)) - RR; };
        body = shell(cached('hexB', () => sdfMesh((x, y, z) => hex(x, y, z) - .03 * X.fbm(x * 1.6, y * 1.6, z * 1.6, 3) - (y < .8 ? .014 * Math.sin(y * 17 + X.simplex(x * 2, y, z * 2) * 2) : 0), [-1.3, -1.45, -1.3], [1.3, 1.45, 1.3], .055)), 0xe59a50, { film: [.2, .9, 1.7], rim: 0xffdcae, ssc: 0xff9040, bump: [.05, .03, 0, .02] });
        // 刷状缘：密集微绒毛 + 顶端糖萼
        const pts = [], st = .05; for (let j = -20; j <= 20; j++) for (let i = -20; i <= 20; i++) { const px = (i + (j & 1) * .5) * st + rand(-.007, .007), pz = j * st * .866 + rand(-.007, .007); if ([0, 60, 120].every(a => Math.abs(px * Math.cos(a * Math.PI / 180 + Math.PI / 2) + pz * Math.sin(a * Math.PI / 180 + Math.PI / 2)) < HR - .1)) pts.push([px, pz]); }
        villi.add(X.inst(mvGeo(.34, .0185), mvM, pts.length, (i, d) => { d.position.set(pts[i][0], HH - .01, pts[i][1]); d.rotation.set(rand(-.05, .05), rand(0, 6), rand(-.05, .05)); d.scale.y = rand(.88, 1.1); return X.simplex(pts[i][0] * 2, 0, pts[i][1] * 2) > .2 ? 0xffffff : 0xffeedd; }));
        villi.add(X.inst(cached('ribo', () => new THREE.IcosahedronGeometry(1, 1)), mat(0xffe8c0, { roughness: .8 }), pts.length, (i, d) => { d.position.set(pts[i][0] + rand(-.01, .01), HH + .345 + rand(-.02, .03), pts[i][1]); d.scale.setScalar(rand(.006, .013)); }));
        // 顶端连接复合体：紧密连接带 + 下方的桥粒
        const hx = (r, y) => [...Array(7)].map((_, i) => V3(Math.cos(i * Math.PI / 3 + Math.PI / 6 * 0) * r, y, Math.sin(i * Math.PI / 3) * r)); const tjg = cached('tjP', () => { const pr = []; for (const [y, r] of [[HH - .26, .021], [HH - .32, .016], [HH - .37, .013]]) { const p = hx(1.07, y); for (let i = 0; i < 6; i++) pr.push({ a: p[i], b: p[i + 1], ra: r, k: .02 }); } return primMesh(pr, { cell: .017, k: .02, disp: (x, y, z) => .006 * Math.sin(x * 60 + z * 47), dispMax: .008 }); });
        villi.add(mesh(tjg, bio(0xffd070, { vc: true, emissive: 0xd07a10, emI: .5, bump: [0, 0, 0, .01], freq: [2, 2, 6], cut: false })));
        villi.add(X.inst(sphereGeo(10, 8), mat(0xc85a3a, { roughness: .5 }), 42, (i, d) => { const f = i % 6, a = f * Math.PI / 3 + Math.PI / 6, u = rand(-.42, .42); d.position.set(Math.cos(a) * .945 - Math.sin(a) * u, rand(-.9, .7), Math.sin(a) * .945 + Math.cos(a) * u); d.lookAt(d.position.x * 2, d.position.y, d.position.z * 2); d.scale.set(.045, .035, .014); }));
        nucleus = makeNucleus(.5, 0x9660b4); nucleus.scale.set(1, 1.4, 1); nucleus.position.y = -.42;
        const M = mitoMat(); for (let i = 0; i < 11; i++) { const m = makeMito(rand(.26, .42), M), a = i * 2.4, rr = rand(.56, .7); m.position.set(Math.cos(a) * rr, -1 + i * .16, Math.sin(a) * rr); m.lookAt(m.position.x * 4, m.position.y, m.position.z * 4); m.rotateZ(rand(-.35, .35)); org.add(m); }
        const gol = makeGolgi(.72); gol.position.set(.02, .42, .05); org.add(gol); const er = makeER(.54, 2); er.scale.set(1, 1.35, 1); er.rotation.y = 1.9; er.position.y = -.42; org.add(er);
        org.add(vesicles(46, p => p.set(rand(-.6, .6), rand(.55, 1.02), rand(-.6, .6)), 0xf4e0b0, 0xd09a50, [.03, .07]));
        org.add(X.inst(new THREE.CylinderGeometry(.006, .006, .5, 5), mat(0xd8a060, { roughness: .6 }), 190, (i, d) => { d.position.set(rand(-.62, .62), rand(.98, 1.1), rand(-.62, .62)); d.rotation.set(Math.PI / 2 + rand(-.15, .15), 0, rand(0, 6)); })); // 终末网
      } else {
        body = shell(cached('epiR', () => X.starGeo(96, d => 1.3 + .05 * X.fbm(d.x * 1.8, d.y * 1.8, d.z * 1.8, 3))), 0xe59a50, { film: [.1, .85, 1.8], rim: 0xffdcae, ssc: 0xff9040, wob: .012 }); body.scale.set(1.15, .85, 1.15); nucleus = makeNucleus(.62, 0x9660b4);
        villi.add(X.inst(mvGeo(.34, .0185), mvM, 240, (i, d) => { const a = i * 2.4, rr = Math.sqrt((i + .5) / 240) * 1.1, y = Math.sqrt(Math.max(0, 1 - (rr / 1.5) ** 2)) * 1.09; d.position.set(Math.cos(a) * rr, y - .03, Math.sin(a) * rr); d.lookAt(d.position.clone().multiplyScalar(3)); d.rotateX(Math.PI / 2 + rand(-.15, .15)); d.scale.setScalar(rand(.45, .7)); }));
        scatterMitos(org, 9, .95, 1.08, [.25, .38]); org.children.forEach(m => m.position.y *= .8); org.add(vesicles(60, p => { p.copy(X.randDir()).multiplyScalar(rand(.75, 1.12)); p.y *= .8; }, 0xf4e0b0, 0xd09a50, [.025, .06])); // 分裂期高尔基体已碎裂成小泡
      }
      body.userData.op0 = 1; parts.body = body; parts.nucleus = nucleus; addMitosisParts(inner, parts, 0xe59a50); inner.add(body, nucleus, org, villi);
      P.update = (t, dt) => { if (round) { nucleus.rotation.y += dt * .3; org.rotation.y += dt * .1; } };
    }

    /* ---------- 肌细胞（骨骼肌纤维） ---------- */
    else if (id === 'muscle') {
      const L = 4.2, open = stageIdx >= 2, fiberG = new THREE.Group(); parts.fiberG = fiberG;
      const fo = { film: [.2, .9, 1.7], rim: 0xffb4a8, ssc: 0xff4a3a, bump: [.05, .02, .02, .02], freq: [.6, 1.4, 2.4] }; let fiber;
      if (open) { // 剖开的肌膜：露出成束的肌原纤维
        const f = (x, y, z) => { const r = len(y, z), a = Math.atan2(y, z), e = .55 + .22 * Math.sin(a * 2 + 1) + .16 * X.simplex(y * 1.6, z * 1.6, 3); return Math.max(Math.abs(r - .87 - .025 * X.fbm(x * 1.4, y * 1.4, z * 1.4, 2) - Math.max(0, x - e + .5) * .12) - .024, (x - e) * .8, -x - 2.45); };
        fiber = mesh(cached('sarcolemma', () => sdfMesh(f, [-2.6, -1.15, -1.15], [1.3, 1.15, 1.15], .042, { slack: 1.6, aoR: .1 })), bio(0xc4525a, { vc: true, bump: [.05, .02, .02, .02], freq: [.7, 1.4, 2.6], film: [.5, .95, 1.4], depthWrite: true, side: THREE.DoubleSide, ssc: 0xff5040, sss: .8, rim: 0xffb4a8, rimStr: .8, coat: .4, rough: .34, cut: false })); fiber.renderOrder = 6;
      } else { fiber = shell(cached('fiberC', () => { const g = X.bumpy(new THREE.CapsuleGeometry(.85, L, 24, 72), .025, 1.6); g.rotateZ(Math.PI / 2); return g; }), 0xc8505a, fo); }
      parts.fiber = fiber; fiberG.add(fiber); parts.striations = new THREE.Group(); fiberG.add(parts.striations);
      // 边缘扁平的多个细胞核
      parts.nuclei = []; const nm = bio(0x84529e, { bump: [.025, .018, 0, .006], freq: [1, 2, 4], cav: .85, sss: .7, coat: .35, rimStr: .6, cut: false });
      for (let i = 0; i < 6; i++) { const n = mesh(cached('mnuc' + i, () => bumpy(new THREE.SphereGeometry(.28, 28, 20), .025, 4, i)), nm), a = open ? i * 2.4 + 1 : rand(0, 6.28), rr = open ? .93 : .74; n.scale.set(1.6, .42, .85); n.rotation.x = Math.PI / 2 - a; n.position.set(open ? -2.2 + i * .48 : -1.9 + i * .78, Math.sin(a) * rr, Math.cos(a) * rr); parts.nuclei.push(n); fiberG.add(n); }
      // 肌节（QTE 里逐步出现）：Z 盘 · 粗肌丝（肌球蛋白头）· 细肌丝（肌动蛋白双螺旋）
      const sarc = new THREE.Group(); parts.sarcomere = sarc; parts.zdiscs = []; parts.thick = []; parts.thin = [];
      const thickGeo = cached('thick', () => { const pr = [{ a: V3(0, -.21, 0), b: V3(0, .21, 0), ra: .021, k: .01 }]; for (let k = 0; k < 24; k++) { const s = k < 12 ? -1 : 1, y = s * (.05 + (k % 12) * .0135), a = k * 2.1, d = V3(Math.cos(a), 0, Math.sin(a)); pr.push({ a: d.clone().multiplyScalar(.02).setY(y), b: d.clone().multiplyScalar(.043).setY(y + s * .012), ra: .006, rb: .0125, k: .006 }); } return primMesh(pr, { cell: .0075, k: .01, pad: .03 }); });
      const thinGeo = cached('thin', () => { const ps = []; for (let k = 0; k < 16; k++) for (const o of [0, Math.PI]) { const a = k * .62 + o; ps.push(X.bake(new THREE.SphereGeometry(.0135, 8, 6), V3(Math.cos(a) * .0125, -.18 + k * .024, Math.sin(a) * .0125))); } return X.merge(ps); });
      const zm = bio(0x8a4a9a, { bump: [.01, .03, .03, .01], freq: [1, 2.2, 4], cav: 1, emissive: 0x401a50, emI: .4, cut: false }), thm = bio(0xb03a4a, { vc: true, bump: [0, 0, 0, .004], sss: .8, rimStr: .5, cut: false }), tnm = bio(0xf0b48a, { bump: [0, 0, 0, .003], sss: .8, rimStr: .5, cut: false });
      for (let i = 0; i < 6; i++) { const z = mesh(cached('zd', () => X.bake(bumpy(new THREE.CylinderGeometry(.62, .62, .035, 48, 2), .015, 5), null, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)))), zm); z.position.x = -1.75 + i * .7; z.scale.setScalar(.001); parts.zdiscs.push(z); sarc.add(z); }
      for (let s = 0; s < 5; s++) for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2, th = mesh(thickGeo, thm); th.rotation.z = Math.PI / 2; th.position.set(-1.4 + s * .7, Math.sin(a) * .35, Math.cos(a) * .35); th.scale.setScalar(.001); parts.thick.push(th); sarc.add(th);
        for (const side of [-1, 1]) { const tn = mesh(thinGeo, tnm); tn.rotation.z = Math.PI / 2; tn.position.set(-1.4 + s * .7 + side * .24, Math.sin(a + .5) * .38, Math.cos(a + .5) * .38); tn.scale.setScalar(.001); parts.thin.push(tn); sarc.add(tn); } }
      fiberG.add(sarc);
      // 肌原纤维束：每根都有连续的横纹；露出的部分裹着肌质网
      const myof = new THREE.Group(); parts.myofibrils = myof;
      const mfm = bio(0xe8988c, { stripe: [1.72, .85, .012, 0], stripeC: 0x7a2430, bump: [.015, 0, .012, .012], freq: [1, 3.4, 5], cav: .5, sss: .8, ssc: 0xff5a40, rough: .42, coat: .3, rimStr: .5, cut: false });
      const slots = [[0, 0]]; for (let q = 1; q <= 2; q++) for (let k = 0; k < 6 * q; k++) { const a = k / (6 * q) * Math.PI * 2 + (q === 2 ? .26 : 0); slots.push([Math.cos(a) * .315 * q, Math.sin(a) * .315 * q]); }
      slots.forEach(([y, z], i) => { const x1 = open ? 2.55 - (i % 5) * .13 - (i > 6 ? .25 + (i % 3) * .3 : 0) : 2.1, g = cached('mf' + (open ? 'o' + i : 'c'), () => { const l = x1 + 2.3, c = new THREE.CylinderGeometry(.143, .143, l, 20, 40).rotateZ(Math.PI / 2).translate(x1 - l / 2, 0, 0), p = c.attributes.position; for (let k = 0; k < p.count; k++) { const s = 1 + .045 * Math.cos(p.getX(k) * 1.72 * Math.PI * 2); p.setY(k, p.getY(k) * s); p.setZ(k, p.getZ(k) * s); } return X.smoothNormals(c); }); const m = mesh(g, mfm); m.position.set(0, y, z); myof.add(m); });
      if (open) { // 肌质网（蓝）+ 横小管（金）
        const srg = cached('sr', () => { const pr = [], T = []; for (let i = 7; i < 19; i++) { const [cy, cz] = slots[i], x1 = 2.55 - (i % 5) * .13 - (.25 + (i % 3) * .3); if (i % 3 === 1) continue; const R = .165, at = (x, a) => V3(x, cy + Math.sin(a) * R, cz + Math.cos(a) * R), a0 = Math.atan2(cy, cz);
          for (let s = 0; s < 3; s++) { const xs = .75 + s * .2907 * 1 - .02; if (xs + .27 > x1) break; for (let k = -2; k <= 2; k++) { const a = a0 + k * .55; pr.push(...chain(smoothPts([at(xs, a), at(xs + .09, a + .16), at(xs + .19, a - .1), at(xs + .27, a)], 5), () => .0165, { k: .02 })); if (k < 2) { pr.push(...chain(smoothPts([at(xs, a), at(xs, a + .28), at(xs, a + .55)], 3), () => .024, { k: .02 })); pr.push(...chain([at(xs + .14, a), at(xs + .14, a + .55)], () => .0135, { k: .02 })); } }
            T.push(...chain(smoothPts([-1.3, -.6, 0, .6, 1.3].map(q => V3(xs - .025, cy + Math.sin(a0 + q) * (R + .02), cz + Math.cos(a0 + q) * (R + .02))), 8), () => .0135, { k: .01 })); } }
          return [primMesh(pr, { cell: .0145, k: .02, pad: .05, aoR: .04 }), primMesh(T, { cell: .013, k: .01, pad: .05 })]; });
        myof.add(mesh(srg[0], bio(0x8fb4bc, { vc: true, bump: [0, 0, 0, .006], sss: .9, rimStr: .7, coat: .4, cut: false })), mesh(srg[1], bio(0xf0c860, { vc: true, bump: [0, 0, 0, .004], sss: .8, coat: .4, cut: false })));
      }
      const M = mitoMat(); for (let i = 0; i < 12; i++) { const m = makeMito(rand(.25, .4), M), a = i * 2.4, rr = .735; m.position.set(-2 + i * (open ? .27 : .34), Math.sin(a) * rr, Math.cos(a) * rr); m.quaternion.copy(X.qFrom(V3(0, 0, 1), V3(0, Math.sin(a), Math.cos(a)))); m.rotateZ(Math.PI / 2); m.scale.setScalar(.8); myof.add(m); }
      fiberG.add(myof); inner.add(fiberG);
      // 阶段 0：成肌细胞（很小），随融合长大
      P.r = 1.6; P.growth = stageIdx === 0 ? 0 : 1;
      P.setGrowth = f => { P.growth = f; fiberG.scale.set(.32 + f * .68, .55 + f * .45, .55 + f * .45); parts.nuclei.forEach((n, i) => n.visible = i < 1 + Math.floor(f * 5.99)); myof.visible = f > .5; };
      P.setGrowth(P.growth);
      if (stageIdx >= 2) { sarc.visible = false; parts.zdiscs.concat(parts.thick, parts.thin).forEach(o => o.scale.setScalar(1)); }
      if (stageIdx < 2) myof.visible = false; // 肌节组装完成、第一次收缩后才出现横纹
      const fm0 = fiber.material; P.contractT = 0; P.contract = () => { P.contractT = 1; };
      P.update = (t, dt) => { P.contractT = Math.max(0, P.contractT - dt * 1.6); const c = Math.sin(P.contractT * Math.PI), gx = .32 + P.growth * .68, gy = .55 + P.growth * .45; fiberG.scale.set(gx * (1 - c * .22), gy * (1 + c * .28), gy * (1 + c * .28)); fm0.emissive.setHex(0x801810); fm0.emissiveIntensity = c * .8; };
      P.onCollect = f => P.setGrowth(f);
    }

    /* ---------- 巨噬细胞 ---------- */
    else if (id === 'macrophage') {
      const big = stageIdx >= 2;
      // 连续曲面：胞体 + 片状 / 指状伪足 + 膜褶皱
      const mg = cached('mac', () => { const r = X.rng(12), pr = [{ a: V3(0, 0, 0), ra: 1.24, k: .5 }]; for (let i = 0; i < 9; i++) { const a = i / 9 * 6.283 + r() * .4, d = V3(Math.cos(a), (r() - .62) * .55, Math.sin(a)).normalize(), L = 1.75 + r() * .75, w = .28 + r() * .16, side = V3(-d.z, 0, d.x); pr.push({ a: d.clone().multiplyScalar(.8), b: d.clone().multiplyScalar(L * .82), ra: .55, rb: w, k: .4 }); for (let q = -1; q <= 1; q++) pr.push({ a: d.clone().multiplyScalar(L * .78).addScaledVector(side, q * .12), b: d.clone().multiplyScalar(L + r() * .22).addScaledVector(side, q * (.24 + r() * .12)).add(V3(0, -.08, 0)), ra: w * .7, rb: .06, k: .16 }); }
        return primMesh(pr, { cell: .062, k: .45, aoR: .3, aoS: .7, dispMax: .14, disp: (x, y, z) => { const w = X.simplex(x * 1.1, y * 1.1, z * 1.1) * .5; return .13 * Math.pow(X.ridged(x * 1.9 + w, y * 1.9 + w, z * 1.9), 5) + .03 * X.simplex(x * 3.2, y * 3.2, z * 3.2) - .02; } }); });
      const memb = shell(mg, 0x7fb4d8, { vc: true, wob: .035, wobF: 1.2, film: [.36, .95, 1.5], rim: 0xd0efff, ssc: 0x50a0e8, bump: [.05, .025, 0, .006], freq: [.5, 1.3, 2.2], gran: [.35, .7, .14], granC: 0xd8f0ff }); parts.membrane = memb;
      const pods = new THREE.Group(); parts.pods = pods; const fm = bio(0xa8d4ec, { sss: .9, rimStr: .9, cut: false }); // 丝状伪足
      for (let i = 0; i < 18; i++) { const dir = V3(Math.cos(i * 2.4), rand(-.35, .6), Math.sin(i * 2.4)).normalize(), f = mesh(cached('filo' + i % 4, () => X.taperTube(X.walk(V3(0, 0, 0), UP, 1, 4, .3, X.rng(i + 60)), t => lerp(.04, .012, t), 20, 7)), fm); f.userData.dir = dir; f.userData.ph = rand(0, 6); f.quaternion.copy(X.qFrom(UP, dir)); pods.add(f); }
      // 肾形核
      const nsdf = (x, y, z) => { z += .1; const a = len(x + .27, y - .05, z) - .47, b = len(x - .31, y - .1, z - .05) - .43; return Math.max(X.smin(a, b, .4), .38 - len(x - .02, y - .05, z - .62)) - .02 * X.simplex(x * 4, y * 4, z * 4); };
      const nuc = mesh(cached('macN', () => sdfMesh(nsdf, [-1, -.7, -.85], [1, .8, .7], .035, { aoR: .2 })), bio(0x74509c, { vc: true, bump: [.03, .05, 0, .02], freq: [1.1, 1.9, 3.2], cav: .9, sss: .65, coat: .35, rimStr: .6, cut: false })); parts.nucleus = nuc;
      // 溶酶体（前 16 个子对象）+ 线粒体 + 空泡
      const lys = new THREE.Group(); parts.lysosomes = lys; const lm = vesicleMat(0xa45cd0, 0x4a1470, { bump: [.1, .06, 0, .03] });
      for (let i = 0; i < 16; i++) { const l = mesh(cached('lys', () => bumpy(new THREE.SphereGeometry(1, 28, 20), .08, 2)), lm); l.scale.setScalar(rand(.1, .17)); l.position.copy(X.fib(i, 16).add(X.randDir().multiplyScalar(.3)).normalize()).multiplyScalar(rand(.72, 1.05)); lys.add(l); }
      scatterMitos(lys, 7, .88, 1.02, [.25, .4]); lys.add(vesicles(60, inShell(.7, 1.12), 0xcfe6f0, 0x88b0c8, [.03, .1], { nucA: .35 })); const gol = makeGolgi(.65, 0xe0a860); gol.position.set(.05, .15, .62); lys.add(gol); const er = makeER(.72, 2); er.rotation.x = Math.PI; lys.add(er);
      // 吞噬体（含细菌）用于抗原呈递动画
      const phago = new THREE.Group(); phago.visible = false; parts.phagosome = phago; const pv = shell(sphereGeo(40, 28), 0xc8e8f4, { film: [.08, .8, 2] }); pv.scale.setScalar(.5); const bac = mesh(bacGeo(), bacMat()); bac.scale.setScalar(.45); bac.rotation.z = 1; phago.add(bac, pv); phago.position.set(.7, -.1, .75); parts.phagoBac = bac; parts.phagoVes = pv;
      // MHC-II：α/β 两条链 + 槽里的抗原肽
      const mhc = new THREE.Group(); mhc.visible = false; parts.mhc = mhc; const cg = cached('mhc', () => primMesh([-1, 1].flatMap(s => [{ a: V3(s * .028, 0, 0), b: V3(s * .03, .17, 0), ra: .016, k: .01, c: s > 0 ? 0xffffff : 0xffc890 }, { a: V3(s * .036, .22, .008), ra: .046, k: .02, c: s > 0 ? 0xffffff : 0xffc890 }, { a: V3(s * .046, .32, .015), b: V3(s * .04, .345, -.02), ra: .044, k: .02, c: s > 0 ? 0xffffff : 0xffc890 }]), { cell: .011, k: .02, pad: .05, aoR: .04 }));
      const chm = protMat(0xf0c850, .35), pepm = bio(0xff4a6a, { emissive: 0xff2a50, emI: .9, cut: false }), pg = cached('pep', () => primMesh(chain(smoothPts([V3(0, 0, -.06), V3(.012, .01, -.02), V3(-.012, 0, .02), V3(0, .008, .06)], 8), () => .017), { cell: .008, k: .01, pad: .03 }));
      for (let i = 0; i < 18; i++) { const dir = X.fib(i, 26), y = new THREE.Group(), pep = mesh(pg, pepm); pep.position.y = .375; y.add(mesh(cg, chm), pep); y.position.copy(dir).multiplyScalar(1.36); y.quaternion.setFromUnitVectors(UP, dir); y.scale.setScalar(.001); mhc.add(y); }
      inner.add(nuc, lys, phago, memb, pods, mhc); P.r = big ? 1.7 : 1.3; if (!big) { memb.scale.setScalar(.8); pods.scale.setScalar(.6); lys.scale.setScalar(.82); nuc.scale.setScalar(.82); }
      P.update = (t, dt) => { nuc.rotation.y += dt * .15; lys.rotation.y -= dt * .12; memb.rotation.y += dt * .08; pods.rotation.y = memb.rotation.y; pods.children.forEach(f => { f.scale.set(1, .85 + Math.sin(t * 1.5 + f.userData.ph) * .25, 1); f.position.copy(f.userData.dir).multiplyScalar(1.3 * memb.scale.x / pods.scale.x); }); };
    }

    /* ---------- 造血干细胞 ---------- */
    else if (id === 'stem') {
      const body = shell(cached('stemB', () => X.starGeo(96, d => 1.15 + .035 * X.fbm(d.x * 1.8, d.y * 1.8, d.z * 1.8, 3))), 0x9fc4dc, { film: [.07, .88, 1.9], wob: .01, rim: 0xd8f4ff, ssc: 0x70c0f0, emissive: 0x4fa8d8, emI: .15 }); body.userData.op0 = 1; parts.body = body; const bodyMat = body.material;
      const nucleus = makeNucleus(.82, 0x8468c4, {}, { nucleolus: .3 }); parts.nucleus = nucleus; // 高核质比、染色质疏松
      const org = new THREE.Group(); parts.organelles = org; scatterMitos(org, 5, .97, 1, [.18, .24]); org.children.forEach(m => m.scale.setScalar(.7)); org.add(cytoDots(380, .88, 1.1, 0x5f78c8, .016)); org.add(vesicles(40, inShell(.92, 1.05), 0xd8ecf4, 0x80a8c8, [.02, .045]));
      const cs = makeCentrosome(.8); cs.position.set(0, .3, .95); org.add(cs);
      org.add(X.inst(mvGeo(.075, .009), bio(0x9cc4d8, { rimStr: .5, cut: false }), 520, (i, d) => { const dir = X.fib(i, 520); d.position.copy(dir).multiplyScalar(1.14); d.quaternion.copy(X.qFrom(UP, dir)); d.rotateX(rand(-.3, .3)); d.scale.y = rand(.6, 1.3); }));
      // 环绕的信号微粒：象征“潜能”
      const makeHalo = (n, R, c) => { const pos = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const a = rand(0, 6.283), w = (Math.random() + Math.random() - 1) * .16; pos.set([Math.cos(a) * (R + w), Math.sin(a) * (R + w), (Math.random() + Math.random() - 1) * .12], i * 3); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); const h = new THREE.Group(), p = new THREE.Points(g, new THREE.PointsMaterial({ color: c, size: .07, map: X.colorTex('sprite'), transparent: true, opacity: .75, depthWrite: false, blending: THREE.AdditiveBlending })); p.renderOrder = 9; h.add(p); return h; };
      const halo = makeHalo(260, 1.62, 0xa8e4ff); halo.rotation.x = Math.PI / 2; parts.halo = halo; const halo2 = makeHalo(180, 1.75, 0xd8c8ff); halo2.rotation.x = Math.PI / 3; halo2.rotation.y = .5; parts.halo2 = halo2;
      addMitosisParts(inner, parts, 0xa8cce0); inner.add(body, nucleus, org, halo, halo2);
      P.update = (t, dt) => { halo.rotation.z += dt * .4; halo2.rotation.z -= dt * .3; bodyMat.emissiveIntensity = .15 + Math.sin(t * 1.8) * .07; nucleus.rotation.y += dt * .15; };
    }
    X.shadows(inner); return P;
  }

  /* ================================================================
     物品（每次新建材质：setItemActive 会单独改动它们）
     ================================================================ */
  const atom = (pos, r, m) => { const a = mesh(sphereGeo(28, 20), m); a.position.copy(pos); a.scale.setScalar(r); return a; };
  const atomMat = (c, em = .25) => pmat(c, { roughness: .32, clearcoat: .5, emissive: c, emissiveIntensity: em });
  const bondGeo = (a, b, r = .045) => { const L = a.distanceTo(b); return X.bake(new THREE.CylinderGeometry(r, r, L, 12), a.clone().lerp(b, .5), X.qFrom(UP, b.clone().sub(a).normalize())); };
  const ring = (n, r, cx = 0, cz = 0, a0 = 0) => [...Array(n)].map((_, i) => V3(cx + Math.cos(a0 + i / n * Math.PI * 2) * r, 0, cz + Math.sin(a0 + i / n * Math.PI * 2) * r));
  // 髓鞘：层层包裹的膜，两端收束成郎飞结旁的膨大
  function myelinGeo() { return cached('myelin', () => { const P = [[.42, -1], [.62, -.985], [.8, -.95], [.93, -.86], [.99, -.7], [1, -.4], [.985, 0], [1, .4], [.99, .7], [.93, .86], [.8, .95], [.62, .985], [.42, 1]]; const g = new THREE.LatheGeometry(new THREE.SplineCurve(P.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(48), 28), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), s = 1 + .035 * X.fbm(x * 1.6, y * 1.6, z * 1.6, 2); p.setXYZ(i, x * s, y, z * s); } return X.smoothNormals(g); }); }
  const myelinMat = (o = {}) => bio(0xe8d8b0, { bump: [.03, 0, .02, .02], freq: [.6, 1.2, 2.6], sss: .8, ssc: 0xffc070, rough: .32, coat: .5, rimStr: .5, cut: false, ...o });
  // 杆菌：荚膜 + 菌体（拟核透出）+ 鞭毛 + 菌毛
  function bacGeo() { return cached('bac', () => bumpy(new THREE.CapsuleGeometry(.3, .8, 16, 36), .03, 3.5).rotateX(Math.PI / 2)); }
  const bacMat = (c = 0x7fae4a, o = {}) => bio(c, { bump: [.02, .025, 0, .015], freq: [1.2, 2.6, 4], nuc: [[0, .02, -.22, .17], [.03, 0, 0, .19], [-.02, .02, .24, .16]], nucC: 0x2f5a30, nucA: .7, abs: 1.6, gran: [.4, 2.4, .05], granC: 0xe0f0a0, sss: .8, ssc: 0xb0e040, rough: .34, coat: .45, rim: 0xe0ff9a, rimStr: .7, cut: false, ...o });
  const TOX = (build, glow, gs = 2.2) => () => { const g = build(); g.add(X.glowSprite(glow, gs, .3)); return g; };
  const ITEM_BUILDERS = {
    // 转铁蛋白（双叶）携带两个 Fe³⁺
    iron: () => { const g = new THREE.Group(); const geo = cached('transferrin', () => { const r = X.rng(31), pr = []; for (const s of [-1, 1]) { let p = V3(s * .27, 0, 0); for (let i = 0; i < 34; i++) { p.add(X.randDir(r).multiplyScalar(.15)).lerp(V3(s * .28, 0, -.04), .2); pr.push({ a: p.clone(), ra: .08 + r() * .05, c: s > 0 ? 0xffffff : 0xf0c8a8, k: .04 }); } } return primMesh(pr, { cell: .034, k: .05, aoR: .16, aoS: 1.2, pad: .1 }); });
      const fm = mat(0xff8a3a, { emissive: 0xff5a10, emissiveIntensity: 2.2 }); g.add(mesh(geo, protMat(0xd89a78, .12)), atom(V3(-.27, .2, .2), .1, fm), atom(V3(.27, .2, .2), .1, fm), X.glowSprite(0xff7a30, 1.9, .32)); g.scale.setScalar(1.15); return g; },
    // O₂：双原子分子
    o2: () => { const g = new THREE.Group(), m = pmat(0xe04a4a, { roughness: .22, clearcoat: 1, clearcoatRoughness: .12, emissive: 0xc02020, emissiveIntensity: .35 }); g.add(mesh(cached('o2', () => primMesh([{ a: V3(-.23, 0, 0), ra: .33, k: .1 }, { a: V3(.23, 0, 0), ra: .33, k: .1 }], { cell: .04, k: .1 })), m), X.glowSprite(0x8fe0ff, 2.1, .4)); return g; },
    // 颗粒：膜包被的囊泡 + 致密核心
    granule: () => { const g = new THREE.Group(), s = mesh(cached('gran', () => bumpy(new THREE.SphereGeometry(.5, 40, 28), .04, 2.4)), bio(0xb088d8, { bump: [.03, .03, 0, .015], freq: [.9, 2, 3.4, 2.4], nuc: [[.04, .03, 0, .3]], nucC: 0x5a2098, nucA: .9, abs: .8, gran: [.5, 1.7, .08], granC: 0xf0d8ff, rough: .26, coat: .7, sss: .8, emissive: 0x7030b0, emI: .2, rimStr: 1, cut: false })); g.add(s, X.glowSprite(0xb07aff, 1.7, .25));
      g.add(X.inst(sphereGeo(8, 6), mat(0xe8c8ff), 26, (i, d) => { d.position.copy(X.fib(i, 26)).multiplyScalar(.51); d.scale.setScalar(rand(.02, .035)); })); return g; },
    // 趋化因子：小蛋白
    signal: () => { const g = new THREE.Group(); g.add(mesh(proteinGeo(3, .55, 0xffb070), protMat(0xf0b840, .45)), X.glowSprite(0xffc040, 2.1, .32)); g.scale.setScalar(1.3); return g; },
    bacteria: () => { const g = new THREE.Group(); const fl = cached('flag', () => X.merge([0, 1, 2, 3].map(k => { const pts = []; for (let i = 0; i <= 44; i++) { const t = i / 44, a = t * Math.PI * 6 + k * 1.7; pts.push(V3(Math.cos(a) * .1 * Math.min(1, t * 4) + (k % 2 - .5) * .22, Math.sin(a) * .1 * Math.min(1, t * 4) + ((k >> 1) - .5) * .2, -.6 - t * 1.6)); } return X.taperTube(pts, t => .02 * (1 - t * .45), 110, 6); })));
      const pili = cached('pili', () => X.merge([...Array(90)].map((_, i) => { const d = X.fib(i, 90), at = V3(d.x * .29, d.y * .29, d.z * .3 + Math.sign(d.z) * Math.abs(d.z) * .4); return X.taperTube(X.walk(at, d, .2 + (i % 4) * .05, 3, .5), t => .0065 * (1 - t * .5), 5, 4); })));
      g.add(mesh(bacGeo(), bacMat()), mesh(fl, bio(0xc8d890, { sss: .9, cut: false })), mesh(pili, mat(0xb8d080, { roughness: .6 }))); g.scale.setScalar(1.6); return g; },
    // 路标：一圈悬浮的信号蛋白，标出化学梯度的方向
    waypoint: () => { const g = new THREE.Group(), m = protMat(0x68c8e0, .55); g.add(X.inst(proteinGeo(41, .2, 0xc0f0ff), m, 26, (i, d) => { const a = i / 26 * Math.PI * 2 + rand(-.06, .06), r = 1.4 + rand(-.08, .08); d.position.set(Math.cos(a) * r, Math.sin(a) * r, rand(-.09, .09)); d.rotation.set(rand(0, 6), rand(0, 6), 0); d.scale.setScalar(rand(.6, 1.15)); }));
      g.add(X.inst(sphereGeo(10, 8), mat(0xc8f4ff, { emissive: 0x7fdcff, emissiveIntensity: 1.2 }), 90, (i, d) => { const a = rand(0, 6.283), r = 1.4 + (Math.random() + Math.random() - 1) * .3; d.position.set(Math.cos(a) * r, Math.sin(a) * r, (Math.random() + Math.random() - 1) * .25); d.scale.setScalar(rand(.012, .035)); }), X.glowSprite(0x6fd4ff, 4.2, .16)); return g; },
    // 导向分子（Netrin）
    netrin: () => { const g = new THREE.Group(); g.add(mesh(proteinGeo(7, .6, 0x60a0ff), protMat(0x58c0d8, .5)), X.glowSprite(0x6fe0ff, 2.3, .32)); g.scale.setScalar(1.3); return g; },
    // 目标神经元（children[0] = 胞体）
    neuronTarget: () => { const k = Math.floor(rand(0, 3)), N = cached('nt' + k, () => neuronParts({ somaR: .9, nDend: 6, seed: 20 + k, reach: .95, depth: 1, spines: true })); const g = new THREE.Group(); g.add(mesh(N.geo, neuronMat(0xb08850, { emissive: 0x8a5a18, emI: .5, rim: 0xffe0a0, ssc: 0xffb050, granC: 0xffe8b0, nucC: 0x5a2a4a, cut: false })), spineMesh(N.spines, bio(0xd8b070, { emissive: 0x8a5a18, emI: .4, cut: false }))); g.rotation.y = rand(0, 6); return g; },
    // 营养：葡萄糖（球棍模型，C 深灰 / O 红 / H 白）
    nutrient: () => { const g = new THREE.Group(), C = atomMat(0x5a6470, .15), O = atomMat(0xe8483c, .4), H = atomMat(0xf4f4f0, .2); const rp = ring(6, .4).map((p, i) => p.setY(i % 2 ? .08 : -.08)); rp.forEach((p, i) => g.add(atom(p, i === 0 ? .15 : .16, i === 0 ? O : C))); const oh = rp.slice(1).map((p, i) => p.clone().multiplyScalar(1.68).setY(i % 2 ? .24 : -.24)); oh.forEach((p, i) => { g.add(atom(p, .14, i === 4 ? C : O)); }); const h = oh.map((p, i) => p.clone().multiplyScalar(1.2).add(V3(0, i % 2 ? .12 : -.12, 0))); h.forEach(p => g.add(atom(p, .085, H)));
      g.add(mesh(cached('glcB', () => X.merge([...rp.map((p, i) => bondGeo(p, rp[(i + 1) % 6])), ...rp.slice(1).map((p, i) => bondGeo(p, oh[i], .04)), ...oh.map((p, i) => bondGeo(p, h[i], .032))])), pmat(0xb8c0c8, { roughness: .4 })), X.glowSprite(0x9fff8a, 2.4, .3)); g.rotation.x = .5; g.scale.setScalar(1.05); return g; },
    // 核苷酸：磷酸 — 脱氧核糖 — 碱基
    nucleotide: () => { const g = new THREE.Group(), col = [0x8a6cf0, 0xe8688c, 0x48b8d8, 0xe8b840][Math.floor(rand(0, 4))], purine = Math.random() < .5; const Pm = atomMat(0xf08a2a, .4), Sm = atomMat(0xc8ccd8, .1), Om = atomMat(0xe04a40, .3), Bm = atomMat(col, .4); const P0 = V3(-.66, 0, 0), sug = ring(5, .2, -.18, 0, .3), base = ring(6, .23, .42, .05); if (purine) base.push(...ring(5, .2, .79, .05).slice(1, 4));
      g.add(atom(P0, .17, Pm)); [V3(-.8, .16, .08), V3(-.84, -.12, -.06), V3(-.64, .04, -.22)].forEach(p => g.add(atom(p, .095, Om))); sug.forEach((p, i) => g.add(atom(p, .09, i ? Sm : Om))); base.forEach(p => g.add(atom(p, .1, Bm)));
      const bonds = [bondGeo(P0, sug[3]), bondGeo(sug[0], base[3], .04), ...sug.map((p, i) => bondGeo(p, sug[(i + 1) % 5], .035)), ...base.slice(0, 6).map((p, i) => bondGeo(p, base[(i + 1) % 6], .035))]; g.add(mesh(X.merge(bonds), pmat(0xd0d4e0, { roughness: .4 })), X.glowSprite(col, 2, .3)); g.scale.setScalar(1.35); return g; },
    // 羟自由基 ·OH：未成对电子绕行
    radical: TOX(() => { const g = new THREE.Group(); g.add(atom(V3(0, 0, 0), .36, atomMat(0xe83a20, .8)), atom(V3(.36, .2, 0), .2, atomMat(0xf4f0ea, .3))); const em = mat(0xffd08a, { emissive: 0xff8a20, emissiveIntensity: 3 }); for (let k = 0; k < 2; k++) { const o = mesh(cached('orb', () => new THREE.TorusGeometry(.66, .009, 6, 90)), mat(0xff7a40, { emissive: 0xff4a10, emissiveIntensity: 1.4 })); o.rotation.set(1.1 + k * .9, k * 1.3, 0); g.add(o); const e = mesh(sphereGeo(12, 8), em); e.scale.setScalar(.06); e.position.set(.66, 0, 0).applyEuler(o.rotation); g.add(e); } return g; }, 0xff4010, 2.6),
    // 细菌毒素：七聚体成孔毒素（蘑菇形）
    toxin: TOX(() => { const g = new THREE.Group(), geo = cached('tox', () => { const pr = []; for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2, d = V3(Math.cos(a), 0, Math.sin(a)), c = k % 2 ? 0xffffff : 0xd8a0e8; pr.push({ a: d.clone().multiplyScalar(.36).setY(.22), b: d.clone().multiplyScalar(.3).setY(.02), ra: .15, rb: .13, k: .05, c }, { a: d.clone().multiplyScalar(.5).setY(.1), ra: .1, k: .06, c }, { a: d.clone().multiplyScalar(.17).setY(-.05), b: d.clone().multiplyScalar(.16).setY(-.55), ra: .055, rb: .05, k: .03, c }); } return primMesh(pr, { cell: .034, k: .06, aoR: .16, aoS: 1.2, disp: (x, y, z) => .012 * X.simplex(x * 9, y * 9, z * 9), dispMax: .015 }); }); const m = mesh(geo, protMat(0x8a3fa8, .4)); m.rotation.set(.5, 0, .3); g.add(m); return g; }, 0xb040ff, 2.4),
    // 电离辐射：高能粒子及其电离径迹
    radiation: TOX(() => { const g = new THREE.Group(), r = Math.random; const pts = X.walk(V3(-1, 0, 0), V3(1, 0, 0), 2, 8, .25); g.add(mesh(X.taperTube(pts, t => .012 + .05 * t * t, 60, 8), mat(0xfff0a0, { emissive: 0xffc020, emissiveIntensity: 2 })), atom(pts[pts.length - 1], .13, mat(0xffffff, { emissive: 0xffe080, emissiveIntensity: 3 }))); g.add(X.inst(sphereGeo(8, 6), mat(0xffe890, { emissive: 0xffb010, emissiveIntensity: 1.8 }), 46, (i, d) => { const t = r(), p = pts[Math.floor(t * (pts.length - 1))]; d.position.copy(p).addScaledVector(X.randDir(), rand(.03, .4) * (1.2 - t)); d.scale.setScalar(rand(.012, .035)); })); return g; }, 0xffc400, 2.6),
    // 乳酸 CH₃–CH(OH)–COOH
    lactate: TOX(() => { const g = new THREE.Group(), C = atomMat(0x6a5a50, .15), O = atomMat(0xf0641e, .7), H = atomMat(0xf4ece0, .2); const c1 = V3(-.45, -.1, 0), c2 = V3(0, .12, 0), c3 = V3(.45, -.08, .06), o1 = V3(0, .42, .24), o2 = V3(.5, -.4, .22), o3 = V3(.82, .12, -.08), hs = [V3(-.62, .1, .2), V3(-.6, -.34, .06), V3(-.6, .02, -.26), V3(.02, .28, -.28), V3(.2, .56, .3)]; [c1, c2, c3].forEach(p => g.add(atom(p, .19, C))); [o1, o2, o3].forEach(p => g.add(atom(p, .18, O))); hs.forEach(p => g.add(atom(p, .1, H))); g.add(mesh(cached('lacB', () => X.merge([[c1, c2], [c2, c3], [c2, o1], [c3, o2], [c3, o3], [c1, hs[0]], [c1, hs[1]], [c1, hs[2]], [c2, hs[3]], [o1, hs[4]]].map(([a, b]) => bondGeo(a, b, .045)))), pmat(0xd8ccc0))); return g; }, 0xff6a00, 2.6),
    // 缺氧的组织细胞（userData.body 送氧后变色）
    tissue: () => { const g = new THREE.Group(), b = mesh(cached('tissue', () => bumpy(new THREE.SphereGeometry(1.2, 64, 44), .1, 1.2)), bio(0x7480b0, { bump: [.05, .05, 0, .02], freq: [.5, 1.1, 2, 1.2], nuc: [[.05, .25, .1, .5]], nucC: 0x3a2a70, nucA: .85, abs: .7, gran: [.6, .8, .13], granC: 0xc0c8f0, sss: .7, rough: .4, coat: .35, rimStr: .8, cut: false })); b.scale.set(1.2, .8, 1.2); g.add(b); g.userData.body = b; return g; },
    // 成肌细胞：梭形
    myoblast: () => { const g = new THREE.Group(), geo = cached('myob', () => primMesh([{ a: V3(-1, .02, .05), b: V3(-.3, 0, 0), ra: .035, rb: .26, k: .1 }, { a: V3(-.3, 0, 0), b: V3(.3, 0, 0), ra: .28, rb: .28, k: .1 }, { a: V3(.3, 0, 0), b: V3(1.05, .03, -.06), ra: .26, rb: .035, k: .1 }], { cell: .035, k: .1, disp: (x, y, z) => .02 * X.simplex(x * 3, y * 3, z * 3), dispMax: .02 })); g.add(mesh(geo, bio(0xd07078, { bump: [.03, .02, 0, .015], freq: [.8, 2, 3.4, 2], nuc: [[-.09, .04, .02, .17], [.09, .04, .02, .17]], nucC: 0x4a2a90, nucA: .9, abs: 1, gran: [.5, 1.7, .06], granC: 0xffd0c8, sss: .9, rimStr: .9, emissive: 0x7a2030, emI: .2, cut: false })), X.glowSprite(0xff8a90, 2, .2)); g.scale.setScalar(1.15); return g; },
    // 溶酶体：酸性水解酶囊泡
    lysosome: () => { const g = new THREE.Group(); const s = shell(cached('lysI', () => bumpy(new THREE.SphereGeometry(.46, 40, 28), .04, 2.6)), 0xa860d0, { film: [.14, .92, 1.8], rim: 0xf0c8ff }); g.add(X.inst(proteinGeo(51, .13, 0xffa0e0), protMat(0xd890f0, .4), 26, (i, d) => { d.position.copy(X.randDir()).multiplyScalar(rand(0, .33)); d.rotation.set(rand(0, 6), rand(0, 6), 0); d.scale.setScalar(rand(.5, .95)); }), s, X.glowSprite(0xc070ff, 1.9, .28)); return g; },
    // 凋亡小体 / 细胞碎片
    debris: () => { const g = new THREE.Group(), k = Math.floor(rand(0, 3)); const geo = cached('deb' + k, () => { const r = X.rng(k + 70), pr = [{ a: V3(0, 0, 0), ra: .4, k: .1 }]; for (let i = 0; i < 9; i++) { const d = X.randDir(r); pr.push({ a: d.multiplyScalar(.36 + r() * .2), ra: .11 + r() * .14, k: .07 }); } return primMesh(pr, { cell: .04, k: .1, aoR: .2, aoS: 1.1, disp: (x, y, z) => .03 * X.simplex(x * 5, y * 5, z * 5), dispMax: .035 }); });
      g.add(mesh(geo, bio(0xa8988c, { vc: true, bump: [.03, .04, 0, .02], freq: [1, 2.2, 3.4, 2], nuc: [[.12, .1, .1, .14], [-.18, 0, .12, .1], [0, -.1, -.18, .12]], nucC: 0x3a1a50, nucA: .85, abs: 1.4, sss: .6, rough: .5, rimStr: .7, emissive: 0x60485a, emI: .25, cut: false })), X.inst(sphereGeo(18, 14), vesicleMat(0xb8a898, 0x5a3a60, { nucA: .5 }), 6, (i, d) => { d.position.copy(X.randDir()).multiplyScalar(rand(.62, .85)); d.scale.setScalar(rand(.06, .14)); }), X.glowSprite(0xe8d8ff, 2, .14)); return g; },
    // 细胞因子（小蛋白）
    cytokine: () => { const g = new THREE.Group(), k = Math.floor(rand(0, 3)), c = [0x50b8d8, 0xe8b040, 0xe070a0][k]; g.add(mesh(proteinGeo(11 + k, .5, [0x80a0ff, 0xff9050, 0xc080ff][k]), protMat(c, .45)), X.glowSprite(c, 2.1, .32)); g.scale.setScalar(1.35); return g; },
    // 糖原：分支的 β 颗粒玫瑰花结
    glycogen: () => { const g = new THREE.Group(); const geo = cached('glyc', () => { const r = X.rng(9), pr = []; const gen = (p, d, l) => { pr.push({ a: p, ra: .115 - l * .018, k: .025 }); if (l < 3) for (let k = 0; k < 3; k++) { const d2 = d.clone().add(X.randDir(r).multiplyScalar(1.1)).normalize(); gen(p.clone().addScaledVector(d2, .21 - l * .028), d2, l + 1); } }; gen(V3(0, 0, 0), UP.clone(), 0); gen(V3(0, -.05, 0), UP.clone().negate(), 1); const q = primMesh(pr, { cell: .03, k: .03, aoR: .16, aoS: 1.25 }); return q.center(); }); g.add(mesh(geo, protMat(0xe8a838, .3)), X.glowSprite(0xffc050, 2.1, .28)); return g; },
    // T 细胞（children[0] = 细胞体）
    tcell: () => { const g = new THREE.Group(); const b = mesh(cached('tc', () => X.starGeo(80, d => .9 + .05 * X.fbm(d.x * 2, d.y * 2, d.z * 2, 3))), bio(0x7894b8, { bump: [.04, .03, 0, .008], freq: [.6, 1.5, 2.6, 1.6], nuc: [[.05, .02, 0, .66]], nucC: 0x34387c, nucA: .85, abs: .9, gran: [.35, 1.2, .1], granC: 0xd0e0f4, sss: .8, ssc: 0x88b0e0, rimStr: .9, emissive: 0x2244aa, emI: .12, cut: false }));
      g.add(b, X.inst(mvGeo(.08, .01), bio(0x90a8c8, { rimStr: .6, cut: false }), 460, (i, d) => { const dir = X.fib(i, 460); d.position.copy(dir).multiplyScalar(.89); d.quaternion.copy(X.qFrom(UP, dir)); d.rotateX(rand(-.4, .4)); })); return g; }
  };
  // 物品统一开阴影
  for (const k of Object.keys(ITEM_BUILDERS)) { const f = ITEM_BUILDERS[k]; ITEM_BUILDERS[k] = () => X.shadows(f()); }

  /* ================================================================
     动画（QTE 步骤 / 过场）  返回 { dur, fn(k 0→1), end? }
     ================================================================ */
  // 场景与动画共用的血细胞
  const lib = { makeNucleus, makeMito, mitoMat, makeER, makeGolgi, makeCentrosome, neuronParts, neuronMat, spineMesh, proteinGeo, protMat, cytoDots, vesicles, vesicleMat, mvGeo, myelinGeo, myelinMat, bacGeo, bacMat,
    rbcMat: (o = {}) => bio(0xa81e22, { bump: [.04, .005, 0, .004], freq: [.4, 1.5, 2.2], mot: [.3, .35], cav: .4, sss: .95, back: 1, ssc: 0xff3a24, rough: .4, coat: .25, rim: 0xff8a78, rimStr: .55, rimPow: 2.8, ...o }),
    wbcMat: (o = {}) => bio(0xc4b4dc, { bump: [.05, .07, 0, .03], freq: [.6, 1.3, 2.2, 1.3], nuc: [[-.38, .05, .15, .34], [.05, .2, .3, .34], [.42, -.02, .1, .33], [.1, -.1, -.35, .3]], nucC: 0x4a2a90, nucA: .8, abs: .7, gran: [.7, 1.3, .1], granC: 0xf0b8d0, sss: .75, rimStr: .8, ...o }),
    pltMat: (o = {}) => bio(0xe0c090, { bump: [.05, .05, 0, .03], freq: [.8, 1.8, 3], gran: [.7, 1.8, .07], granC: 0xa04868, sss: .8, rimStr: .6, ...o }),
    pltGeo: () => cached('plt', () => X.smoothNormals(bumpy(new THREE.SphereGeometry(.45, 22, 16), .1, 3).scale(1, .34, 1))) };
  const ANIMS = {
    /* 红细胞 */
    rbcEnucleate: () => { const P = G.player; const n = P.parts.nucleus; const s = n.position.clone(); return { dur: 2.2, fn: k => { n.position.x = s.x + ease(clamp(k * 1.4, 0, 1)) * 2.4; n.scale.setScalar(Math.max(.001, 1 - Math.max(0, k - .6) * 2.5)); if (k > .95) n.visible = false; } }; },
    rbcClearOrganelles: () => { const P = G.player; return { dur: 1.6, fn: k => P.parts.organelles.forEach(o => o.scale.setScalar(Math.max(0.001, 1 - k))) }; },
    rbcShape: () => { const P = G.player; return { dur: 2, fn: k => { P.parts.sphere.scale.setScalar(Math.max(.001, 1 - k)); P.parts.disc.visible = true; P.parts.disc.scale.setScalar(Math.max(.001, k)); }, end: () => { P.parts.sphere.visible = false; } }; },
    /* 白细胞出血管 */
    wbcRoll: () => { const g = G.player.group; const s = g.position.clone(); const wallX = G.env.halfW - 1.4; return { dur: 2.4, fn: k => { g.position.x = lerp(s.x, wallX, ease(Math.min(1, k * 1.5))); g.position.z = s.z - k * 10; G.player.group.rotation.z = -k * 12; } }; },
    wbcAdhere: () => { const g = G.player.group; return { dur: 1.6, fn: k => { g.rotation.z = lerp(g.rotation.z, 0, .08); g.scale.set(1 + .25 * Math.sin(k * Math.PI), 1 - .2 * Math.sin(k * Math.PI), 1 + .25 * Math.sin(k * Math.PI)); } }; },
    wbcExit: () => { const g = G.player.group; const s = g.position.clone(); return { dur: 2.6, fn: k => { const e = ease(k); g.scale.set(lerp(1, .35, Math.sin(k * Math.PI)), 1, lerp(1, 2.2, Math.sin(k * Math.PI))); g.position.x = s.x + e * 3.2; g.position.y = s.y + e * 1.5; } }; },
    /* 有丝分裂 */
    mitoProphase: () => { const P = G.player; const ne = P.parts.nucleus; return { dur: 2.2, fn: k => { X.fade(ne, 1 - k); P.parts.chromos.visible = true; P.parts.chromos.children.forEach(c => c.scale.setScalar(Math.max(.001, Math.min(1, k * 1.5)))); P.parts.centrosomes.forEach((c, i) => { c.position.x = (i ? 1 : -1) * ease(k) * 1.6; c.position.y = .9 * (1 - ease(k)); }); }, end: () => P.parts.nucleus.visible = false }; },
    mitoMetaphase: () => { const P = G.player; const st = P.parts.chromos.children.map(c => c.position.clone()); return { dur: 2, fn: k => { const e = ease(k); P.parts.chromos.children.forEach((c, i) => { const y = (i - 2.5) * .34; c.position.set(lerp(st[i].x, 0, e), lerp(st[i].y, y, e), lerp(st[i].z, 0, e)); c.rotation.set(0, 0, 0); }); P.parts.spindle.visible = true; P.parts.spindle.scale.setScalar(Math.max(.001, e)); } }; },
    mitoAnaphase: () => { const P = G.player; return { dur: 2, fn: k => { const e = ease(k); P.parts.chromos.children.forEach(c => { c.children[0].position.x = -.052 - e; c.children[1].position.x = .052 + e; }); } }; },
    mitoTelophase: () => telophase(false),
    /* 神经元一生 / 吞噬 / 凋亡 */
    engulf: () => { const M = G.env.macrophage; const P = G.player.group; const s = M.position.clone(); return { dur: 22, fn: k => { const e = ease(clamp((k - .18) / .3, 0, 1)); M.position.lerpVectors(s, P.position.clone().add(V3(0, 0, -.5)), e); M.scale.setScalar(1 + e * .3);
        P.scale.setScalar(Math.max(.001, 1 - clamp((k - .45) / .25, 0, 1))); M.rotation.y += .002; if (k > .55) { const f = clamp((k - .55) / .3, 0, 1); M.children[0].material.emissive.setHex(0xff8040); M.children[0].material.emissiveIntensity = f * .6; } } }; },
    apoptosis: () => { const P = G.player.group; const blebs = new THREE.Group(); scene.add(blebs); const N = 34; const color = new THREE.Color(G.cell.color).lerp(new THREE.Color(0xc8b0a8), .35); const bm = bio(color, { bump: [.06, .05, 0, .03], freq: [.6, 1.3, 2, 1.4], nuc: [[.1, .1, 0, .5]], nucC: 0x3a1a50, nucA: .8, abs: .7, gran: [.4, 1, .15], sss: .8, rimStr: .8, cut: false });
        for (let i = 0; i < N; i++) { const b = new THREE.Mesh(X.cellGeo(i % 4 + 1, 1, .12), bm); b.castShadow = true; b.scale.setScalar(rand(.18, .42)); b.userData.s0 = b.scale.x; b.userData.d = V3(rand(-1, 1), rand(0, 1), rand(-1, 1)).normalize(); b.userData.o = rand(0, 1); b.visible = false; blebs.add(b); }
        return { dur: 20, fn: k => { P.scale.setScalar(Math.max(.05, 1 - k * .8)); P.rotation.y += .01; P.position.y = Math.sin(k * 40) * .06 * (k > .2 ? 1 : 0);
          blebs.children.forEach(b => { const s = clamp((k - .25 - b.userData.o * .5) / .25, 0, 1); b.visible = s > 0; b.position.copy(P.position).addScaledVector(b.userData.d, 1 + s * 4); b.position.y += .8 + s; b.scale.setScalar(Math.max(.001, b.userData.s0 * (1 - s * .9))); }); }, end: () => scene.remove(blebs) }; },
    neuronLife: () => { const g = new THREE.Group(); scene.add(g); const P = G.player.group.position; const N = 70; const syn = []; const bg = sphereGeo(10, 8);
        for (let i = 0; i < N; i++) { const dir = V3(rand(-1, 1), rand(-.2, .6), rand(-1, 1)).normalize(); const len = rand(4, 12); const a = P.clone().add(V3(0, .8, 0)), b0 = a.clone().add(dir.clone().multiplyScalar(len));
          const mid = a.clone().lerp(b0, .5).add(X.randDir().multiplyScalar(len * .15)); const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.QuadraticBezierCurve3(a, mid, b0).getPoints(16)), new THREE.LineBasicMaterial({ color: 0x6fd6ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending }));
          const b = new THREE.Mesh(bg, mat(0xffd890, { emissive: 0xffb040, emissiveIntensity: 1, transparent: true, opacity: 0 })); b.scale.setScalar(.14); b.position.copy(b0); g.add(l, b); syn.push({ l, b, birth: rand(0, .35), death: Math.random() < .45 ? rand(.4, .6) : 2, prune: Math.random() < .3 }); }
        return { dur: 24, fn: k => { syn.forEach(s => { let a = clamp((k - s.birth) / .05, 0, 1); if (k > s.death) a *= clamp(1 - (k - s.death) / .05, 0, 1); if (k > .85 && !s.prune) a *= .6; s.l.material.opacity = a; s.b.material.opacity = a; s.b.material.emissiveIntensity = .5 + Math.sin(G.t * 6 + s.birth * 30) * .5; }); }, end: () => scene.remove(g) }; },

    /* ---------- 肌细胞 ---------- */
    muscleZ: () => { const P = G.player; return { dur: 1.8, fn: k => P.parts.zdiscs.forEach((z, i) => z.scale.setScalar(Math.max(.001, clamp((k * 6 - i) / 1.5, 0, 1)))) }; },
    muscleThick: () => { const P = G.player; return { dur: 1.8, fn: k => P.parts.thick.forEach((z, i) => z.scale.setScalar(Math.max(.001, clamp((k * 30 - i) / 6, 0, 1)))) }; },
    muscleThin: () => { const P = G.player; return { dur: 1.8, fn: k => P.parts.thin.forEach((z, i) => z.scale.setScalar(Math.max(.001, clamp((k * 60 - i) / 8, 0, 1)))) }; },
    muscleFirstTwitch: () => { const P = G.player; return { dur: 2.4, fn: k => { const c = Math.sin(clamp(k * 1.5, 0, 1) * Math.PI); P.parts.myofibrils.visible = k > .6; P.parts.sarcomere.visible = k < .75; P.contractT = c; } }; },
    muscleAge: () => { const P = G.player; const fg = P.parts.fiberG; const fat = new THREE.Group(); scene.add(fat); const fm = bio(0xe8c070, { bump: [.03, 0, 0, .01], sss: 1, ssc: 0xffb040, rough: .2, coat: .8, rimStr: .7, cut: false });
        for (let i = 0; i < 10; i++) { const f = new THREE.Mesh(X.cellGeo(i % 4 + 1, 2, .04), fm); f.userData.s = rand(.3, .6); f.position.copy(P.group.position).add(V3(rand(-3, 3), 1.2 + rand(-.6, .6), rand(-1.2, 1.2))); f.scale.setScalar(.001); f.userData.o = rand(.3, .8); fat.add(f); }
        return { dur: 24, fn: k => { const e = clamp((k - .3) / .6, 0, 1); fg.scale.set(1, 1 - e * .45, 1 - e * .45); P.parts.nuclei.forEach((n, i) => n.visible = i < 6 - Math.floor(e * 3)); fat.children.forEach(f => f.scale.setScalar(Math.max(.001, f.userData.s * clamp((k - f.userData.o) / .2, 0, 1)))); if (k > .8) P.contractT = Math.max(P.contractT, Math.sin((k - .8) * 30) * .4 + .4); }, end: () => scene.remove(fat) }; },

    /* ---------- 巨噬细胞 ---------- */
    macDifferentiate: () => { const P = G.player; return { dur: 2.6, fn: k => { const e = ease(k); P.parts.membrane.scale.setScalar(lerp(.8, 1.05, e)); P.parts.nucleus.scale.setScalar(lerp(.82, 1, e)); P.parts.pods.scale.setScalar(lerp(.6, 1.1, e)); P.parts.lysosomes.scale.setScalar(lerp(.82, 1.04, e)); P.r = lerp(1.3, 1.7, e); } }; },
    macDigest: () => { const P = G.player; P.parts.phagosome.visible = true; const bac = P.parts.phagoBac; const lys = P.parts.lysosomes.children.slice(0, 5); const st = lys.map(l => l.position.clone()); return { dur: 2.6, fn: k => { const e = ease(clamp(k * 1.6, 0, 1)); lys.forEach((l, i) => l.position.lerpVectors(st[i], P.parts.phagosome.position, e)); P.parts.phagoVes.material.color.setHex(k > .5 ? 0xd8a0ff : 0xd0f0ff); bac.scale.setScalar(Math.max(.001, .45 * (1 - clamp((k - .5) / .5, 0, 1)))); bac.material.emissive.setHex(0xa040ff); bac.material.emissiveIntensity = k > .5 ? .6 : 0; } }; },
    macPresent: () => { const P = G.player; P.parts.mhc.visible = true; return { dur: 2.2, fn: k => P.parts.mhc.children.forEach((y, i) => y.scale.setScalar(Math.max(.001, clamp((k * 14 - i) / 4, 0, 1)))) }; },
    macActivate: () => { const P = G.player; const t = ITEM_BUILDERS.tcell(); scene.add(t); const start = P.group.position.clone().add(V3(7, 1.4, -4)); const end = P.group.position.clone().add(V3(2.6, 1.4, -.6)); t.position.copy(start);
        return { dur: 3, fn: k => { t.position.lerpVectors(start, end, ease(clamp(k * 1.4, 0, 1))); if (k > .7) { t.children[0].material.emissiveIntensity = .7 + Math.sin(k * 60) * .4; if (Math.floor(k * 30) % 6 === 0) burst(t.position.clone().lerp(P.group.position, .4).add(V3(0, 1, 0)), 0xffe36e); } }, end: () => { setTimeout(() => scene.remove(t), 3000); } }; },

    /* ---------- 干细胞 ---------- */
    stemAwaken: () => { const P = G.player; return { dur: 2, fn: k => { const e = ease(k); P.parts.body.material.emissiveIntensity = .15 + e * .3; P.parts.halo.scale.setScalar(1 + e * .3); P.parts.halo2.scale.setScalar(1 + e * .3); P.parts.nucleus.scale.setScalar(1 + e * .08); } }; },
    stemDivide: () => { const P = G.player; const ne = P.parts.nucleus; const st = P.parts.chromos.children.map(c => c.position.clone()); return { dur: 3.2, fn: k => { const k1 = clamp(k * 2, 0, 1), k2 = clamp(k * 2 - 1, 0, 1); X.fade(ne, 1 - k1); if (k1 >= 1) ne.visible = false;
        P.parts.chromos.visible = true; P.parts.chromos.children.forEach((c, i) => { c.scale.setScalar(Math.max(.001, Math.min(1, k1 * 1.5))); const y = (i - 2.5) * .34; const e = ease(k2); c.position.set(lerp(st[i].x, 0, e), lerp(st[i].y, y, e), lerp(st[i].z, 0, e)); if (k2 > 0) c.rotation.set(0, 0, 0); }); P.parts.centrosomes.forEach((c, i) => { c.position.x = (i ? 1 : -1) * ease(k1) * 1.6; c.position.y = .9 * (1 - ease(k1)); }); P.parts.spindle.visible = k2 > 0; P.parts.spindle.scale.setScalar(Math.max(.001, ease(k2))); } }; },
    stemAsym: () => { const P = G.player; P.parts.halo.visible = false; P.parts.halo2.visible = false; const base = telophase(true); return { dur: 4, fn: k => { const k1 = clamp(k * 2.2, 0, 1), k2 = clamp((k - .45) / .55, 0, 1); P.parts.chromos.children.forEach(c => { c.children[0].position.x = -.052 - ease(k1); c.children[1].position.x = .052 + ease(k1); }); if (k2 > 0) base.fn(k2); }, end: base.end }; },
    stemLeave: () => { const P = G.player; const d = P.parts.daughters[1], n = P.parts.daughterNuclei[1]; const s = d.position.clone(); const ns = n.position.clone(); const c0 = new THREE.Color(0xa8cce0), c1 = new THREE.Color(0xd8606a); return { dur: 3, fn: k => { const e = ease(k); d.material.color.lerpColors(c0, c1, Math.min(1, k * 2)); d.position.set(s.x + e * 6, s.y + e * .5, s.z - e * 4); n.position.set(ns.x + e * 6, ns.y + e * .5, ns.z - e * 4); d.material.opacity = 1 - clamp((k - .7) / .3, 0, 1); n.visible = k < .8; P.parts.halo.visible = true; P.parts.halo2.visible = true; P.parts.halo.position.x = -1.8; P.parts.halo2.position.x = -1.8; } }; },
    stemLife: () => { const g = new THREE.Group(); scene.add(g); const P = G.player.group; const cells = [];
        const rbcM = lib.rbcMat({ cut: false }), wbcM = lib.wbcMat({ cut: false }), pltM = lib.pltMat({ cut: false }), stM = bio(0x9fc4dc, { nuc: [[.05, .05, 0, .7]], nucC: 0x4a40a0, abs: .6, rimStr: 1, cut: false });
        for (let i = 0; i < 90; i++) { const kind = Math.random(); let m, s = .6; if (kind < .6) { m = mesh(X.rbcGeo(true), rbcM); s = .75; } else if (kind < .8) m = mesh(X.cellGeo(1, 1), wbcM); else if (kind < .92) { m = mesh(lib.pltGeo(), pltM); s = 1; } else m = mesh(X.cellGeo(2, 1, .03), stM);
          m.castShadow = true; m.userData.s = s; m.visible = false; g.add(m); cells.push({ m, birth: rand(0, .8), dir: V3(rand(-1, 1), rand(.1, .8), rand(-1, 1)).normalize(), spd: rand(4, 9) }); }
        return { dur: 26, fn: k => { cells.forEach(c => { const a = (k - c.birth) / .18; c.m.visible = a > 0 && a < 1; if (c.m.visible) { c.m.position.copy(P.position).add(V3(0, 1.2, 0)).addScaledVector(c.dir, a * c.spd); c.m.rotation.x += .05; c.m.rotation.y += .03; c.m.scale.setScalar((.2 + a * .6) * c.m.userData.s / .6); } }); if (k > .55) G.player.parts.body.material.emissiveIntensity = .2 + Math.max(0, .5 - (k - .55)); }, end: () => scene.remove(g) }; }
  };
  // 末期 + 胞质分裂（asym=true 时第二个子细胞略小、颜色不同）
  function telophase(asym) {
    const P = G.player; const bm = P.parts.body.material;
    return { dur: 3.2, fn: k => { const e = ease(k); const stretch = Math.min(1, k * 2.2);
      P.parts.body.scale.set(1.15 * (1 + stretch * .5), .85 * (1 - stretch * .3), 1.15 * (1 - stretch * .3)); bm.opacity = (P.parts.body.userData.op0 ?? 1) * (1 - clamp((k - .35) / .35, 0, 1));
      const ps = 1 - clamp((k - .25) / .55, 0, 1); P.parts.pinch.visible = k > .25 && ps > .06; P.parts.pinch.scale.set(1, Math.max(.02, ps), Math.max(.02, ps));
      P.parts.chromos.children.forEach(c => { c.scale.setScalar(Math.max(.001, 1 - e)); c.children[0].position.x = -1 - e * .8; c.children[1].position.x = 1 + e * .8; }); P.parts.spindle.scale.setScalar(Math.max(.001, 1 - stretch));
      P.parts.daughters.forEach((d, i) => { const s = clamp((k - .3) / .6, 0, 1); d.visible = s > 0; const ds = Math.max(.001, s * (asym && i ? .8 : .95)); d.scale.set(1.45 * ds, 1.1 * ds, 1.45 * ds); d.position.x = (i ? 1 : -1) * (.6 + s * 1.2); if (asym && i) d.material.color.setHex(0xd8a8b0); });
      P.parts.centrosomes.forEach((c, i) => { c.position.x = (i ? 1 : -1) * lerp(1.6, 2.35, stretch); c.scale.setScalar(lerp(1.2, .7, e)); }); P.parts.daughterNuclei.forEach((n, i) => { const s = clamp((k - .5) / .5, 0, 1); n.visible = s > 0; n.scale.setScalar(Math.max(.001, s * (asym && i ? .7 : .85))); n.position.x = (i ? 1 : -1) * 1.8; });
      [P.parts.organelles, P.parts.villi].forEach(o => o && o.scale.setScalar(Math.max(.001, 1 - e))); },
      end: () => { if (P.parts.organelles) P.parts.organelles.visible = false; if (P.parts.villi) P.parts.villi.visible = false; } };
  }

  return { buildPlayer, ITEM_BUILDERS, ANIMS, lib };
};
