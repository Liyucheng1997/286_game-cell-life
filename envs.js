// ============================================================
//  场景环境：window.CellEnvs(CTX) → { ENV }
//  每个环境返回 { group, type:'disc'|'corridor', R | halfW+len, start, spread(n, ordered), update(t,dt), ... }
//  地面不是贴图平板，而是真实的组织：密铺的细胞、带核隆起的内皮、神经毡、刷状缘、肌纤维……
// ============================================================
window.CellEnvs = function (CTX) {
  const { THREE, rand, clamp, lerp, mat, bumpy, X, M } = CTX;
  const { bio, primMesh, sdfMesh, chain, smoothPts } = X;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z), UP = V3(0, 1, 0), len = Math.hypot;
  const GC = {}; const cached = (k, f) => GC[k] || (GC[k] = f());
  const sph = (w = 16, h = 12) => cached('s' + w + '_' + h, () => new THREE.SphereGeometry(1, w, h));
  const mesh = (g, m) => new THREE.Mesh(g, m);
  const colorOf = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

  /* ================================================================
     布局与运动
     ================================================================ */
  function onUpdate(e, fn) { const prev = e.update; e.update = (t, dt) => { prev(t, dt); fn(t, dt); }; }
  function discSpread(R, n, minD = 4) { const pts = []; let tries = 0; while (pts.length < n && tries++ < 3000) { const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random()) * (R - 3) + 3, p = V3(Math.cos(a) * r, .9, Math.sin(a) * r); if (p.length() < 5) continue; if (pts.every(q => q.distanceTo(p) > minD)) pts.push(p); } return pts; }
  function orderedPath(R, n) { const pts = []; for (let i = 0; i < n; i++) { const t = (i + 1) / n; pts.push(V3(Math.sin(t * Math.PI * 2.2 + 1) * R * .38, 1, 4 - t * (R + 1))); } return pts; }
  function baseEnv(R) { return { group: new THREE.Group(), R, type: 'disc', start: V3(0, 0, 0), spread: (n, ordered) => ordered ? orderedPath(R, n) : discSpread(R, n), update: () => {} }; }
  function corridorEnv(halfW, L) { const spread = n => { const pts = []; for (let i = 0; i < n; i++) pts.push(V3(rand(-halfW + 1.5, halfW - 1.5), .9, 8 - (i + 1) * (L - 14) / n)); return pts; }; return { group: new THREE.Group(), type: 'corridor', halfW, len: L, start: V3(0, 0, 10), spread, update: () => {} }; }
  function ringPos(minR, maxR, r = Math.random) { const a = r() * Math.PI * 2, q = Math.sqrt(lerp(minR * minR, maxR * maxR, r())); return V3(Math.cos(a) * q, 0, Math.sin(a) * q); }
  // 避开镜头通道（镜头在玩家 +Z 方向上方）
  function awayPos(minR, maxR) { for (let k = 0; k < 40; k++) { const p = ringPos(minR, maxR); if (!(p.z > -4 && Math.abs(p.x) < 10)) return p; } return ringPos(maxR, maxR); }
  // 实例化漂浮物
  function instFloat(e, geo, material, n, R, { y0 = 1.8, y1 = 6.5, drift = .5, spin = .5, scale = [.8, 1.2], color, parent } = {}) {
    const d = new THREE.Object3D(), st = [];
    const m = X.inst(geo, material, n, (i, dd) => { const s = { p: V3(rand(-R, R), rand(y0, y1), rand(-R, R)), r: new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6)), w: X.randDir().multiplyScalar(spin), v: V3(rand(-1, 1), rand(-.3, .3), rand(-1, 1)).multiplyScalar(drift), s: rand(...scale) }; st.push(s); dd.position.copy(s.p); dd.scale.setScalar(s.s); return color ? color(i) : undefined; });
    m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; (parent || e.group).add(m);
    onUpdate(e, (t, dt) => { st.forEach((s, i) => { s.p.addScaledVector(s.v, dt); if (s.p.y < y0) s.v.y = Math.abs(s.v.y); if (s.p.y > y1) s.v.y = -Math.abs(s.v.y); if (len(s.p.x, s.p.z) > R) { s.p.x *= -.95; s.p.z *= -.95; } s.r.x += s.w.x * dt; s.r.y += s.w.y * dt; d.position.copy(s.p); d.rotation.copy(s.r); d.scale.setScalar(s.s); d.updateMatrix(); m.setMatrixAt(i, d.matrix); }); m.instanceMatrix.needsUpdate = true; }); return m;
  }
  // 沿局部 -Z 流动的实例（血流，中轴快、近壁慢）
  function flowInst(e, geo, material, n, { xr = 5, y0 = 1, y1 = 6, z0 = -100, z1 = 20, speed = 6, scale = [.9, 1.1], tumble = .6, parent, radial, avoid } = {}) {
    const d = new THREE.Object3D(), st = [];
    const m = X.inst(geo, material, n, (i, dd) => { let x = rand(-xr, xr), y = rand(y0, y1); if (radial) { const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * radial; x = Math.cos(a) * r; y = Math.sin(a) * r; } if (avoid && y < avoid && Math.abs(x) < 4) y = avoid + rand(0, y1 - avoid); const s = { p: V3(x, y, rand(z0, z1)), r: new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6)), w: rand(-1.2, 1.2) * tumble, v: speed * rand(.8, 1.2), s: rand(...scale) }; st.push(s); dd.position.copy(s.p); dd.scale.setScalar(s.s); });
    m.frustumCulled = false; m.castShadow = !parent; m.receiveShadow = true; (parent || e.group).add(m);
    onUpdate(e, (t, dt) => { st.forEach((s, i) => { s.p.z -= s.v * dt; if (s.p.z < z0) s.p.z += z1 - z0; s.r.x += s.w * dt; s.r.z += s.w * .6 * dt; d.position.copy(s.p); d.rotation.copy(s.r); d.scale.setScalar(s.s); d.updateMatrix(); m.setMatrixAt(i, d.matrix); }); m.instanceMatrix.needsUpdate = true; }); return m;
  }
  function atmosphere(e, { n = 320, R = 32, color = 0xffffff, size = .1, opacity = .5, bokeh = 26, bokehColor, y1 = 11, drift = .25, mist = 10, mistColor, mistO = .1 }) {
    const p = X.particles({ n, R, color, size, opacity, y1, drift }), b = X.particles({ n: bokeh, R: R * .8, y0: 2, y1: y1 + 3, color: bokehColor ?? color, size: .55, opacity: .16, tex: 'bokeh', drift: .15 }); e.group.add(p, b); onUpdate(e, (t, dt) => { p.userData.update(t, dt); b.userData.update(t, dt); });
    for (let i = 0; i < mist; i++) { const s = new THREE.Sprite(X.spriteMat(mistColor ?? bokehColor ?? color, mistO, true, 'mist')); s.material.rotation = rand(0, 6); const q = awayPos(15, R + 4); s.position.set(q.x, rand(1, 6), q.z); s.scale.setScalar(rand(14, 26)); e.group.add(s); }
  }
  function light(e, color, intensity, pos, dist = 60) { const l = new THREE.PointLight(color, intensity * .6, dist, 1.5); l.position.copy(pos); e.group.add(l); return l; }

  /* ================================================================
     组织构件
     ================================================================ */
  const cellMat = (o = {}) => bio(0xffffff, { bump: [.05, .03, 0, .006], freq: [.5, 1, 1.8, 1.3], nuc: [[.12, .18, .1, .5]], nucA: .82, abs: .7, gran: [.55, .95, .13], granC: 0xffffff, mot: [.25, .35], sss: .8, rough: .42, coat: .25, rimStr: .6, ...o });
  // 血细胞与免疫细胞谱系：每种有各自的核形与胞质
  const LINE = {
    ery: { mat: (o = {}) => cellMat({ ...o, nuc: [[.1, .15, .08, .4]], nucC: 0x3a1650, nucA: .92, gran: [.3, .8, .14], granC: 0xffb0a0, ssc: 0xe85a48, sss: .65 }), c: [0xb85a5c, 0x964048] },
    mye: { mat: (o = {}) => cellMat({ ...o, nuc: [[-.32, .15, .1, .36], [.02, .28, -.05, .34], [.34, .12, .12, .34]], nucC: 0x553090, gran: [.8, 1.25, .1], granC: 0xf0a8c8, ssc: 0xd090ff }), c: [0xc0a8d4, 0x9c88c0] },
    lym: { mat: (o = {}) => cellMat({ ...o, nuc: [[.02, .04, 0, .74]], nucC: 0x383a94, nucA: .85, gran: [.15, 1, .1], granC: 0xd8e8ff, ssc: 0x80b0ff }), c: [0x8fb0d8, 0x7490c4] },
    bla: { mat: (o = {}) => cellMat({ ...o, nuc: [[0, .08, 0, .62]], nucC: 0x6a3c98, gran: [.4, 1.1, .1], granC: 0xffe8d8 }), c: [0xd8b49c, 0xb88a80] },
    tis: { mat: (o = {}) => cellMat({ ...o, nuc: [[.05, .3, 0, .36]], nucC: 0x54284e, gran: [.6, .8, .14], granC: 0xf0d0b8, ssc: 0xe88060, sss: .6 }), c: [0xb47c68, 0x84544c] },
  };
  // 密铺细胞床：六角抖动排布，按谱系分组实例化；近处高模、远处低模
  function cellBed(e, { R = 36, step = 1.12, mix = { ery: 5, mye: 3, lym: 1.5, bla: 1 }, size = [.52, .82], h = (x, z) => 0, y = -.32, tint, squash = .85, clump = .16, under = 0x2a0a0e }) {
    const kinds = Object.keys(mix), tot = kinds.reduce((a, k) => a + mix[k], 0), B = {};
    for (let j = -Math.ceil(R / step / .866); j <= R / step / .866; j++) for (let i = -Math.ceil(R / step); i <= R / step; i++) { const x = (i + (j & 1) * .5) * step + rand(-.24, .24) * step, z = j * step * .866 + rand(-.24, .24) * step, r = len(x, z); if (r > R) continue;
      let q = clamp(X.simplex(x * clump, 3.3, z * clump) * .5 + .5 + rand(-.22, .22), 0, .999) * tot, k = kinds[0]; for (const kk of kinds) { if (q < mix[kk]) { k = kk; break; } q -= mix[kk]; } const key = k + (r < 15 ? '_1' : '_0'); (B[key] ||= []).push([x, z, r]); }
    for (const key in B) { const [k, lod] = key.split('_'), L = B[key], D = LINE[k], m = X.inst(X.cellGeo(1 + kinds.indexOf(k) % 4, +lod, .09), cached('bed_' + k, () => D.mat({ cut: false })), L.length, (i, d) => { const [x, z] = L[i], s = rand(...size) * step / 1.0; d.position.set(x, y + h(x, z) + rand(-.16, .1) - s * squash * .5, z); d.rotation.set(rand(-.4, .4), rand(0, 6), rand(-.4, .4)); d.scale.set(s * rand(.95, 1.15), s * squash, s * rand(.95, 1.15)); const c = new THREE.Color(colorOf(D.c[0], D.c[1], Math.random())); if (tint) c.lerp(new THREE.Color(tint), .35); return c.multiplyScalar(rand(.55, .95)); }); m.receiveShadow = true; m.castShadow = lod === '1'; e.group.add(m); }
    const u = mesh(new THREE.CircleGeometry(R + 30, 64).rotateX(-Math.PI / 2), mat(under, { roughness: 1, envMapIntensity: .2 })); u.position.y = y - 1.1; e.group.add(u);
  }
  // 单个种类的细胞散布
  function cells(e, kind, list, o = {}) { const D = LINE[kind], m = X.inst(X.cellGeo(o.g ?? 2, o.lod ?? 1, o.amp ?? .08), o.mat || cached('lm_' + kind, () => D.mat()), list.length, (i, d) => { const q = list[i]; d.position.copy(q.p); d.rotation.set(rand(-.3, .3), rand(0, 6), rand(-.3, .3)); d.scale.set(q.r, q.r * (q.fy ?? .92), q.r); return q.c ?? colorOf(D.c[0], D.c[1], Math.random()); }); m.castShadow = m.receiveShadow = true; e.group.add(m); return m; }
  const rbcMat = () => cached('rbcMat', () => M.rbcMat()), pltMat = () => cached('pltMat', () => M.pltMat());
  // 三维网络：节点就近相连，SDF 光滑融合（骨小梁 / 网状纤维 / 基质细胞 / 纤维蛋白）
  function netPrims(nodes, maxD, links, rf, nodeR, sag = .15, r = Math.random) { const pr = [], seen = new Set(); nodes.forEach((a, i) => { nodes.map((b, j) => ({ j, d: a.distanceTo(b) })).filter(o => o.j !== i && o.d < maxD).sort((x, y) => x.d - y.d).slice(0, links).forEach(({ j, d }) => { const k = Math.min(i, j) + '_' + Math.max(i, j); if (seen.has(k)) return; seen.add(k); const b = nodes[j], mid = a.clone().lerp(b, .5).add(X.randDir(r).multiplyScalar(d * sag)); pr.push(...chain(smoothPts([a, mid, b], Math.max(4, Math.round(d * 1.6))), rf)); }); if (nodeR) pr.push({ a, ra: nodeR(i) }); }); return pr; }
  // 把一块组织沿圆周重复摆放（几何只算一次）
  function ringPatches(e, geo, material, list) { const m = X.inst(geo, material, list.length, (i, d) => { const q = list[i]; d.position.set(Math.sin(q.a) * q.r, q.y ?? 0, Math.cos(q.a) * q.r); d.rotation.y = q.a + (q.ry ?? 0); d.scale.set(q.s ?? 1, q.sy ?? q.s ?? 1, q.s ?? 1); }); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; e.group.add(m); return m; }

  // 骨小梁：海绵状拱架
  const boneMat = (o = {}) => bio(0xd8c4a0, { vc: true, bump: [.12, .05, .03, .02], freq: [.22, .8, 1.5], c2: 0xf0e4cc, deep: 0x7a4a34, cav: .9, sss: .6, ssc: 0xffa070, rough: .66, coat: .1, rimStr: .45, ...o });
  const trabecula = () => cached('trab', () => { const r = X.rng(5), N = []; for (let i = 0; i < 15; i++) N.push(V3((r() - .5) * 15, 1.5 + r() * 12, (r() - .5) * 8)); const pr = netPrims(N, 9, 3, t => .52 + .5 * Math.pow(Math.abs(t - .5) * 2, 2), () => 1.05, .1, r); N.filter(n => n.y < 6).forEach(n => pr.push(...chain(smoothPts([V3(n.x + (r() - .5) * 2, -1.5, n.z), V3(n.x * .98, n.y * .5, n.z + .4), n], 6), t => lerp(1.5, .75, t)))); return primMesh(pr, { cell: .2, k: 1.3, aoR: 1.4, aoS: .9, disp: (x, y, z) => .12 * X.fbm(x * .7, y * .7, z * .7, 3), dispMax: .15 }); });
  // 脂肪细胞：巨大的单泡脂滴，把核压成月牙
  function adipocytes(e, spots) { const L = []; spots.forEach(c => { for (let k = 0; k < 6; k++) { const r = rand(1.5, 2.2); L.push({ p: c.clone().add(V3(rand(-2.4, 2.4), rand(.5, 1.5), rand(-2.4, 2.4))), r }); } });
    for (let it = 0; it < 24; it++) for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { const d = L[j].p.clone().sub(L[i].p), l = d.length() || 1, o = (L[i].r + L[j].r) * .9 - l; if (o > 0) { d.multiplyScalar(o / l * .5); L[j].p.add(d); L[i].p.sub(d); } }
    L.forEach(q => q.p.y = Math.max(q.r * .55, q.p.y));
    const m = X.inst(X.cellGeo(3, 2, .035), bio(0xe0b45c, { bump: [.05, 0, 0, .004], freq: [.4, 1, 1.5], mot: [.2, .4], c2: 0xffe8a8, sss: 1, back: 1.2, ssc: 0xffb840, rough: .22, coat: .55, rim: 0xfff0c0, rimStr: .9, cav: .3 }), L.length, (i, d) => { d.position.copy(L[i].p); d.rotation.y = rand(0, 6); d.scale.set(L[i].r, L[i].r * .94, L[i].r); }); m.castShadow = m.receiveShadow = true;
    const n = X.inst(X.cellGeo(1, 1, .06), bio(0x6a3f98, { cav: .8 }), L.length, (i, d) => { const dir = X.randDir(); dir.y = Math.abs(dir.y) * .7 + .25; dir.normalize(); d.position.copy(L[i].p).addScaledVector(dir, L[i].r * .985); d.lookAt(L[i].p.clone().addScaledVector(dir, 9)); d.scale.set(.4, .24, .1); }); e.group.add(m, n); }
  // 血窦 / 小血管：半透薄壁 + 其中流动的血细胞
  function sinusoid(e, pos, ry, r = 2.4, L = 90, n = 46) { const g = new THREE.Group(); g.position.copy(pos); g.rotation.y = ry; e.group.add(g); const geo = cached('sinus' + r, () => { const c = new THREE.CylinderGeometry(r, r, L, 44, 120, true).rotateX(Math.PI / 2), p = c.attributes.position, v = X.vor2(7, .8, 9); for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(y, x), q = v((a / 6.2832 + .5) * 9, z * .28), s = 1 + .07 * X.fbm(Math.cos(a) * 1.4, Math.sin(a) * 1.4, z * .12, 3) + .05 * Math.exp(-q[0] * q[0] * 14); p.setX(i, x * s); p.setY(i, y * s); } return X.smoothNormals(c); });
    const wm = bio(0xb8505c, { film: [.22, .85, 1.7], bump: [.04, .03, .02, .015], freq: [.4, .9, 1.6], side: THREE.DoubleSide, sss: .9, rim: 0xffb0a8, rimStr: .8, depthWrite: true }), w = mesh(geo, wm); w.renderOrder = 3; g.add(w); flowInst(e, X.rbcGeo(true), rbcMat(), n, { radial: r * .74, z0: -L / 2, z1: L / 2, speed: 3, scale: [.7, .82], parent: g }); return g; }

  // 大血管 / 毛细血管管腔：内皮细胞沿血流拉长，核处隆起，边界成嵴；底部压平供行走
  function vesselWall(e, R, L, zc, { c0 = 0x7a343c, c1 = 0xa45a56, cw = 1.7, cl = 5 } = {}) {
    const nu = 260, nv = 560, cy = R * .55, fy = .28, N = Math.round(2 * Math.PI * R / cw), v = X.vor2(17, .75, N), P = [], C = [], I = [], a0 = new THREE.Color(c0), a1 = new THREE.Color(c1), dk = new THREE.Color(0x340a12), c = new THREE.Color();
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const th = i / nu * Math.PI * 2 - Math.PI * 1.5, z = zc + (j / nv - .5) * L, s = Math.sin(th), q = v(i / nu * N, z / cl), e2 = q[1] - q[0], id = q[2], nuc = Math.exp(-(q[3] * q[3] * 9 + q[4] * q[4] * 16));
      const flat = s < -.05 ? (cy + fy) / -s : 1e3, r0 = X.smin(R, flat, 2.4), dome = X.sstep(0, .34, e2), ridge = Math.exp(-e2 * e2 / .0022) * .07, inn = .16 * dome + .34 * nuc + ridge + .3 * X.fbm(Math.cos(th) * 1.6, z * .06, s * 1.6, 3), r = r0 - inn; P.push(Math.cos(th) * r, cy + s * r, z);
      c.lerpColors(a0, a1, id * .8 + nuc * .3).lerp(dk, (1 - X.sstep(0, .16, e2)) * .55); c.multiplyScalar(.8 + .35 * dome); C.push(c.r, c.g, c.b); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); X.smoothNormals(g);
    const w = mesh(g, bio(0xffffff, { vc: true, side: THREE.DoubleSide, bump: [.06, .01, 0, .002], freq: [.22, .8, 1.5], mot: [.1, .35], c2: 0xffd8c8, deep: 0x5a1420, cav: .5, sss: .75, ssc: 0xff5a48, rough: .4, coat: .45, rim: 0xffa898, rimStr: .5, cut: false })); w.receiveShadow = true; e.group.add(w);
    return w;
  }
  // 通用肌理地面
  function floor(e, R, h, color, o = {}, res) { const m = mesh(X.terrain(R, h, color, res), bio(0xd0d0d0, { vc: true, sss: .7, cut: false, ...o })); m.receiveShadow = true; e.group.add(m); return m; }
  const C3 = h => new THREE.Color(h);
  const bacMatS = c => M.bacMat(c, { cut: true });
  const bacGeoS = () => cached('bacS', () => bumpy(new THREE.CapsuleGeometry(.19, .52, 8, 16), .02, 4));

  /* ================================================================
     环境定义
     ================================================================ */
  const ENV = {
    /* ---- 菜单展台 ---- */
    studio(color = '#8899bb') {
      const e = baseEnv(10), c = new THREE.Color(color), base = c.clone().lerp(C3(0x3a4660), .62).multiplyScalar(.075);
      X.mood({ bg: base.getHex(), top: base.clone().multiplyScalar(.45).getHex(), glow: c.clone().lerp(C3(0xa8b8d8), .45).getHex(), glowI: .1, fogD: .006, sky: 0xdfe8ff, ground: 0x1a1c28, hemiI: .5, key: 0xfff2e4, keyI: 2.7, rim: 0xa8ccff, rimI: 2.5, env: [0xb8c4d8, 0x28303f, 0x0a0c12], bloom: .2, exposure: 1.35, aoTint: 0x201820 });
      const p = X.particles({ n: 240, R: 14, y0: -8, y1: 8, color: c.clone().lerp(C3(0xffffff), .6).getHex(), size: .07, opacity: .45, drift: .12 }); e.group.add(p); onUpdate(e, p.userData.update); return e;
    },

    /* ---- 红骨髓 ---- */
    marrow() {
      const e = baseEnv(26);
      X.mood({ bg: 0x2b0f12, top: 0x120406, glow: 0xff7a58, glowI: .16, fogD: .023, sky: 0xffd8cc, ground: 0x3a1014, hemiI: .5, key: 0xffe6d6, keyI: 2.6, rim: 0xff8a68, rimI: 2.2, env: [0xd8a498, 0x40181a, 0x120406], bloom: .24, aoTint: 0x4a1010 });
      cellBed(e, { h: (x, z) => .5 * X.simplex(x * .06, 0, z * .06) - .2 + Math.max(0, len(x, z) - 22) * .1 });
      ringPatches(e, trabecula(), boneMat(), [2.2, 2.95, 3.6, 4.25, 1.45, 4.9].map((a, i) => ({ a, r: 30 + (i % 2) * 4, y: -.4, s: 1 + (i % 3) * .12, ry: i % 2 ? Math.PI : 0 })));
      adipocytes(e, [V3(-19, .3, -11), V3(17, .3, -17), V3(-8, .3, -25), V3(23, .3, 3), V3(-24, .3, 5)]);
      // 红系岛：中央巨噬细胞 + 一圈幼红细胞
      const mg = cached('islM', () => primMesh([{ a: V3(0, 0, 0), ra: 1.1 }, ...[...Array(9)].flatMap((_, i) => { const d = X.fib(i, 9); return chain(smoothPts([d.clone().multiplyScalar(.8), d.clone().multiplyScalar(1.5), d.clone().multiplyScalar(2.1)], 5), t => lerp(.42, .1, t)); })], { cell: .1, k: .4, aoR: .4, disp: (x, y, z) => .06 * X.simplex(x * 2, y * 2, z * 2), dispMax: .07 })), ring = [];
      const isl = [V3(-11, .9, -8), V3(12, .9, -9), V3(3, .9, -18), V3(-17, .9, 6)]; const mm = X.inst(mg, bio(0x8fb0cc, { vc: true, nuc: [[0, .1, 0, .6]], nucC: 0x40307a, abs: .5, gran: [.6, .8, .16], granC: 0xd8ecff, sss: .8, rimStr: .8 }), isl.length, (i, d) => { d.position.copy(isl[i]); d.rotation.y = i * 2; }); mm.castShadow = mm.receiveShadow = true; e.group.add(mm); isl.forEach(c => { for (let i = 0; i < 13; i++) { const a = i / 13 * 6.283, k = i % 2; ring.push({ p: c.clone().add(V3(Math.cos(a) * (1.75 + k * .5), rand(-.5, .8) + k * .2, Math.sin(a) * (1.75 + k * .5))), r: rand(.52, .7) }); } }); cells(e, 'ery', ring);
      // 巨核细胞：多叶巨核 + 向血窦伸出的前血小板
      const mkg = cached('megak', () => { const r = X.rng(8), pr = [{ a: V3(0, 0, 0), ra: 2, k: .6 }]; for (let i = 0; i < 9; i++) pr.push({ a: X.randDir(r).multiplyScalar(1.3), ra: .9 + r() * .3, k: .5 }); for (let i = 0; i < 7; i++) { const pts = smoothPts(X.walk(V3((r() - .5) * 1.6, 1, -1.4), V3((r() - .5) * .9, .5 + r() * .5, -1), 3.6 + r() * 2.2, 5, .5, r), 26); pr.push(...chain(pts, t => .1 + .14 * Math.pow(Math.max(0, Math.sin(t * 26 + i)), 3) + (1 - t) * .12, { k: .14 })); } return primMesh(pr, { cell: .115, k: .5, aoR: .7, disp: (x, y, z) => .09 * X.fbm(x * 1.3, y * 1.3, z * 1.3, 3), dispMax: .1 }); });
      const mk = X.inst(mkg, bio(0xb090b8, { vc: true, nuc: [[-.5, .2, .4, .85], [.6, .3, .3, .8], [0, .7, -.3, .8], [.1, -.4, .5, .8]], nucC: 0x5a3090, abs: .35, gran: [.9, .75, .2], granC: 0xf0b0c8, bump: [.1, .06, 0, .02], freq: [.35, .9, 1.6, .9], sss: .8, rimStr: .8 }), 2, (i, d) => { d.position.set(i ? 14.5 : -13, 2, -17 - i * 2); d.rotation.y = i ? -.4 : .5; d.scale.setScalar(1.15); }); mk.castShadow = mk.receiveShadow = true; e.group.add(mk);
      sinusoid(e, V3(0, 7.5, -27), Math.PI / 2 + .12, 2.6);
      // 网状纤维
      const rg = cached('retic', () => { const r = X.rng(3), T = []; for (let i = 0; i < 90; i++) { const a = ringPos(8, 30, r).setY(r() * 1.2 - .2), pts = X.walk(a, X.randDir(r).setY((r() - .4) * .6), 5 + r() * 6, 6, .6, r); pts.forEach(p => p.y = clamp(p.y, -.3, 4)); T.push(X.taperTube(pts, () => .022, 26, 5)); } return X.merge(T); }); const rm = mesh(rg, bio(0xd8b0a0, { sss: 1, rimStr: .6 })); e.group.add(rm);
      instFloat(e, X.rbcGeo(true), rbcMat(), 26, 28, { scale: [.6, .72], drift: .4, y0: 2.4 });
      atmosphere(e, { color: 0xffb8a0, bokehColor: 0xff9070 }); light(e, 0xff7048, 60, V3(0, 7, -20)); return e;
    },

    /* ---- 肺泡 ---- */
    lung() {
      const e = baseEnv(26);
      X.mood({ bg: 0x54292e, top: 0x7a4a4c, glow: 0xffc8b8, glowI: .22, fogD: .019, sky: 0xfff0ea, ground: 0x6a2c34, hemiI: .6, key: 0xfff2e8, keyI: 2.5, rim: 0xffd0c8, rimI: 1.8, env: [0xe8ccc4, 0x8a5254, 0x3a161c], bloom: .22, aoTint: 0x5a1820 });
      // 肺泡壁：极薄的上皮下铺满毛细血管网
      const v = X.vor2(9, .85), pk = C3(0xb07870), rd = C3(0x8a2028), hi = C3(0xc89a8c);
      floor(e, 44, (x, z) => { const w = X.simplex(x * .15, 0, z * .15) * .4, q = v(x * .4 + w, z * .4 + w), ed = q[1] - q[0]; return .36 * Math.exp(-ed * ed / .03) - .34 + .4 * X.fbm(x * .06, 0, z * .06, 3) + .1 * (1 - q[0]) * (ed > .2 ? 1 : ed * 5) + Math.max(0, len(x, z) - 25) * .12; },
        (x, z, h, c) => { const w = X.simplex(x * .15, 0, z * .15) * .4, q = v(x * .4 + w, z * .4 + w), ed = q[1] - q[0]; c.lerpColors(pk, hi, q[2] * .7).lerp(rd, Math.exp(-ed * ed / .032) * .95); }, { bump: [.06, .02, 0, .012], freq: [.4, 1, 1.7], deep: 0x8a3038, ssc: 0xff7060, sss: .85, rough: .34, coat: .5, rimStr: .4 }, { rings: 260, segs: 420, bias: 1.25 });
      // 四周：蜂窝状排列的肺泡开口（在展开的平面上求 SDF，再弯成圆筒）
      const wall = cached('alvW', () => { const RR = 30, W = Math.PI * 2 * RR, px = W / 32, py = 5.1, smax = (a, b, k) => -X.smin(-a, -b, k); const HT = [...Array(32 * 32)].map((_, i) => { const s = Math.sin((i % 32) * 127.1 + (i >> 5) * 311.7) * 43758.5; return s - Math.floor(s); }), hs = (i, j) => HT[((j + 16) & 31) * 32 + (i & 31)];
        const f = (x, y, z) => { let d = Math.max(-z - .2 + .5 * X.simplex(x * .15, y * .15, 0), z - 6.4); const jr = Math.round(y / py); for (let j = jr - 1; j <= jr + 1; j++) { const o = (j & 1) * .5, ir = Math.round(x / px - o); for (let i = ir - 1; i <= ir + 1; i++) { const h = hs(i, j), cx = (i + o + (h - .5) * .24) * px, cyy = (j + (hs(i, j + 9) - .5) * .2) * py, r = 2.72 + h * .3; d = smax(d, r - len(x - cx, (y - cyy) * 1.04, (z - 1.2) * .82), .55); } } return d; };
        const g = sdfMesh(f, [-W / 2, -2, -1.2], [W / 2, 17, 6.6], .36, { slack: 1.5, aoR: 1.6, aoS: 1.1, project: 1 }), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i) / RR, r = RR + p.getZ(i); p.setX(i, Math.sin(a + Math.PI) * r); p.setZ(i, Math.cos(a + Math.PI) * r); } g.computeVertexNormals(); return g; });
      const wm = mesh(wall, bio(0xd08c86, { vc: true, side: THREE.DoubleSide, bump: [.1, .05, .09, .015], freq: [.16, .32, 1.2], c2: 0xf0c4b8, deep: 0x8a2a30, cav: .8, sss: 1, back: 1.3, ssc: 0xff7a66, rough: .42, coat: .35, rim: 0xffe0d4, rimStr: .7 })); wm.castShadow = wm.receiveShadow = true; e.group.add(wm);
      // Ⅱ型肺泡细胞：表面短绒毛、内含板层小体（表面活性物质）
      const t2 = []; for (let i = 0; i < 34; i++) t2.push({ p: ringPos(5, 25).setY(-.1), r: rand(.6, .95), fy: .75, c: colorOf(0xf0d0b8, 0xe0b0a0, Math.random()) }); cells(e, 'bla', t2, { mat: cellMat({ nuc: [[.1, .1, .1, .42]], nucC: 0x6a3a80, gran: [1, .8, .16], granC: 0xfff8e0 }) });
      const mvp = []; t2.forEach(q => { for (let i = 0; i < 40; i++) { const d = X.fib(i, 80); mvp.push([q.p.clone().add(V3(d.x * q.r, d.y * q.r * .75, d.z * q.r)), d]); } }); e.group.add(X.inst(M.mvGeo(.13, .016), bio(0xf0d8c8, {}), mvp.length, (i, d) => { d.position.copy(mvp[i][0]); d.quaternion.copy(X.qFrom(UP, mvp[i][1])); }));
      // 肺泡巨噬细胞（“尘细胞”）
      const dust = []; for (let i = 0; i < 3; i++) { const m = mesh(cached('dustM', () => { const r = X.rng(4), pr = [{ a: V3(0, 0, 0), ra: 1, k: .4 }]; for (let k = 0; k < 9; k++) { const d = V3(r() - .5, (r() - .7) * .5, r() - .5).normalize(); pr.push({ a: d.clone().multiplyScalar(.7), b: d.clone().multiplyScalar(1.35 + r() * .5), ra: .45, rb: .14, k: .3 }); } return primMesh(pr, { cell: .075, k: .35, aoR: .3, disp: (x, y, z) => .1 * Math.pow(X.ridged(x * 2, y * 2, z * 2), 4), dispMax: .11 }); }), bio(0xb0bccc, { vc: true, nuc: [[.1, .15, 0, .48]], nucC: 0x3a3070, gran: [1, 1, .14], granC: 0x2a2024, wob: .03, sss: .8, rimStr: .8 })); m.position.copy([V3(-9, .6, -7), V3(10, .6, -11), V3(-3, .6, -19)][i]); m.scale.setScalar(1.2); m.castShadow = m.receiveShadow = true; e.group.add(m); dust.push({ m, v: V3(rand(-1, 1), 0, rand(-1, 1)).multiplyScalar(.3) }); }
      atmosphere(e, { color: 0xfff0e8, bokehColor: 0xffe8e0, opacity: .6, mistO: .09 }); light(e, 0xffe0d0, 50, V3(0, 12, -14));
      onUpdate(e, (t, dt) => { const s = 1 + Math.sin(t * .9) * .012; wm.scale.set(s, 1 + Math.sin(t * .9) * .008, s); dust.forEach(d => { d.m.position.addScaledVector(d.v, dt); d.m.rotation.y += dt * .08; if (d.m.position.length() > 22) d.v.copy(d.m.position).setY(0).normalize().multiplyScalar(-.35); }); }); return e;
    },

    /* ---- 毛细血管 ---- */
    capillary() {
      const e = corridorEnv(5, 100);
      X.mood({ bg: 0x3a0e14, top: 0x3a0e14, glow: 0xff8a68, glowI: .1, fogD: .019, sky: 0xffd0c4, ground: 0x4a1018, hemiI: .55, key: 0xffe4d8, keyI: 1.9, rim: 0xff9a80, rimI: 2, env: [0xd89c90, 0x5a1c22, 0x1e060a], bloom: .24, aoTint: 0x500c14 });
      vesselWall(e, 6.8, 130, -36, { cw: 2, cl: 6.4 });
      flowInst(e, X.rbcGeo(true), rbcMat(), 16, { xr: 3.6, y0: 2.6, y1: 5, z0: -95, z1: 15, speed: 2.6, scale: [1, 1.2], avoid: 3 });
      flowInst(e, M.pltGeo(), pltMat(), 22, { xr: 4, y0: 1.8, y1: 6, z0: -95, z1: 15, speed: 3, scale: [.55, .8] });
      e.sourcePos = V3(0, 0, 10); e.start = V3(0, 0, 4); e.spread = n => { const pts = []; for (let i = 0; i < n; i++) pts.push(V3((i % 2 ? 1 : -1) * rand(2, 3.4), .9, -6 - i * 12)); return pts; };
      atmosphere(e, { n: 220, R: 40, color: 0xffd8c8, bokehColor: 0xff9a88, mist: 0 }); for (const z of [-6, -34, -64]) light(e, 0xff9078, 12, V3(0, 5, z), 30); return e;
    },

    /* ---- 脾脏红髓 ---- */
    spleen() {
      const e = baseEnv(20);
      X.mood({ bg: 0x24101c, top: 0x0e0610, glow: 0xd078a0, glowI: .14, fogD: .027, sky: 0xecccdc, ground: 0x34101e, hemiI: .5, key: 0xffe4e0, keyI: 2.5, rim: 0xd890c8, rimI: 2.2, env: [0xc498ac, 0x3c1828, 0x10040a], bloom: .24, aoTint: 0x3c0c1c });
      cellBed(e, { R: 32, mix: { ery: 4, lym: 4, mye: 1.5, bla: .8 }, h: (x, z) => .5 * X.simplex(x * .08, 2, z * .08) - .2 + Math.max(0, len(x, z) - 18) * .12, under: 0x1e060e });
      // 脾索：网状细胞构成的三维网架
      const cg = cached('cord', () => { const r = X.rng(14), N = []; for (let i = 0; i < 34; i++) N.push(V3((r() - .5) * 17, r() * 8.5 - .6, (r() - .5) * 9)); return primMesh(netPrims(N, 6, 3, t => .13 + .2 * Math.pow(Math.abs(t - .5) * 2, 3), () => .42, .12, r), { cell: .125, k: .45, aoR: .7, disp: (x, y, z) => .04 * X.simplex(x * 1.8, y * 1.8, z * 1.8), dispMax: .05 }); });
      ringPatches(e, cg, bio(0xb8788c, { vc: true, bump: [.08, .03, .02, .02], freq: [.5, 1.2, 2], c2: 0xe0b0a8, sss: .9, ssc: 0xff7090, rough: .42, coat: .3, rimStr: .7 }), [1.75, 2.45, 3.1, 3.75, 4.45, .95, 5.3].map((a, i) => ({ a, r: 19 + (i % 2) * 3.5, y: 0, ry: i % 2 ? Math.PI : 0, s: 1.05 })));
      // 静脉窦：木桶板样的杆状内皮，缝隙间箍着环形纤维
      const st = cached('stave', () => { const pr = []; for (let i = 0; i < 15; i++) { const a = i / 15 * 6.283; pr.push(...chain([...Array(9)].map((_, k) => V3(Math.cos(a + .04 * Math.sin(k * 1.3 + i)) * 2.3, k * 1.15 - .6, Math.sin(a + .04 * Math.sin(k * 1.3 + i)) * 2.3)), t => .29 + .12 * Math.exp(-((t - .3 - (i % 4) * .13) ** 2) / .004), { k: .06, c: i % 2 ? 0xffffff : 0xf0d8d0 })); } for (let k = 0; k < 6; k++) { const c = [...Array(33)].map((_, i) => V3(Math.cos(i / 32 * 6.283) * 2.66, .5 + k * 1.45 + .1 * Math.sin(i), Math.sin(i / 32 * 6.283) * 2.66)); pr.push(...chain(c, () => .075, { k: .05, c: 0xe0a0b0 })); } return primMesh(pr, { cell: .11, k: .08, aoR: .5 }); });
      ringPatches(e, st, bio(0xb0607a, { vc: true, bump: [.06, .02, .02, .02], freq: [.5, 1.2, 2], sss: .9, ssc: 0xff6080, rough: .4, coat: .35, rimStr: .7 }), [2.1, 2.85, 3.5, 4.2].map((a, i) => ({ a, r: 23 + (i % 2) * 2, y: -.4, s: 1 })));
      // 巨噬细胞（结局动画用，children[0] = 细胞体）
      const mg = cached('splM', () => { const r = X.rng(77), pr = [{ a: V3(0, 0, 0), ra: 2.6, k: 1 }]; for (let i = 0; i < 12; i++) { const d = X.fib(i, 12).add(X.randDir(r).multiplyScalar(.4)).normalize(); d.y *= .7; const L = 3.4 + r() * 1.6, s = V3(-d.z, 0, d.x).normalize(); pr.push({ a: d.clone().multiplyScalar(1.6), b: d.clone().multiplyScalar(L * .85), ra: 1.2, rb: .55, k: .9 }); for (const q of [-1, 1]) pr.push({ a: d.clone().multiplyScalar(L * .8), b: d.clone().multiplyScalar(L + r()).addScaledVector(s, q * .6), ra: .45, rb: .12, k: .4 }); } return primMesh(pr, { cell: .16, k: .9, aoR: .8, disp: (x, y, z) => .22 * Math.pow(X.ridged(x * .9, y * .9, z * .9), 4) + .05 * X.simplex(x * 1.7, y * 1.7, z * 1.7), dispMax: .27 }); });
      const Mc = new THREE.Group(); Mc.add(mesh(mg, bio(0xa898c0, { vc: true, cut: false, bump: [.12, .08, 0, .03], freq: [.25, .6, 1.2, .6], nuc: [[-.5, .4, .6, 1.15], [.6, .5, .6, 1.05]], nucC: 0x4a3088, abs: .25, gran: [1, .42, .3], granC: 0x7a3c20, wob: .06, wobF: .6, sss: .8, ssc: 0xc090ff, rimStr: .8, rough: .4 }))); X.shadows(Mc); Mc.position.set(-13, 2.8, -10); e.group.add(Mc); e.macrophage = Mc;
      // 衰老红细胞：表面皱缩成棘
      const ech = cached('echino', () => { const g = X.rbcGeo().clone(), p = g.attributes.position, S = [...Array(46)].map((_, i) => X.fib(i, 46)); for (let i = 0; i < p.count; i++) { const q = V3(p.getX(i), p.getY(i) * 1.5, p.getZ(i)), n = q.clone().normalize(); let a = 0; for (const s of S) a = Math.max(a, Math.exp((n.dot(s) - 1) * 170)); const k = 1 + a * .17; p.setXYZ(i, p.getX(i) * k, p.getY(i) * 1.25 * k, p.getZ(i) * k); } return X.smoothNormals(g); });
      instFloat(e, ech, M.rbcMat({ sss: .7 }), 26, 22, { scale: [.9, 1.05], drift: .35, y0: 2, y1: 5.5, color: () => colorOf(0xffffff, 0xa87888, Math.random()) }); instFloat(e, X.rbcGeo(true), rbcMat(), 30, 26, { scale: [.85, 1], drift: .35, y0: 2.4, y1: 7 });
      atmosphere(e, { R: 26, color: 0xf0c0d8, bokehColor: 0xe090c0 }); light(e, 0xe07090, 50, V3(0, 7, -14)); return e;
    },

    /* ---- 血管 ---- */
    vessel() {
      const e = corridorEnv(7, 110); e.flow = 2.2;
      X.mood({ bg: 0x380d13, top: 0x380d13, glow: 0xff8a68, glowI: .1, fogD: .0165, sky: 0xffd0c4, ground: 0x4a1018, hemiI: .55, key: 0xffe4d8, keyI: 2, rim: 0xff9a80, rimI: 2.1, env: [0xd89c90, 0x5a1c22, 0x1e060a], bloom: .24, aoTint: 0x500c14 });
      vesselWall(e, 9.5, 150, -42);
      flowInst(e, X.rbcGeo(), rbcMat(), 34, { xr: 6, y0: 2.8, y1: 8.5, z0: -40, z1: 20, speed: 5, scale: [.95, 1.12], avoid: 3.4 }); flowInst(e, X.rbcGeo(true), rbcMat(), 130, { xr: 6.8, y0: 1.5, y1: 9.5, z0: -108, z1: -20, speed: 5, scale: [.95, 1.12] });
      flowInst(e, M.pltGeo(), pltMat(), 46, { xr: 6.5, y0: 1, y1: 8.5, z0: -105, z1: 20, speed: 5.4, scale: [.5, .8] });
      // 贴壁滚动的白细胞
      const wg = cached('wbc', () => X.starGeo(80, d => 1 + .05 * X.fbm(d.x * 2, d.y * 2, d.z * 2, 3) + .07 * Math.pow(X.ridged(d.x * 3.4, d.y * 3.4, d.z * 3.4), 4))), wm = M.wbcMat(); for (let i = 0; i < 5; i++) { const w = mesh(wg, wm); w.castShadow = w.receiveShadow = true; w.position.set((i % 2 ? 1 : -1) * rand(5.4, 6.2), 1.1, -10 - i * 18); w.scale.setScalar(1.15); w.userData.v = rand(1, 2); e.group.add(w); onUpdate(e, (t, dt) => { w.position.z -= w.userData.v * dt; w.rotation.x -= w.userData.v * dt * .8; if (w.position.z < -100) w.position.z = 15; }); }
      atmosphere(e, { n: 260, R: 40, color: 0xffd8c8, bokehColor: 0xff9a88, mist: 0 }); for (const z of [-8, -40, -76]) light(e, 0xff9078, 40, V3(0, 8, z), 46); return e;
    },

    /* ---- 感染灶 ---- */
    infection() {
      const e = baseEnv(26);
      X.mood({ bg: 0x2a2018, top: 0x120e0a, glow: 0xc8b868, glowI: .13, fogD: .024, sky: 0xf4e8d8, ground: 0x2c1c14, hemiI: .5, key: 0xfff0dc, keyI: 2.5, rim: 0xe0cc90, rimI: 2.1, env: [0xccb8a0, 0x3c2c20, 0x100a08], bloom: .24, aoTint: 0x2c1c0a });
      cellBed(e, { mix: { tis: 6, mye: 2.6, bla: 1.6, ery: .8 }, step: 1.35, size: [.6, .95], h: (x, z) => .7 * X.simplex(x * .07, 5, z * .07) - .3 + Math.max(0, len(x, z) - 22) * .12, under: 0x1a1408 });
      // 菌落：杆菌聚成堆，外裹生物膜黏液
      const cols = [[-10, -9], [9, -12], [-2, -17], [17, -5], [-19, 2], [13, 9], [-14, 13], [4, -24], [-20, -16], [22, -17]].map(([x, z]) => V3(x, .2, z)), bl = []; cols.forEach(c => { for (let i = 0; i < 34; i++) { const d = X.randDir(), r = Math.pow(Math.random(), .5) * 2.4; bl.push(V3(c.x + d.x * r, .15 + Math.abs(d.y) * r * .55, c.z + d.z * r)); } });
      const b = X.inst(bacGeoS(), bacMatS(0x8a9c48), bl.length, (i, d) => { d.position.copy(bl[i]); d.rotation.set(rand(-.6, .6) + 1.57, rand(0, 6), rand(0, 6)); d.scale.setScalar(rand(.85, 1.2)); return colorOf(0xffffff, 0xd0c070, Math.random()); }); b.castShadow = b.receiveShadow = true; e.group.add(b);
      const sl = X.inst(cached('slime', () => X.starGeo(64, d => 1 + .16 * X.fbm(d.x * 1.5, d.y * 1.5, d.z * 1.5, 3))), bio(0xc0c870, { film: [.08, .6, 1.8], bump: [.06, .02, 0, .01], rough: .12, coat: 1, sss: .8, rimStr: .7 }), cols.length, (i, d) => { d.position.copy(cols[i]).setY(.1); d.rotation.y = i; d.scale.set(3, 1.8, 3); }); sl.renderOrder = 5; e.group.add(sl);
      // 链球菌
      const ch = []; for (let k = 0; k < 14; k++) smoothPts(X.walk(ringPos(6, 26).setY(.4), X.randDir().setY(.05), 5, 6, .7), 15).forEach(p => ch.push(p)); const st = X.inst(X.cellGeo(1, 1, .04), bio(0xb8a860, { sss: .9, coat: .4, rimStr: .7 }), ch.length, (i, d) => { d.position.copy(ch[i]); d.position.y = Math.max(.3, d.position.y); d.scale.setScalar(.2); }); st.castShadow = true; e.group.add(st);
      // 中性粒细胞胞外诱捕网（NETs）：DNA 细丝 + 颗粒蛋白
      const ng = cached('nets', () => { const r = X.rng(21), N = []; for (let i = 0; i < 46; i++) N.push(V3((r() - .5) * 11, r() * 4.6 - .4, (r() - .5) * 7)); return primMesh(netPrims(N, 4.4, 4, () => .038, () => .06, .1, r), { cell: .062, k: .12, pad: .2 }); });
      ringPatches(e, ng, bio(0xc8d0d8, { vc: true, sss: 1, emissive: 0x6878a0, emI: .22, rimStr: .9 }), [{ a: 2.5, r: 15 }, { a: 3.9, r: 17 }, { a: 5.1, r: 19 }, { a: 1.3, r: 20 }]);
      const dots = []; for (let i = 0; i < 260; i++) { const a = [2.5, 3.9, 5.1, 1.3][i % 4], r = 15 + (i % 4) * 1.6; dots.push(V3(Math.sin(a) * r + rand(-5, 5), rand(.2, 4), Math.cos(a) * r + rand(-3.5, 3.5))); } e.group.add(X.inst(sph(10, 8), bio(0xb868c0, { emissive: 0x8030a0, emI: .3 }), dots.length, (i, d) => { d.position.copy(dots[i]); d.scale.setScalar(rand(.04, .1)); }));
      // 脓：死亡的中性粒细胞
      const pus = []; for (let i = 0; i < 30; i++) pus.push({ p: ringPos(7, 26).setY(.35), r: rand(.75, 1.05), c: colorOf(0xe0d0a0, 0xc8b080, Math.random()) }); cells(e, 'mye', pus, { amp: .16, g: 4 });
      instFloat(e, bacGeoS(), bacMatS(0x8a9c48), 34, 26, { drift: 1, spin: 1, y0: 2, y1: 6 }); instFloat(e, M.proteinGeo(11, .5), M.protMat(0xe0a840, .35, { cut: true }), 22, 26, { scale: [.4, .6], drift: .8 });
      atmosphere(e, { color: 0xf4e8c8, bokehColor: 0xe0d098 }); light(e, 0xe0b070, 45, V3(0, 8, -14)); return e;
    },

    /* ---- 大脑皮层 ---- */
    cortex() {
      const e = baseEnv(26);
      X.mood({ bg: 0x0a1222, top: 0x04060e, glow: 0x5a88d8, glowI: .13, fogD: .024, sky: 0xc0d4f4, ground: 0x0c1020, hemiI: .45, key: 0xdce8ff, keyI: 2.1, rim: 0x78b0ff, rimI: 2.4, env: [0x90a8d0, 0x182440, 0x05070e], bloom: .34, aoTint: 0x080c20 });
      // 神经毡：纵横交织的轴突与树突
      const np = cached('neuropil', () => { const r = X.rng(6), T = [], c = [0x7894c0, 0x5c80b0, 0x9a80b0, 0x5c9ca8, 0xb89470]; for (let i = 0; i < 1150; i++) { const a = ringPos(0, 36, r).setY(-1.6 + r() * 1.4), L = 6 + r() * 11, pts = X.walk(a, X.randDir(r).setY((r() - .5) * .12), L, 7, .42, r); pts.forEach(p => p.y = clamp(p.y, -1.7, -.1)); const w = .05 + r() * r() * r() * .3, ph = r() * 9; T.push(X.paint(X.taperTube(pts, t => w * Math.min(1, Math.min(t, 1 - t) * 9 + .02) * (1 + .35 * Math.pow(Math.max(0, Math.sin(t * L * 2.4 + ph)), 6)), Math.round(L * 2.3), 6), new THREE.Color(c[Math.floor(r() * 5)]).multiplyScalar(lerp(.35, 1, clamp((a.y + 1.6) / 1.2, 0, 1))))); } return X.merge(T); });
      const nm = mesh(np, bio(0xffffff, { vc: true, bump: [.03, .02, 0, .012], freq: [.6, 1.6, 2.4], sss: .8, rough: .42, coat: .3, rimStr: .6, cut: false })); nm.receiveShadow = nm.castShadow = true; e.group.add(nm);
      const u = mesh(new THREE.CircleGeometry(70, 48).rotateX(-Math.PI / 2), bio(0x1a2438, { bump: [.1, .03, 0, .02], freq: [.2, .55, 1.1], cut: false })); u.position.y = -1.7; e.group.add(u);
      // 锥体神经元：多个形态变体，实例化
      const vs = [0, 1, 2].map(k => cached('cn' + k, () => M.neuronParts({ somaR: .95, nDend: 6, seed: 60 + k, reach: 1.5, depth: 2, spines: true, cell: .088, axon: 1.6 }))), axons = [], tint = [0xffffff, 0xc8e0ff, 0xe0c8f0, 0xa8e8e8]; const NM = M.neuronMat(0x4a88c8, { emissive: 0x16407a, emI: .22, rim: 0xa8d8ff }), SM = bio(0x78a8d8, { emissive: 0x16407a, emI: .2, rimStr: .8 });
      vs.forEach((N, k) => { const L = []; for (let i = 0; i < 6; i++) { let p; for (let q = 0; q < 40; q++) { p = awayPos(9, 31); if (Math.abs(p.x) > 6.5 || p.z > 6) break; } const d = new THREE.Object3D(); d.position.set(p.x, rand(.9, 5.5) * (p.length() > 18 ? 1.2 : .6), p.z); d.rotation.set(rand(-.35, .35), rand(0, 6), rand(-.35, .35)); d.scale.setScalar(rand(.95, 1.4)); d.updateMatrix(); L.push(d); axons.push(X.walk(V3(0, -.35, 3).applyMatrix4(d.matrix), V3(rand(-1, 1), -.3, rand(-1, 1)), rand(11, 18), 7, .3)); }
        const put = (i, d) => { d.position.copy(L[i].position); d.rotation.copy(L[i].rotation); d.scale.copy(L[i].scale); return tint[(k + i) % 4]; }, m = X.inst(N.geo, NM, 6, put); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; e.group.add(m);
        const sp = N.spines.filter((_, i) => i % 2 === 0), q = new THREE.Object3D(), mm = new THREE.InstancedMesh(cached('spS', () => new THREE.LatheGeometry([[.02, -.01], [.014, .05], [.036, .09], [.0001, .125]].map(([x, y]) => new THREE.Vector2(x, y)), 6)), SM, sp.length * 6); L.forEach((l, i) => sp.forEach((s, j) => { q.position.copy(s.p); q.quaternion.copy(X.qFrom(UP, s.n)); q.updateMatrix(); mm.setMatrixAt(i * sp.length + j, q.matrix.premultiply(l.matrix)); })); mm.frustumCulled = false; e.group.add(mm); });
      // 有髓轴突 + 郎飞结 + 奔跑的动作电位
      const am = bio(0x5a90c8, { emissive: 0x16407a, emI: .25, rimStr: .7 }); const ax = mesh(X.merge(axons.map(p => X.taperTube(p, () => .085, 70, 8))), am); ax.castShadow = true; e.group.add(ax); const my = []; axons.forEach(p => { const cv = new THREE.CatmullRomCurve3(p), n = Math.floor(cv.getLength() / 1.75); for (let i = 0; i < n; i++) { const t = (i + .6) / n; if (t < .98) my.push({ p: cv.getPointAt(t), d: cv.getTangentAt(t) }); } }); const mm = X.inst(M.myelinGeo(), M.myelinMat({ cut: true }), my.length, (i, d) => { d.position.copy(my[i].p); d.quaternion.copy(X.qFrom(UP, my[i].d)); d.scale.set(.21, .76, .21); }); mm.castShadow = mm.receiveShadow = true; e.group.add(mm);
      const aps = axons.map(p => { const s = X.glowSprite(0xffd890, 1.5, .9); e.group.add(s); return { s, cv: new THREE.CatmullRomCurve3(p), o: rand(0, 1), v: rand(.2, .38) }; });
      // 小血管 + 星形胶质细胞（终足贴着血管壁）
      const vc = new THREE.CatmullRomCurve3([...Array(11)].map((_, k) => V3(-35 + k * 7, 3.4 + Math.sin(k) * .8, -30 + Math.cos(k * .8) * 2.5))); const vg = X.taperTube(vc, t => .85 + .06 * Math.sin(t * 40), 180, 24), vm = mesh(vg, bio(0xa04048, { bump: [.05, .012, 0, .004], freq: [.5, .9, 1.8], sss: 1, ssc: 0xff5040, rough: .36, coat: .4, rimStr: .7 })); vm.castShadow = vm.receiveShadow = true; e.group.add(vm);
      const ag = cached('astro', () => { const r = X.rng(33), pr = [{ a: V3(0, 0, 0), ra: .5, k: .3 }]; for (let i = 0; i < 13; i++) { const d = X.fib(i, 13).add(X.randDir(r).multiplyScalar(.3)).normalize(), p = smoothPts(X.walk(d.clone().multiplyScalar(.35), d, 1.6 + r() * .9, 4, .5, r), 8); pr.push(...chain(p, t => lerp(.17, .07, t), { k: .12 })); for (let k = 0; k < 2; k++) { const s = p[3 + k * 2], q = smoothPts(X.walk(s, d.clone().add(X.randDir(r).multiplyScalar(.9)).normalize(), .9, 3, .5, r), 5); pr.push(...chain(q, t => lerp(.085, .05, t), { k: .07 })); } } return primMesh(pr, { cell: .06, k: .25, aoR: .3 }); }); const ap = [.18, .36, .52, .7, .85].map(t => vc.getPointAt(t).add(V3(rand(-1, 1), 2.1, rand(.5, 1.5)))).concat([V3(-15, 2.2, 3), V3(18, 2.6, -3), V3(9, 2, 17)]); const as = X.inst(ag, bio(0xc89868, { vc: true, nuc: [[0, 0, 0, .32]], nucC: 0x4a3060, sss: .9, ssc: 0xffa050, emissive: 0x804010, emI: .18, rim: 0xffd8a0, rimStr: .8 }), ap.length, (i, d) => { d.position.copy(ap[i]); d.rotation.set(rand(0, 6), rand(0, 6), 0); d.scale.setScalar(rand(.9, 1.2)); }); as.castShadow = as.receiveShadow = true; e.group.add(as);
      // 放射状胶质纤维（神经元迁移的“梯子”）
      const rg = []; for (let i = 0; i < 13; i++) { const b = awayPos(13, 32), pts = []; for (let k = 0; k <= 7; k++) pts.push(V3(b.x + Math.sin(k * .8 + i) * .5, k * 3 - 1.5, b.z + Math.cos(k * .7 + i) * .5)); rg.push(X.taperTube(pts, t => .13 + .5 * Math.exp(-((t - .12) ** 2) / .0012), 90, 10)); } const rm = mesh(X.merge(rg), bio(0x6a78a8, { bump: [.04, .02, .02, .02], sss: .9, rimStr: .8 })); rm.castShadow = true; e.group.add(rm);
      atmosphere(e, { n: 420, R: 34, color: 0xb0d0ff, bokehColor: 0x88b4ff, size: .09, mistO: .07 }); light(e, 0x5088e0, 60, V3(0, 9, -16)); light(e, 0xffb070, 18, V3(12, 5, -10), 26);
      onUpdate(e, t => aps.forEach(a => { const k = (t * a.v + a.o) % 1; a.s.position.copy(a.cv.getPointAt(k)); a.s.material.opacity = Math.sin(k * Math.PI) * .9; })); return e;
    },

    /* ---- 小肠上皮（俯视刷状缘） ---- */
    epithelium() {
      const e = baseEnv(26);
      X.mood({ bg: 0x2a170c, top: 0x0e0704, glow: 0xffa860, glowI: .15, fogD: .021, sky: 0xffe4cc, ground: 0x34180a, hemiI: .5, key: 0xfff0dc, keyI: 2.6, rim: 0xffb078, rimI: 2.1, env: [0xdcb898, 0x442618, 0x120804], bloom: .22, aoTint: 0x3c1808 });
      const S = 3.7, v = X.vor2(23, .62), a = C3(0xc88850), b = C3(0xa86040), dk = C3(0x4a2010), gob = C3(0xe8dcc8);
      const H = (x, z) => { const q = v(x / S, z / S), ed = q[1] - q[0], g = q[2] > .9; return -.3 + .42 * X.sstep(0, .3, ed) + (g ? .55 * Math.exp(-q[0] * q[0] * 9) : 0) + .5 * X.simplex(x * .05, 1, z * .05) + Math.max(0, len(x, z) - 24) * .1; };
      floor(e, 46, H, (x, z, h, c) => { const q = v(x / S, z / S), ed = q[1] - q[0]; c.lerpColors(a, b, q[2] * 1.05 % 1); if (q[2] > .9) c.lerp(gob, Math.exp(-q[0] * q[0] * 8)); c.lerp(dk, 1 - X.sstep(0, .13, ed)); }, { bump: [.05, .05, 0, .02], freq: [.5, 1.4, 2.2], deep: 0x6a3018, ssc: 0xff9050, rough: .5, coat: .2 }, { rings: 260, segs: 420, bias: 1.2 });
      // 微绒毛地毯
      const pts = [], st = .27; for (let j = -120; j <= 120; j++) for (let i = -110; i <= 110; i++) { const x = (i + (j & 1) * .5) * st + rand(-.05, .05), z = j * st * .866 + rand(-.05, .05); if (len(x, z) > 27) continue; const q = v(x / S, z / S); if (q[1] - q[0] < .1 || (q[2] > .9 && q[0] < .42)) continue; pts.push([x, z, q[2]]); } const c = new THREE.Color();
      const mv = X.inst(cached('mvL', () => new THREE.LatheGeometry([[.075, 0], [.062, .3], [.045, .37], [.0001, .4]].map(([x, y]) => new THREE.Vector2(x, y)), 5)), bio(0xffffff, { bump: [0, 0, 0, 0], mot: [.3, 0], sss: .9, ssc: 0xffa860, rough: .5, coat: .1, rimStr: .45, cut: false }), pts.length, (i, d) => { const [x, z, id] = pts[i]; d.position.set(x, H(x, z) - .04, z); d.rotation.set(rand(-.1, .1), rand(0, 6), rand(-.1, .1)); d.scale.y = rand(.8, 1.2); return c.lerpColors(a, b, id * 1.05 % 1).multiplyScalar(rand(1.02, 1.3)); }); mv.receiveShadow = true; e.group.add(mv);
      // 紧密连接：细胞交界处的细线（顶点颜色之外再加一圈微粒带）
      // 杯状细胞喷出的黏液 + 共生菌
      const gb = []; for (let k = 0; k < 900 && gb.length < 30; k++) { const p = ringPos(6, 27), q = v(p.x / S, p.z / S); if (q[2] > .9) { const o = V3(p.x + q[3] * S, 0, p.z + q[4] * S); if (gb.every(g => g.distanceTo(o) > 1.5)) gb.push(o.setY(0)); } } const ml = []; gb.forEach(g => { for (let i = 0; i < 9; i++) ml.push({ p: g.clone().add(V3(rand(-.5, .5), H(g.x, g.z) + rand(0, .6), rand(-.5, .5))), r: rand(.18, .42) }); }); const mu = X.inst(X.cellGeo(2, 1, .05), bio(0xe0d8c8, { sss: 1, rough: .14, coat: .9, rimStr: .8, bump: [.03, 0, 0, .004] }), ml.length, (i, d) => { d.position.copy(ml[i].p); d.scale.setScalar(ml[i].r); }); mu.castShadow = mu.receiveShadow = true; e.group.add(mu);
      const film = cached('mucus', () => { const r = X.rng(2), T = []; for (let i = 0; i < 26; i++) { const pp = X.walk(ringPos(8, 28, r).setY(1.4 + r() * 1.6), X.randDir(r).setY(.02), 7 + r() * 8, 6, .5, r); pp.forEach(q => q.y = clamp(q.y, 1.1, 3.4)); T.push(X.taperTube(pp, t => .035 + .05 * Math.max(0, Math.sin(t * 11 + i)), 60, 7)); } return X.merge(T); }); const fm = mesh(film, bio(0xf0e4d0, { film: [.16, .6, 1.6], rough: .12, coat: 1, bump: [.02, 0, 0, .004] })); fm.renderOrder = 5; e.group.add(fm);
      instFloat(e, bacGeoS(), bacMatS(0x98a860), 38, 27, { y0: 2, y1: 6.5, scale: [.8, 1.15], drift: .5 });
      atmosphere(e, { color: 0xffe4c8, bokehColor: 0xffc890 }); light(e, 0xffa860, 45, V3(0, 8, -15)); return e;
    },

    /* ---- 细胞核内部 ---- */
    nucleus() {
      const e = baseEnv(24);
      X.mood({ bg: 0x1d1230, top: 0x0c0718, glow: 0xa880d8, glowI: .14, fogD: .024, sky: 0xd4c8f4, ground: 0x180e2c, hemiI: .5, key: 0xffeae4, keyI: 2.3, rim: 0xd0a0f0, rimI: 2.3, env: [0xa898d0, 0x281c48, 0x080510], bloom: .3, aoTint: 0x140828 });
      const a = C3(0x3c2c54), b = C3(0x6c4470); floor(e, 40, (x, z) => .7 * X.fbm(x * .1, 0, z * .1, 4) + .35 * Math.pow(X.ridged(x * .22, 3, z * .22), 3) - .75 + Math.max(0, len(x, z) - 22) * .16, (x, z, h, c) => c.lerpColors(a, b, clamp(h + .7, 0, 1)), { bump: [.12, .05, 0, .008], freq: [.25, .5, 1.3], deep: 0x201030, cav: .95, ssc: 0xb070c8, sss: .5, rough: .5 });
      // 核膜内面与核孔复合体（八重对称：胞质环、辐条、核篮）
      const dome = mesh(X.bumpy(new THREE.SphereGeometry(35, 90, 60), .5, .2), bio(0x54407c, { side: THREE.BackSide, bump: [.2, .1, 0, .03], freq: [.12, .4, .9], sss: .5, rough: .5, cut: false })); e.group.add(dome);
      const npc = cached('npc', () => { const pr = []; for (let k = 0; k < 8; k++) { const t = k / 8 * 6.283, d = V3(Math.cos(t), Math.sin(t), 0), t2 = t + .39; pr.push({ a: d.clone().multiplyScalar(1.1), ra: .34, k: .14 }, { a: V3(Math.cos(t2) * 1.1, Math.sin(t2) * 1.1, 0), ra: .26, k: .14 }, { a: d.clone().multiplyScalar(1), b: d.clone().multiplyScalar(.5), ra: .13, rb: .1, k: .08 }); pr.push(...chain(smoothPts([d.clone().multiplyScalar(1.05), d.clone().multiplyScalar(.95).setZ(.8), d.clone().multiplyScalar(.5).setZ(1.6)], 5), () => .075, { k: .05 })); } pr.push(...chain([...Array(17)].map((_, i) => V3(Math.cos(i / 16 * 6.283) * .48, Math.sin(i / 16 * 6.283) * .48, 1.62)), () => .09, { k: .06 })); return primMesh(pr, { cell: .075, k: .14, aoR: .4 }); });
      e.group.add(X.inst(npc, bio(0xa890d0, { vc: true, sss: .8, rimStr: .8 }), 90, (i, d) => { const q = X.fib(i, 180).add(X.randDir().multiplyScalar(.05)).normalize(); q.y = Math.abs(q.y); d.position.copy(q).multiplyScalar(34); d.lookAt(0, 0, 0); d.scale.setScalar(1.15); }));
      // 核仁：颗粒区包着致密纤维区
      const nl = mesh(cached('nlo', () => { const r = X.rng(3), pr = [{ a: V3(0, 0, 0), ra: 4.2 }]; for (let i = 0; i < 16; i++) pr.push({ a: X.randDir(r).multiplyScalar(3.6 + r()), ra: 1.5 + r() * 1.1 }); return primMesh(pr, { cell: .3, k: 1.2, aoR: 1.6, disp: (x, y, z) => .35 * X.fbm(x * .8, y * .8, z * .8, 3), dispMax: .4 }); }), bio(0x7a4490, { vc: true, bump: [.15, .16, 0, .04], freq: [.25, .6, 1.4], cav: .9, sss: .7, ssc: 0xe070d0, rimStr: .7 })); nl.position.set(-16, 3.4, -17); nl.castShadow = nl.receiveShadow = true; e.group.add(nl);
      // 染色质：核小体（组蛋白八聚体 + 缠绕 1.7 圈的 DNA 双链）串成纤维
      const nuc = cached('nucleosome', () => { const oct = []; for (let k = 0; k < 8; k++) { const t = k / 4 * 6.283 + (k > 3 ? .5 : 0); oct.push({ a: V3(Math.cos(t) * .17, k > 3 ? .1 : -.1, Math.sin(t) * .17), ra: .155, k: .06 }); } const parts = [X.paint(primMesh(oct, { cell: .055, k: .06 }), 0xffffff)]; for (const o of [0, .1]) { const p = []; for (let k = 0; k <= 40; k++) { const t = k / 40 * 6.283 * 1.7; p.push(V3(Math.cos(t) * .37, -.19 + k / 40 * .28 + o + .02 * Math.sin(t * 9 + o * 31), Math.sin(t) * .37)); } parts.push(X.paint(X.taperTube(p, () => .05, 44, 5), o ? 0xffe0a8 : 0xf0c078)); } parts.forEach(g => g.deleteAttribute('uv')); return X.merge(parts); });
      const beads = [], dna = [], cols = [0x9a80d8, 0xd07898, 0x68a8c8, 0x8890d8]; for (let i = 0; i < 17; i++) { const s = ringPos(i < 5 ? 7 : 10, 25), pts = []; let p = V3(s.x, rand(.2, 1.4) + (s.length() > 16 ? rand(0, 4) : 0), s.z), d = X.randDir().setY(0).normalize(); for (let k = 0; k < 9; k++) { pts.push(p.clone()); d.add(X.randDir().multiplyScalar(.9)).setY(d.y * .3).normalize(); p = p.clone().addScaledVector(d, 2.6); p.y = clamp(p.y, .1, 6); if (p.length() < 5) p.setLength(6); }
        const cv = new THREE.CatmullRomCurve3(pts), L = cv.getLength(), z = []; for (let s = 0, n = 0; s < L; s += .37, n++) { const q = cv.getPointAt(s / L), t = cv.getTangentAt(s / L), u = UP.clone().cross(t).normalize(), w = t.clone().cross(u), a = n * 2.15; q.addScaledVector(u, Math.cos(a) * .42).addScaledVector(w, Math.sin(a) * .42); z.push(q); beads.push({ p: q, t, a, c: cols[i % 4] }); } dna.push(X.taperTube(z, () => .042, z.length * 5, 5)); }
      const dm = mesh(X.merge(dna), bio(0xe0b070, { sss: .8, emissive: 0x704010, emI: .15 })); dm.castShadow = true; e.group.add(dm); const nm = X.inst(nuc, bio(0xffffff, { vc: true, bump: [.02, .02, 0, .02], freq: [1, 2, 3], sss: .8, rough: .4, coat: .3, rimStr: .7 }), beads.length, (i, d) => { const q = beads[i]; d.position.copy(q.p); d.quaternion.copy(X.qFrom(UP, X.randDir().addScaledVector(q.t, .7).normalize())); return q.c; }); nm.castShadow = nm.receiveShadow = true; e.group.add(nm);
      instFloat(e, M.proteinGeo(61, .6, 0xffb0c0), M.protMat(0xa878c8, .12, { cut: true }), 40, 26, { scale: [.5, 1.1], drift: .4, y0: 1.8, y1: 8 });
      atmosphere(e, { n: 420, R: 28, color: 0xd0c0ff, bokehColor: 0xb0a0ff, mistO: .07 }); light(e, 0x8868e0, 55, V3(0, 10, -14)); light(e, 0xff80a0, 14, V3(-12, 4, -10), 24); return e;
    },

    /* ---- 小肠绒毛 ---- */
    villus() {
      const e = baseEnv(18);
      X.mood({ bg: 0x3a1c14, top: 0x180a06, glow: 0xffa078, glowI: .18, fogD: .021, sky: 0xffe4d4, ground: 0x4a1c10, hemiI: .5, key: 0xffeedd, keyI: 2.6, rim: 0xffb090, rimI: 2.2, env: [0xe0b8a4, 0x5a2c20, 0x180806], bloom: .22, aoTint: 0x4a180c });
      const pits = []; for (let k = 0; k < 400 && pits.length < 20; k++) { const p = ringPos(4.5, 26); if (pits.every(q => q.distanceTo(p) > 4.4)) pits.push(p); } const v = X.vor2(4, .8), a = C3(0xc87c64), b = C3(0xb06050), dk = C3(0x541c18); const near = (x, z) => { let d = 9; for (const p of pits) d = Math.min(d, len(p.x - x, p.z - z)); return d; };
      floor(e, 40, (x, z) => { const d = near(x, z), q = v(x * 1.15, z * 1.15); return -1.7 * Math.exp(-d * d / .5) + .3 * Math.exp(-((d - 1.25) ** 2) / .22) + .07 * X.sstep(0, .3, q[1] - q[0]) + .6 * X.fbm(x * .09, 0, z * .09, 3) - .25 + Math.max(0, len(x, z) - 20) * .06; }, (x, z, h, c) => { const d = near(x, z), q = v(x * 1.15, z * 1.15); c.lerpColors(a, b, q[2]); if (q[2] > .92) c.lerp(C3(0xf0dcc8), .7); c.lerp(dk, (1 - X.sstep(0, .14, q[1] - q[0])) * .6 + .85 * Math.exp(-d * d / .55)); }, { bump: [.05, .03, 0, .014], freq: [.5, 1.6, 2.4], ssc: 0xff7a58, rough: .4, coat: .4 }, { rings: 300, segs: 460, bias: 1.25 });
      // 绒毛：指状突起，表面铺满吸收细胞与白色杯状细胞，带横向皱褶
      const vil = k => cached('vil' + k, () => { const h = 8.5 + k * 1.6, nu = 88, nv = 170, P = [], C = [], I = [], w = X.vor2(k + 40, .8, 16), ca = C3(0xd89078), cb = C3(0xc07060), cg = C3(0xf4e4d0), cd = C3(0x702a24), c = new THREE.Color(); for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const t = j / nv, th = i / nu * 6.283, cap = t > .86 ? Math.sqrt(Math.max(0, 1 - ((t - .86) / .14) ** 2)) : 1, R0 = (1.5 - t * .35 + .5 * Math.pow(1 - t, 6)) * (1 + .12 * Math.cos(th * 2 + k)), cx = Math.sin(t * 3 + k) * .5, cz = Math.cos(t * 2.4 + k * 2) * .45, q = w(i / nu * 16, t * h * 1.75), ed = q[1] - q[0], cr = Math.pow(Math.max(0, Math.sin(t * h * 1.9 + .6 * Math.sin(th + k) + k)), 2) * .1; const g = q[2] > .9, r = cap * (R0 - .11 + .07 * X.sstep(0, .3, ed) - cr + (g ? .09 * Math.exp(-q[0] * q[0] * 10) : 0)); P.push(cx + Math.cos(th) * r, t * h - (1 - cap) * .1, cz + Math.sin(th) * r); c.lerpColors(ca, cb, q[2]); if (g) c.lerp(cg, Math.exp(-q[0] * q[0] * 7) * .9); c.lerp(cd, (1 - X.sstep(0, .13, ed)) * .55 + cr * 3); c.multiplyScalar(lerp(.45, 1.05, X.sstep(0, .4, t))); C.push(c.r, c.g, c.b); } for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const o = j * (nu + 1) + i, q = o + nu + 1; I.push(o, q, o + 1, q, q + 1, o + 1); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); return X.smoothNormals(g); });
      const vm = bio(0xffffff, { vc: true, bump: [.05, .03, 0, .014], freq: [.4, 1.5, 2.4], sss: 1, back: 1.3, ssc: 0xff7a58, rough: .38, coat: .4, rim: 0xffd8c0, rimStr: .85 }); [0, 1, 2].forEach(k => { const L = []; for (let t = 0; t < 400 && L.length < (k ? 15 : 13); t++) { const p = awayPos(19.5, 37); if (L.every(q => q.distanceTo(p) > 4)) L.push(p); } const m = X.inst(vil(k), vm, L.length, (i, d) => { d.position.copy(L[i]).setY(-.3); d.rotation.set(rand(-.12, .12), rand(0, 6), rand(-.12, .12)); d.scale.setScalar(rand(.9, 1.15)); }); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; e.group.add(m); });
      const sm = X.inst(vil(0), vm, 22, (i, d) => { let p; for (let t = 0; t < 30; t++) { p = ringPos(5, 18); if (near(p.x, p.z) > 1.7) break; } d.position.copy(p).setY(-.25); d.rotation.set(rand(-.15, .15), rand(0, 6), rand(-.15, .15)); const s = rand(.32, .5); d.scale.set(s, s * rand(.55, .8), s); }); sm.castShadow = sm.receiveShadow = true; e.group.add(sm); // 近处的矮绒毛
      const cy = cached('chyme', () => bumpy(new THREE.SphereGeometry(.25, 22, 16), .14, 3.5)); instFloat(e, cy, bio(0xe0c8a0, { sss: .9, rough: .3, coat: .5 }), 46, 26, { scale: [.3, 1.1], drift: .5 }); instFloat(e, bacGeoS(), bacMatS(0x98a860), 18, 24, { y0: 2.5, y1: 7, scale: [.7, 1] });
      atmosphere(e, { color: 0xffe0cc, bokehColor: 0xffb898 }); light(e, 0xff9068, 50, V3(0, 8, -14)); return e;
    },

    /* ---- 肌肉组织 ---- */
    muscle() {
      const e = baseEnv(26);
      X.mood({ bg: 0x3a1519, top: 0x1c090c, glow: 0xff8878, glowI: .13, fogD: .022, sky: 0xffdcd4, ground: 0x3a1014, hemiI: .5, key: 0xffeade, keyI: 2.6, rim: 0xff9088, rimI: 2.2, env: [0xd8a8a0, 0x4a1c20, 0x140608], bloom: .22, aoTint: 0x480c12 });
      // 平行排列的肌纤维：明暗横纹（A 带 / I 带 / Z 线）
      const G = 2.5, fm = bio(0xd88078, { stripe: [1.25, .72, .014, 1], stripeC: 0x7a2028, bump: [.08, 0, .012, .012], freq: [.4, 1.6, 2.4], mot: [.14, .5], c2: 0xf0b8a0, cav: .4, sss: .8, ssc: 0xff5a48, rough: .42, coat: .35, rimStr: .5, cut: false });
      const fg = [0, 1, 2].map(k => cached('fib' + k, () => { const g = new THREE.CylinderGeometry(1.2, 1.2, 84, 40, 260, true), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), s = 1 + .07 * X.fbm(Math.cos(a) * 1.2 + k * 5, y * .1, Math.sin(a) * 1.2, 3) + .012 * Math.cos(a * 18 + X.simplex(a, y * .1, k) * 2); p.setX(i, x * s + .18 * Math.sin(y * .12 + k * 2)); p.setZ(i, z * s); } return X.smoothNormals(g); }));
      fg.forEach((g, k) => { const L = []; for (let i = -14; i <= 14; i++) if ((i + 42) % 3 === k) L.push(i); const m = X.inst(g, fm, L.length, (i, d) => { d.rotation.set(Math.PI / 2, 0, 0); d.position.set(L[i] * G, -1 + (L[i] % 2 ? -.18 : 0) + Math.max(0, Math.abs(L[i]) - 10) * .5, rand(-1, 1)); return colorOf(0xffffff, 0xd8a098, Math.random()); }); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; e.group.add(m); });
      const u = mesh(new THREE.PlaneGeometry(120, 120).rotateX(-Math.PI / 2), mat(0x24080c, { roughness: 1, envMapIntensity: .1 })); u.position.y = -1.6; e.group.add(u);
      // 边缘扁平的细胞核与卫星细胞
      const nn = X.inst(X.cellGeo(2, 1, .05), bio(0x7048a8, { bump: [.05, .06, 0, .02], cav: .8, sss: .7, coat: .4, rimStr: .7, cut: false }), 210, (i, d) => { const k = Math.floor(rand(-13, 14)), a = rand(.4, Math.PI - .4), y0 = -1 + (k % 2 ? -.18 : 0) + Math.max(0, Math.abs(k) - 10) * .5; d.position.set(k * G + Math.cos(a) * 1.2, y0 + Math.sin(a) * 1.2, rand(-36, 30)); d.rotation.z = a - Math.PI / 2; d.scale.set(.24, .1, .58); }); nn.castShadow = nn.receiveShadow = true; e.group.add(nn);
      // 肌内膜：横跨纤维的胶原细网 + 蜿蜒的毛细血管
      const col = cached('endom', () => { const r = X.rng(12), T = []; for (let i = 0; i < 260; i++) { const x = (r() - .5) * 60, z = (r() - .5) * 66, pts = X.walk(V3(x, .1, z), V3(r() - .5, 0, (r() - .5) * 1.6), 3 + r() * 4, 5, .6, r); pts.forEach(p => { const q = ((p.x / G % 1) + 1.5) % 1 - .5; p.y = .06 + .22 - Math.pow(Math.abs(q) * 2, 2.4) * .75; }); T.push(X.taperTube(pts, () => .017, 22, 4)); } return X.merge(T); }); e.group.add(mesh(col, bio(0xf0d8c8, { sss: 1, cut: false })));
      const cp = []; for (let i = -10; i < 10; i++) { const pts = []; for (let z = -38; z <= 38; z += 3) pts.push(V3(i * G + G / 2 + Math.sin(z * .4 + i) * .28, -.12 + Math.sin(z * .3 + i * 2) * .1, z)); cp.push(X.taperTube(pts, t => .19 + .02 * Math.sin(t * 90), 170, 10)); if (i % 3 === 0) for (const z of [-20, -7, 9]) cp.push(X.taperTube([V3(i * G + G / 2, -.08, z), V3(i * G + G, .42, z + 1.2), V3(i * G + G * 1.5, -.08, z + 2)], () => .14, 24, 9)); } const cm = mesh(X.merge(cp), bio(0xa83840, { bump: [.03, .004, 0, .003], freq: [.8, 1.2, 1.6], sss: 1, ssc: 0xff4838, rough: .32, coat: .5, rimStr: .7, cut: false })); cm.castShadow = cm.receiveShadow = true; e.group.add(cm);
      // 远处的肌束
      const bg = cached('fasc', () => { const T = []; for (let i = 0; i < 19; i++) { const q = i ? (i < 7 ? 1 : 2) : 0, a = i < 7 ? i / 6 * 6.283 : (i - 7) / 12 * 6.283, c = new THREE.CylinderGeometry(1.15, 1.15, 90, 16, 60, true); T.push(X.bake(c, V3(Math.cos(a) * q * 2.25, 0, Math.sin(a) * q * 2.25))); } return X.merge(T); }); const fb = X.inst(bg, fm, 5, (i, d) => { d.rotation.set(Math.PI / 2, 0, 0); d.position.set([-36, 37, -44, 45, -30][i], [3, 3.5, 11, 12, 15][i], -6); });
      const bk = X.inst(bg, fm, 5, (i, d) => { d.rotation.set(0, 0, Math.PI / 2 + [.05, -.08, .1, -.04, .06][i]); d.position.set([0, 6, -8, 4, 0][i], [.5, 6, 12, 18, 24][i], [-43, -47, -45, -48, -46][i]); }); bk.frustumCulled = false; e.group.add(bk); fb.castShadow = fb.receiveShadow = true; fb.frustumCulled = false; e.group.add(fb);
      // 运动神经：髓鞘节段 + 神经-肌肉接头
      const axp = [V3(-34, 9, 30), V3(-20, 5.5, 12), V3(-12.5, 3.2, 0), V3(-10, 1.9, -12), V3(-13, 1.6, -24)], cv = new THREE.CatmullRomCurve3(axp), am = bio(0x78b0d8, { emissive: 0x205888, emI: .3, rimStr: .8 }); const an = mesh(X.taperTube(cv, () => .15, 150, 10), am); an.castShadow = true; e.group.add(an); const my = [], NL = cv.getLength(), nmy = Math.floor(NL / 2.5); for (let i = 0; i < nmy; i++) { const t = (i + .5) / nmy; my.push({ p: cv.getPointAt(t), d: cv.getTangentAt(t) }); } const mm = X.inst(M.myelinGeo(), M.myelinMat({ cut: true }), my.length, (i, d) => { d.position.copy(my[i].p); d.quaternion.copy(X.qFrom(UP, my[i].d)); d.scale.set(.36, 1.12, .36); }); mm.castShadow = mm.receiveShadow = true; e.group.add(mm);
      const pr = [], r = X.rng(5);[.5, .7, .9].forEach(t => { const p = cv.getPointAt(t), end = V3(Math.round(p.x / G) * G, .42, p.z + 1.5); pr.push(...chain(smoothPts([p, p.clone().lerp(end, .5).add(V3(0, .5, 0)), end], 8), () => .09)); for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283, q = end.clone().add(V3(Math.cos(a) * (.3 + r() * .3), -.08 - Math.abs(Math.cos(a)) * .08, Math.sin(a) * (.5 + r() * .5))); pr.push({ a: end, b: q, ra: .07, rb: .07 }, { a: q, ra: .13 + r() * .06 }); } }); const nj = mesh(primMesh(pr, { cell: .055, k: .1, aoR: .2 }), bio(0x78b0d8, { vc: true, emissive: 0x205888, emI: .4, rimStr: .8 })); nj.castShadow = true; e.group.add(nj);
      atmosphere(e, { color: 0xffd0c8, bokehColor: 0xff9c90 }); light(e, 0xff8068, 45, V3(0, 8, -16)); e.motorAxon = axp; return e;
    },

    /* ---- 伤口 ---- */
    wound() {
      const e = baseEnv(26);
      X.mood({ bg: 0x27100d, top: 0x0e0504, glow: 0xff8a60, glowI: .14, fogD: .023, sky: 0xffe0d0, ground: 0x34100c, hemiI: .5, key: 0xffeedc, keyI: 2.7, rim: 0xffa078, rimI: 2.2, env: [0xd8b09c, 0x44201a, 0x120604], bloom: .22, aoTint: 0x400e08 });
      const a = C3(0x7a3a34), b = C3(0x9a5a48), dk = C3(0x3a0a0e); const H = (x, z) => .8 * X.fbm(x * .09, 0, z * .09, 4) + .22 * Math.pow(X.ridged(x * .28, 1, z * .28), 3) - .55 + Math.max(0, len(x, z) - 22) * .13; floor(e, 42, H, (x, z, h, c) => c.lerpColors(a, b, clamp(h * 1.2 + .6, 0, 1)).lerp(dk, .45 * Math.exp(-z * z / 90)), { bump: [.12, .03, .02, .008], freq: [.28, .7, 1.6], deep: 0x4a1010, cav: .95, ssc: 0xff6048, rough: .42, coat: .4 });
      // 纤维蛋白网：血凝块的骨架
      const net = cached('fibrin', () => { const r = X.rng(19), N = []; for (let i = 0; i < 210; i++) N.push(V3((r() - .5) * 18, r() * 5.4 - .5, (r() - .5) * 11)); return primMesh(netPrims(N, 5, 4, t => .046 + .035 * Math.pow(Math.abs(t - .5) * 2, 3), () => .07, .2, r), { cell: .072, k: .2, pad: .2 }); });
      const net2 = cached('fibrin2', () => { const r = X.rng(29), N = [], done = new Set(); for (let i = 0; i < 330; i++) N.push(ringPos(0, 13, r).setY(r() * .35)); const pr = netPrims(N, 5, 3, t => .036 + .03 * Math.pow(Math.abs(t - .5) * 2, 3), () => .055, .22, r); pr.forEach(p => { for (const q of [p.a, p.b]) if (q && !done.has(q)) { done.add(q); q.y = clamp(q.y, -.1, .5) + H(q.x, q.z) + .1; } }); return primMesh(pr, { cell: .066, k: .16, pad: .2 }); }); const fm = bio(0xd8b888, { vc: true, bump: [.03, .02, .02, .02], freq: [.8, 2, 3], c2: 0xf4e4c0, sss: 1, ssc: 0xffb070, rough: .36, coat: .4, rimStr: .8 });
      ringPatches(e, net, fm, [2.2, 2.9, 3.5, 4.15, 1.4, 4.95].map((q, i) => ({ a: q, r: 18 + (i % 2) * 5, y: .1, ry: i, s: 1 }))); 
      { const m = mesh(net2, bio(0xc8a880, { vc: true, bump: [.03, .02, .02, .02], freq: [.8, 2, 3], sss: 1, ssc: 0xffb070, rough: .36, coat: .4, rimStr: .7, cut: false })); m.castShadow = m.receiveShadow = true; e.group.add(m); }
      // 被困的红细胞 + 活化血小板
      const rl = []; for (let i = 0; i < 190; i++) { const p = ringPos(4, 30), far = p.length() > 11; rl.push(p.setY(H(p.x, p.z) + (far ? rand(.2, 3.6) : rand(.1, .3)))); } const rb = X.inst(X.rbcGeo(true), rbcMat(), rl.length, (i, d) => { d.position.copy(rl[i]); const f = len(rl[i].x, rl[i].z) > 11; d.rotation.set(rand(-1, 1) * (f ? 3 : .35), rand(0, 6), rand(-1, 1) * (f ? 3 : .35)); d.scale.setScalar(rand(.85, 1.05)); return colorOf(0xffffff, 0xc89090, Math.random()); }); rb.castShadow = rb.receiveShadow = true; e.group.add(rb);
      const apg = cached('aplt', () => { const r = X.rng(6), pr = [{ a: V3(-.12, 0, 0), b: V3(.12, 0, .05), ra: .26, k: .12 }]; for (let k = 0; k < 11; k++) { const d = V3(r() - .5, (r() - .5) * .5, r() - .5).normalize(), p = X.walk(d.clone().multiplyScalar(.18), d, .5 + r() * .45, 3, .35, r); pr.push(...chain(smoothPts(p, 5), t => lerp(.1, .026, Math.sqrt(t)), { k: .06 })); } return primMesh(pr, { cell: .042, k: .1, aoR: .15 }); }); const ap = X.inst(apg, M.pltMat({ vc: true }), 130, (i, d) => { const p = ringPos(4, 28); d.position.set(p.x, H(p.x, p.z) + (p.length() > 11 ? rand(.2, 3) : .28), p.z); d.rotation.set(rand(-.5, .5), rand(0, 6), rand(-.5, .5)); d.scale.setScalar(rand(.7, 1.15)); }); ap.castShadow = ap.receiveShadow = true; e.group.add(ap);
      // 成纤维细胞 + 伤口边缘的受损细胞
      const fbg = cached('fibro', () => { const r = X.rng(9), pr = [{ a: V3(-.6, 0, 0), b: V3(.6, 0, .05), ra: .34, rb: .32, k: .3 }]; [[-1, .1], [1, -.1], [-1, -.35], [1, .4]].forEach(([s, z], i) => pr.push(...chain(smoothPts([V3(s * .6, 0, 0), V3(s * 1.5, -.05, z), V3(s * (2.2 + r() * .8), -.1, z * 2.4)], 7), t => lerp(.24, .045, Math.sqrt(t)), { k: .15 }))); const g = primMesh(pr, { cell: .065, k: .25, aoR: .3 }); return g; }); const fb = X.inst(fbg, bio(0xb89080, { vc: true, nuc: [[-.12, .05, 0, .2], [.12, .05, 0, .2]], nucC: 0x54306a, abs: 1.4, gran: [.5, 1.2, .08], sss: .8, rimStr: .7 }), 20, (i, d) => { const p = awayPos(9, 28); d.position.set(p.x, H(p.x, p.z) + .3, p.z); d.rotation.y = rand(0, 6); d.scale.setScalar(rand(1, 1.5)); }); fb.castShadow = fb.receiveShadow = true; e.group.add(fb);
      const dc = []; for (let i = 0; i < 40; i++) { const p = awayPos(14, 32); dc.push({ p: p.setY(H(p.x, p.z) + .1), r: rand(.9, 1.5), fy: .65, c: colorOf(0xc09880, 0xa07868, Math.random()) }); } cells(e, 'tis', dc, { amp: .14, g: 4 });
      instFloat(e, X.rbcGeo(true), rbcMat(), 20, 26, { scale: [.7, .85], drift: .4, y0: 2.4 });
      atmosphere(e, { color: 0xffd8c0, bokehColor: 0xffa888 }); light(e, 0xff8058, 50, V3(0, 8, -15)); return e;
    },

    /* ---- 骨髓造血干细胞龛 ---- */
    niche() {
      const e = baseEnv(24);
      X.mood({ bg: 0x1c1420, top: 0x0a070e, glow: 0xb0a0e0, glowI: .14, fogD: .022, sky: 0xe8e0f8, ground: 0x2a1420, hemiI: .5, key: 0xfff0e4, keyI: 2.5, rim: 0xa8b8ff, rimI: 2.2, env: [0xc0b4cc, 0x342638, 0x0c080e], bloom: .28, aoTint: 0x280c18 });
      cellBed(e, { mix: { bla: 3, mye: 3, ery: 2.6, lym: 1.6 }, tint: 0x9a90b8, h: (x, z) => .5 * X.simplex(x * .07, 8, z * .07) - .25 + Math.max(0, len(x, z) - 21) * .12, under: 0x180a12 });
      // 骨内膜：弯曲的骨壁，表面有陷窝与骨小管开口
      const wall = cached('bwall', () => { const g = new THREE.CylinderGeometry(33, 36, 20, 340, 110, true, Math.PI * .62, Math.PI * .86), p = g.attributes.position, v = X.vor2(61, .9); for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(x, z), q = v(a * 11, y * .32), k = 1 - .08 * X.fbm(a * 4, y * .16, 2, 4) + .045 * Math.exp(-q[0] * q[0] * 26) - .02 * Math.sin(y * 1.6 + 2 * X.simplex(a * 5, y * .1, 0)); p.setX(i, x * k); p.setZ(i, z * k); } const c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getX(i), p.getZ(i)), q = v(a * 11, p.getY(i) * .32), s = 1 - .65 * Math.exp(-q[0] * q[0] * 30); c.set([s, s * .94, s * .88], i * 3); } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals(); return g; }); const w = mesh(wall, boneMat({ side: THREE.DoubleSide })); w.position.y = 8; w.receiveShadow = true; e.group.add(w);
      // 骨壁上的成骨细胞衬里
      const obs = []; for (let row = 0; row < 3; row++) for (let i = 0; i < 40; i++) { const a = Math.PI * .66 + Math.PI * .78 * (i + rand(-.2, .2) + row * .5) / 40; obs.push(V3(Math.sin(a) * (31.4 - row * .3), .4 + row * 1.35 + rand(-.15, .15), Math.cos(a) * (31.4 - row * .3))); } const om = X.inst(cached('osteo', () => X.sdfMesh((x, y, z) => { const qx = Math.abs(x) - .62, qy = Math.abs(y) - .4, qz = Math.abs(z) - .34; return len(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - .28 - .05 * X.simplex(x * 1.6, y * 1.6, z * 1.6); }, [-1.1, -.9, -.8], [1.1, .9, .8], .1)), cellMat({ vc: true, nuc: [[.35, .1, .12, .34]], nucC: 0x553a80, gran: [.7, .9, .12], granC: 0xf0e0ff }), obs.length, (i, d) => { d.position.copy(obs[i]); d.lookAt(0, obs[i].y, 0); return colorOf(0xc8a8c0, 0xa890b8, Math.random()); }); om.castShadow = om.receiveShadow = true; e.group.add(om);
      sinusoid(e, V3(4, 5.2, -23), Math.PI / 2 - .1, 2.6);
      // CXCL12 丰富的网状（CAR）细胞：长突起彼此相连
      const cg = cached('car', () => { const r = X.rng(27), N = []; for (let i = 0; i < 13; i++) N.push(V3((r() - .5) * 19, .8 + r() * 4.6, (r() - .5) * 10)); const pr = netPrims(N, 9, 3, t => .085 + .34 * Math.pow(Math.abs(t - .5) * 2, 5), () => .72, .12, r); N.forEach(n => { for (let k = 0; k < 5; k++) { const d = X.randDir(r); pr.push(...chain(smoothPts(X.walk(n.clone().addScaledVector(d, .5), d, 1.6 + r() * 1.4, 4, .5, r), 7), t => lerp(.24, .075, Math.sqrt(t)))); } }); return primMesh(pr, { cell: .115, k: .4, aoR: .6, disp: (x, y, z) => .03 * X.simplex(x * 2, y * 2, z * 2), dispMax: .04 }); }); ringPatches(e, cg, bio(0xb898c8, { vc: true, bump: [.06, .04, 0, .02], freq: [.5, 1.3, 2.2], sss: .9, ssc: 0xd090ff, emissive: 0x502878, emI: .15, rim: 0xe8d0ff, rimStr: .9 }), [{ a: 2.6, r: 14 }, { a: 3.75, r: 15 }, { a: 5, r: 17 }, { a: 1.4, r: 18 }]);
      adipocytes(e, [V3(19, .3, -9), V3(-20, .3, -3), V3(-12, .3, -20)]);
      instFloat(e, M.proteinGeo(12, .4, 0xa0c0ff), M.protMat(0x70b0d8, .4, { cut: true }), 46, 24, { scale: [.35, .6], drift: .5 });
      atmosphere(e, { n: 340, R: 28, color: 0xe0d8ff, bokehColor: 0xc0c8ff, mistO: .08 }); light(e, 0x90a0f0, 45, V3(0, 8, -14)); light(e, 0xff9070, 16, V3(6, 4, -18), 26); return e;
    }
  };
  return { ENV };
};
