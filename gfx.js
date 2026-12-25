// ============================================================
//  渲染底座：噪声 · 体积纹理 · 生物材质 · SDF 曲面网格 · 氛围 · 后期管线
//  window.CellGfx({ THREE, renderer, scene, lights, mergeGeometries, Pass, FullScreenQuad }) → X
// ============================================================
window.CellGfx = function ({ THREE, renderer, scene, lights, mergeGeometries, Pass, FullScreenQuad }) {
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  // 全局共享 uniform：时间、相机→主角的视线（遮挡物沿视线溶解）
  const U = { time: { value: 0 }, vol: { value: null }, foc: { value: new THREE.Vector4(0, 0, -10, 0) } };
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  /* ---------------- 随机与噪声 ---------------- */
  function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // 3D Simplex 噪声（Gustavson）
  const perm = new Uint8Array(512); { const r = rng(1337), p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) perm[i] = p[i & 255]; }
  const g3 = [1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1];
  function corner(x, y, z, h) { let t = .6 - x * x - y * y - z * z; if (t < 0) return 0; const g = (h % 12) * 3; t *= t; return t * t * (g3[g] * x + g3[g + 1] * y + g3[g + 2] * z); }
  function simplex(x, y, z) {
    const s = (x + y + z) / 3, i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s), t = (i + j + k) / 6;
    const x0 = x - i + t, y0 = y - j + t, z0 = z - k + t; let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) { if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; } else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; } else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; } }
    else { if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; } else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; } else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; } }
    const ii = i & 255, jj = j & 255, kk = k & 255;
    return 32 * (corner(x0, y0, z0, perm[ii + perm[jj + perm[kk]]]) + corner(x0 - i1 + 1 / 6, y0 - j1 + 1 / 6, z0 - k1 + 1 / 6, perm[ii + i1 + perm[jj + j1 + perm[kk + k1]]])
      + corner(x0 - i2 + 1 / 3, y0 - j2 + 1 / 3, z0 - k2 + 1 / 3, perm[ii + i2 + perm[jj + j2 + perm[kk + k2]]]) + corner(x0 - .5, y0 - .5, z0 - .5, perm[ii + 1 + perm[jj + 1 + perm[kk + 1]]]));
  }
  function fbm(x, y, z, oct = 4) { let a = 0, f = 1, amp = .5, n = 0; for (let o = 0; o < oct; o++) { a += amp * simplex(x * f, y * f, z * f); n += amp; f *= 2.03; amp *= .5; } return a / n; }
  const ridged = (x, y, z) => 1 - Math.abs(simplex(x, y, z));

  /* ---------------- 3D 体积噪声纹理 ----------------
     所有表面细节都在着色器里按物体空间采样这张 64³ 的可平铺体积纹理，
     没有 UV 接缝、没有拉伸，也不会像 2D 贴图那样看出重复。
     R = 分形噪声   G = 细胞状隆起（Worley 1-F1）   B = 细胞边界距离（F2-F1）   A = 高频颗粒 */
  function buildVolume() {
    const S = 64, C = 6, data = new Uint8Array(S * S * S * 4), r = rng(4242);
    const lattice = P => { const L = new Float32Array(P * P * P).map(() => r()); return (x, y, z) => { // 周期值噪声
      const fx = x / S * P, fy = y / S * P, fz = z / S * P, xi = fx | 0, yi = fy | 0, zi = fz | 0; let u = fx - xi, v = fy - yi, w = fz - zi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
      const x1 = (xi + 1) % P, y1 = (yi + 1) % P, z1 = (zi + 1) % P, g = (a, b, c) => L[(c * P + b) * P + a];
      return lerp(lerp(lerp(g(xi, yi, zi), g(x1, yi, zi), u), lerp(g(xi, y1, zi), g(x1, y1, zi), u), v), lerp(lerp(g(xi, yi, z1), g(x1, yi, z1), u), lerp(g(xi, y1, z1), g(x1, y1, z1), u), v), w); }; };
    const o = [4, 8, 16, 32].map(lattice), pts = new Float32Array(C * C * C * 3).map(() => .1 + r() * .8);
    for (let z = 0, i = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++, i += 4) {
      const n0 = o[0](x, y, z), n1 = o[1](x, y, z), n2 = o[2](x, y, z), n3 = o[3](x, y, z);
      const fx = x / S * C, fy = y / S * C, fz = z / S * C, cx = fx | 0, cy = fy | 0, cz = fz | 0; let d1 = 9, d2 = 9;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const k = ((((cz + c + C) % C) * C + (cy + b + C) % C) * C + (cx + a + C) % C) * 3;
        const dx = cx + a + pts[k] - fx, dy = cy + b + pts[k + 1] - fy, dz = cz + c + pts[k + 2] - fz, d = dx * dx + dy * dy + dz * dz; if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
      d1 = Math.sqrt(d1); d2 = Math.sqrt(d2);
      data[i] = 255 * Math.min(1, Math.max(0, ((n0 * .5 + n1 * .28 + n2 * .15 + n3 * .07) - .5) * 1.7 + .5)); data[i + 1] = 255 * Math.max(0, 1 - d1 * d1 * 1.25); data[i + 2] = 255 * Math.min(1, d2 - d1); data[i + 3] = 255 * (n2 * .45 + n3 * .55);
    }
    const t = new THREE.Data3DTexture(data, S, S, S); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
  }
  U.vol.value = buildVolume();

  /* ---------------- 小贴图（光点 / 散景 / 接触阴影） ---------------- */
  function canvasOf(S, fn) { const c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d'); const img = ctx.createImageData(S, S); for (let i = 0; i < S * S; i++) { const x = (i % S - S / 2 + .5) / (S / 2), y = ((i / S | 0) - S / 2 + .5) / (S / 2); img.data.set(fn(Math.hypot(x, y), x, y), i * 4); } ctx.putImageData(img, 0, 0); return c; }
  const TEX = {
    sprite: () => canvasOf(64, d => { const a = Math.max(0, 1 - d); return [255, 255, 255, a * a * a * 255]; }),
    bokeh: () => canvasOf(64, d => [255, 255, 255, (d > 1 ? 0 : (.45 + .55 * sstep(.6, .95, d)) * (1 - sstep(.92, 1, d))) * 255]),
    shadow: () => canvasOf(64, d => [0, 0, 0, Math.pow(Math.max(0, 1 - d), 2) * 255]),
    mist: () => canvasOf(128, (d, x, y) => { const n = fbm(x * 1.6 + 3, y * 1.6, .7, 4) * .5 + .5, a = Math.max(0, 1 - d); return [255, 255, 255, a * a * (3 - 2 * a) * n * 255]; }),
  };
  const texCache = {}; function colorTex(k) { if (!texCache[k]) { const t = new THREE.CanvasTexture(TEX[k]()); t.colorSpace = THREE.NoColorSpace; texCache[k] = t; } return texCache[k]; }

  /* ---------------- 生物材质 ----------------
     在 MeshPhysicalMaterial 的物理光照上注入：
     · 物体空间多尺度凹凸（分形 + 细胞隆起 + 沟纹 + 颗粒），法线由体积纹理求梯度
     · 凹处吸收 / 大尺度色斑，避免“一个颜色刷到底”
     · 次表面散射近似：环绕漫反射 + 逆光透射
     · 体积内部（nuc / gran）：沿折射视线向细胞内部步进，透出细胞核与颗粒；不透明绘制，成千上万个细胞也没有排序问题
     · 薄膜（film）：菲涅尔 alpha 的细胞膜，保留高光
     · 横纹（stripe）：肌节的 Z 线 / I 带 / A 带 / H 区 */
  const BIO_VERT_PARS = `
    uniform float uTime, uWob, uWobF, uObjS; varying vec3 vObj, vG0, vG1, vG2; varying float vSeed;
    #ifdef BIO_IN
      varying vec3 vRay, vPos0, vNor0;
    #endif
    float bioWob(vec3 p) { vec3 q = p * uWobF; return sin(q.x + uTime * 1.1) * sin(q.y * 1.1 + uTime * 1.4) + sin(q.z * 1.2 - uTime * .9) * sin(q.x * .9 + q.y * .7 + uTime * .8) + .4 * sin(q.x * 2.3 - uTime * 1.6) * sin(q.z * 2.1 + uTime * 1.2); }
  `;
  const BIO_FRAG_PARS = `
    uniform highp sampler3D uVol; uniform float uTime;
    uniform vec4 uBump, uFreq, uMot, uRim, uSSS, uFoc; uniform vec3 uDeep, uC2, uRimC, uSSC; uniform vec2 uHr;
    varying vec3 vObj, vG0, vG1, vG2; varying float vSeed;
    #ifdef BIO_STRIPE
      uniform vec4 uStripe; uniform vec3 uStripeC;
      float bioS(vec3 p) { float y = (uStripe.w < .5 ? p.x : uStripe.w < 1.5 ? p.y : p.z) * uStripe.x; float s = abs(fract(y) - .5) * 2.0; // 0 = M 线，1 = Z 线
        float a = 1.0 - smoothstep(.56, .66, s), h = 1.0 - smoothstep(.12, .2, s), z = smoothstep(.93, .97, s), m = 1.0 - smoothstep(.0, .045, s); return clamp(1.0 - a * .8 + h * .42 - z * .85 - m * .25, 0.0, 1.0); }
    #endif
    #ifdef BIO_IN
      varying vec3 vRay, vPos0, vNor0; uniform vec4 uNuc[4]; uniform int uNucN; uniform vec3 uNucC, uGranC; uniform vec4 uGran, uNucP;
    #endif
    #ifdef BIO_FILM
      uniform vec3 uFilm;
    #endif
    float bioH(vec3 p) {
      float h = uBump.x * (texture(uVol, p * uFreq.x).r - .5);
      if (uBump.y + uBump.z > 0.0) { vec4 c = texture(uVol, p * uFreq.y + .37); h += uBump.y * c.g + uBump.z * smoothstep(0.0, .32, c.b); }
      h += uBump.w * (texture(uVol, p * uFreq.z + .71).a - .5);
      #ifdef BIO_STRIPE
        h += uStripe.z * bioS(p);
      #endif
      return h;
    }
  `;
  const v4 = a => new THREE.Vector4(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 0), col = c => c instanceof THREE.Color ? c.clone() : new THREE.Color(c);
  function bio(color, o = {}) {
    const { bump = [.05, .02, 0, .012], freq: freq0 = [.45, 1.1, 1.7], mot = [.16, .5], c2, deep, cav = .7, sss = .55, back = .7, ssc, rim, rimStr = .35, rimPow = 3, rv = .25, wob = 0, wobF = 1.6, objS = 1, cut = true,
      nuc, nucC = 0x4a2470, nucA = .85, abs = .5, gran, granC, film, rimz, stripe, stripeC, vc = false, rough = .5, coat = .18, env = .75, emI, ...rest } = o;
    const freq = [freq0[0], freq0[1], freq0[2], freq0[3] ?? 1.5], base = col(color), hsl = {}; base.getHSL(hsl);
    const m = new THREE.MeshPhysicalMaterial({ color: base, roughness: rough, metalness: 0, clearcoat: coat, clearcoatRoughness: .3, envMapIntensity: env, vertexColors: vc, emissiveIntensity: emI ?? 1, ...rest });
    if (film) { m.transparent = true; m.depthWrite = rest.depthWrite ?? false; }
    const nl = (nuc || []).slice(0, 4), inside = nuc || gran;
    const u = { uTime: U.time, uVol: U.vol, uFoc: cut ? U.foc : { value: new THREE.Vector4() }, uWob: { value: wob }, uWobF: { value: wobF }, uObjS: { value: objS },
      uBump: { value: v4(bump) }, uFreq: { value: v4(freq) }, uHr: { value: new THREE.Vector2(-.3 * ((bump[0] || 0) + (bump[3] || 0)), .3 * ((bump[0] || 0) + (bump[3] || 0)) + (bump[1] || 0) * .8 + (bump[2] || 0)) },
      uMot: { value: new THREE.Vector4(mot[0], mot[1], rv, cav) }, uDeep: { value: deep !== undefined ? col(deep) : new THREE.Color().setHSL((hsl.h + .985) % 1, Math.min(1, hsl.s * 1.1), .34) },
      uC2: { value: c2 !== undefined ? col(c2) : new THREE.Color().setHSL((hsl.h + .035) % 1, hsl.s, Math.min(.95, hsl.l * 1.25)) },
      uRimC: { value: rim !== undefined ? col(rim) : base.clone().lerp(new THREE.Color(0xffffff), .5) }, uRim: { value: new THREE.Vector4(rimStr, rimPow, 0, 0) },
      uSSC: { value: ssc !== undefined ? col(ssc) : new THREE.Color().setHSL((hsl.h + .99) % 1, Math.min(1, hsl.s * 1.25), Math.min(.7, hsl.l * 1.05)) }, uSSS: { value: new THREE.Vector4(sss, back, 0, 0) } };
    const defs = {};
    if (inside) { defs.BIO_IN = 1; while (nl.length < 4) nl.push([0, 0, 0, 0]); const g = gran || [0, 1, .1];
      Object.assign(u, { uNuc: { value: nl.map(v4) }, uNucN: { value: (nuc || []).length }, uNucC: { value: col(nucC) }, uNucP: { value: new THREE.Vector4(nucA, abs, 0, 0) }, uGran: { value: v4(g) }, uGranC: { value: col(granC ?? 0xffffff) } }); }
    if (film) { defs.BIO_FILM = 1; u.uFilm = { value: new THREE.Vector3(film[0], film[1], film[2] ?? 2.2) }; }
    if (rimz) defs.BIO_RIMZ = 1;
    if (stripe) { defs.BIO_STRIPE = 1; u.uStripe = { value: v4(stripe) }; u.uStripeC = { value: col(stripeC ?? 0x5a1420) }; }
    m.defines = { ...m.defines, ...defs }; m.userData.u = u;
    const key = 'bio' + Object.keys(defs).join('');
    m.customProgramCacheKey = () => key;
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = BIO_VERT_PARS + sh.vertexShader
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          vec3 bioP = position; mat3 bioI = mat3(1.0); vSeed = 0.0;
          #ifdef USE_INSTANCING
            bioI = mat3(instanceMatrix); vSeed = fract(sin(dot(instanceMatrix[3].xyz, vec3(12.9898, 78.233, 37.719))) * 4375.85);
          #endif
          if (uWob > 0.0) { vec3 wq = position + vSeed * 9.0, n0 = normalize(objectNormal), t0 = normalize(abs(n0.y) < .9 ? cross(n0, vec3(0, 1, 0)) : cross(n0, vec3(1, 0, 0))), b0 = cross(n0, t0); float w0 = bioWob(wq), e = .03;
            bioP += n0 * w0 * uWob; objectNormal = normalize(n0 - ((bioWob(wq + t0 * e) - w0) / e * t0 + (bioWob(wq + b0 * e) - w0) / e * b0) * uWob); }
          vObj = position * uObjS + vSeed * 7.31; mat3 o2v = mat3(modelViewMatrix) * bioI; vG0 = normalize(o2v[0]); vG1 = normalize(o2v[1]); vG2 = normalize(o2v[2]);`)
        .replace('#include <begin_vertex>', 'vec3 transformed = bioP;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          #ifdef BIO_IN
            vRay = inverse(o2v) * mvPosition.xyz; vPos0 = position; vNor0 = normal;
          #endif`);
      sh.fragmentShader = BIO_FRAG_PARS + sh.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          float bioA = 0.0;
          if (uFoc.w > 0.0) { vec3 fp = -vViewPosition; float t = dot(fp, uFoc.xyz) / dot(uFoc.xyz, uFoc.xyz); // 挡在镜头与主角之间的物体逐渐溶解
            if (t < .9) { float k = smoothstep(.75, 1.25, length(fp - uFoc.xyz * t) / mix(2.0, uFoc.w, clamp(t, 0.0, 1.0))); k = max(k, smoothstep(.78, .9, t)); k = min(k, smoothstep(2.6, 5.5, -fp.z));
              if (k < fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) + .002) discard; } }
          float bioHt = bioH(vObj), bioHn = clamp((bioHt - uHr.x) / max(uHr.y - uHr.x, 1e-4), 0.0, 1.0), bioLow = texture(uVol, vObj * uMot.x + .13).r;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uC2 / max(vec3(.08), diffuse), smoothstep(.36, .7, bioLow) * uMot.y);
          diffuseColor.rgb *= mix(vec3(1.0), uDeep * 1.6, (1.0 - bioHn) * (1.0 - bioHn) * uMot.w);
          #ifdef BIO_STRIPE
            diffuseColor.rgb *= mix(vec3(1.0), uStripeC, (1.0 - bioS(vObj)) * uStripe.y);
          #endif
          #ifdef BIO_IN
          { vec3 rd = normalize(normalize(vRay) - normalize(vNor0) * .22), sd = vec3(vSeed * 7.31); float g = 0.0;
            if (uGran.x > 0.0) { for (int i = 0; i < 4; i++) { float t = (float(i) + .6) * uGran.z; g += smoothstep(.5, .78, texture(uVol, (vPos0 + rd * t + sd) * uGran.y).g) * exp(-t * 1.6); } g = min(1.0, g * .7) * uGran.x; }
            float best = 0.0; vec3 bn = vec3(0, 1, 0), bh = vec3(0);
            for (int i = 0; i < 4; i++) { if (i >= uNucN) break; vec3 oc = uNuc[i].xyz - vPos0; float r = uNuc[i].w, b = dot(oc, rd), d2 = dot(oc, oc) - b * b, hc = sqrt(max(r * r - d2, 0.0)), th = max(b - hc, 0.0);
              float k = smoothstep(r, r * .84, sqrt(max(d2, 0.0))) * step(0.0, b + r * .4) * exp(-th * uNucP.y); if (k > best) { best = k; bh = vPos0 + rd * (b - hc); bn = (bh - uNuc[i].xyz) / r; } }
            diffuseColor.rgb = mix(diffuseColor.rgb, uGranC * (.6 + .4 * diffuseColor.rgb), g * (1.0 - best * .7));
            if (best > 0.0) { vec4 ch = texture(uVol, (bh + sd) * uFreq.w); float sh = .62 + .5 * dot(normalize(vG0 * bn.x + vG1 * bn.y + vG2 * bn.z), normalize(vec3(.3, .85, .45))); diffuseColor.rgb = mix(diffuseColor.rgb, uNucC * sh * (.55 + ch.g * .75), best * uNucP.x); }
            bioA = max(g * .8, best * uNucP.x); }
          #endif`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + (bioLow - .5) * uMot.z + (1.0 - bioHn) * .18, .06, 1.0);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { float px = max(length(dFdx(vObj)), length(dFdy(vObj))), e = max(.8 / (64.0 * max(uFreq.x, max(uFreq.y, uFreq.z))), px);
            vec3 g = vec3(bioH(vObj + vec3(e, 0, 0)), bioH(vObj + vec3(0, e, 0)), bioH(vObj + vec3(0, 0, e))) - bioHt; g *= .62 / e; float gl = length(g); g *= min(1.0, 1.6 / max(gl, 1e-4));
            vec3 gv = vG0 * g.x + vG1 * g.y + vG2 * g.z; normal = normalize(normal - (gv - dot(gv, normal) * normal)); }`)
        .replace('#include <opaque_fragment>', `
          { vec3 bV = normalize(vViewPosition); float nv = clamp(abs(dot(normal, bV)), 0.0, 1.0), fr = pow(1.0 - nv, uRim.y); vec3 add = vec3(0.0), sc = uSSC * (.35 + .65 * diffuseColor.rgb / max(.12, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b))));
            #if NUM_DIR_LIGHTS > 0
              vec3 L0 = directionalLights[0].direction; float nl = dot(normal, L0), wr = clamp((nl + .55) / 1.55, 0.0, 1.0);
              add += directionalLights[0].color * sc * (wr * wr - clamp(nl, 0.0, 1.0) * .55) * uSSS.x * .24;
            #endif
            #if NUM_DIR_LIGHTS > 1
              vec3 L1 = directionalLights[1].direction; float tr = pow(clamp(dot(bV, -normalize(L1 + normal * .4)), 0.0, 1.0), 2.5); add += directionalLights[1].color * sc * tr * uSSS.y * .55;
              add += directionalLights[1].color * uRimC * fr * clamp(dot(normal, L1) * .6 + .5, 0.0, 1.0) * uRim.x;
            #endif
            add += uRimC * fr * uRim.x * .22 * clamp(normal.y * .5 + .6, 0.0, 1.0);
            outgoingLight += add;
            #ifdef BIO_RIMZ
              if (nv > .5) discard;
            #endif
            #ifdef BIO_FILM
              float sp = max(totalSpecular.r, max(totalSpecular.g, totalSpecular.b)); diffuseColor.a = opacity * clamp(mix(uFilm.x, uFilm.y, pow(1.0 - nv, uFilm.z)) + bioA * .75 + (1.0 - bioHn) * .06 + sp * .55, 0.0, 1.0);
            #endif
          }
          #include <opaque_fragment>`);
    };
    return m;
  }
  // 细胞膜：前后两层薄膜（后层给出体积感），子网格透明度跟随父级
  function shell(geo, color, o = {}) {
    const { film = [.16, .9, 2], ...rest } = o;
    const front = new THREE.Mesh(geo, bio(color, { film, bump: [.05, .03, 0, .02], freq: [.5, 1.6, 2.2], rough: .28, coat: .5, sss: .5, rimStr: .8, rimPow: 2.4, cut: false, ...rest }));
    const bm = bio(color, { film: [.1, .42, 1.6], bump: [.05, .03, 0, .02], freq: [.5, 1.6, 2.2], rough: .6, coat: 0, rimStr: .5, cut: false, ...rest, side: THREE.BackSide, gran: null, nuc: null });
    const back = new THREE.Mesh(geo, bm); back.renderOrder = 4; front.renderOrder = 6; back.onBeforeRender = () => { bm.opacity = front.material.opacity; bm.color.copy(front.material.color); };
    // 只在边缘写入深度：让景深把膜的轮廓当作清晰的实体，而中央仍能看到细胞器的遮蔽
    const z = new THREE.Mesh(geo, bio(color, { ...rest, film: [1, 1], rimz: true, bump: [0, 0, 0, 0], cut: false, gran: null, nuc: null, colorWrite: false, depthWrite: true })); z.renderOrder = 7; z.userData.depthOnly = true; z.onBeforeRender = () => { };
    front.add(back, z); return front;
  }
  // 简单材质（小零件、发光体）
  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .5, metalness: 0, envMapIntensity: .7, ...o });
  const pmat = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: .4, metalness: 0, clearcoat: .4, clearcoatRoughness: .3, envMapIntensity: .8, ...o });
  const glowMat = (color, i = 1.5, o = {}) => mat(color, { emissive: color, emissiveIntensity: i, roughness: .4, ...o });
  function spriteMat(color, opacity = .8, additive = true, tex = 'sprite') { return new THREE.SpriteMaterial({ map: colorTex(tex), color, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }); }
  function glowSprite(color, size = 1, opacity = .6) { const s = new THREE.Sprite(spriteMat(color, opacity)); s.scale.setScalar(size); s.renderOrder = 8; return s; }
  // 整体淡入淡出（切换 transparent 需要重新编译一次）
  function fade(root, a) { root.traverse(o => { if (!o.isMesh) return; const m = o.material; if (!m.transparent) { m.transparent = true; m.needsUpdate = true; } m.userData.o0 = m.userData.o0 ?? m.opacity; m.opacity = m.userData.o0 * a; }); }

  /* ---------------- SDF 曲面网格（Surface Nets） ----------------
     把隐式曲面转成顶点均匀的网格：树突分叉、骨小梁、分叶核、伪足都是一整张连续曲面。
     分块稀疏求值；法线取自场的梯度；同时烘焙环境遮蔽到顶点色。 */
  const FAR = 1e3;
  function isoMesh({ min, max, cell, fnFor, aoR = 0, aoS = 1, colorAt, project = 2 }) {
    const nx = Math.ceil((max[0] - min[0]) / cell) + 2, ny = Math.ceil((max[1] - min[1]) / cell) + 2, nz = Math.ceil((max[2] - min[2]) / cell) + 2, B = 8;
    const val = new Float32Array(nx * ny * nz).fill(FAR), bx = Math.ceil(nx / B), by = Math.ceil(ny / B), bz = Math.ceil(nz / B), fns = new Array(bx * by * bz), sx = nx, sxy = nx * ny, half = B * cell / 2, rad = half * 1.7321 + cell * 2;
    for (let c = 0; c < bz; c++) for (let b = 0; b < by; b++) for (let a = 0; a < bx; a++) {
      const f = fnFor(min[0] + a * B * cell + half, min[1] + b * B * cell + half, min[2] + c * B * cell + half, rad); if (!f) continue; if (f === -1) { for (let k = c * B; k < Math.min(nz, c * B + B); k++) for (let j = b * B; j < Math.min(ny, b * B + B); j++) val.fill(-FAR, k * sxy + j * sx + a * B, k * sxy + j * sx + Math.min(nx, a * B + B)); continue; }
      fns[(c * by + b) * bx + a] = f;
      for (let k = c * B; k < Math.min(nz, c * B + B); k++) for (let j = b * B; j < Math.min(ny, b * B + B); j++) for (let i = a * B; i < Math.min(nx, a * B + B); i++) val[k * sxy + j * sx + i] = f(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
    }
    const id = new Int32Array(nx * ny * nz).fill(-1), pos = [], fv = [], idx = [], E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]], g = new Float32Array(8);
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const o = k * sxy + j * sx + i; let mask = 0; for (let q = 0; q < 8; q++) { const v = g[q] = val[o + (q & 1) + ((q >> 1) & 1) * sx + (q >> 2) * sxy]; if (v < 0) mask |= 1 << q; } if (mask === 0 || mask === 255) continue;
      let x = 0, y = 0, z = 0, n = 0; for (const [p, q] of E) { if (((mask >> p) & 1) === ((mask >> q) & 1)) continue; const t = g[p] / (g[p] - g[q]); x += (p & 1) + ((q & 1) - (p & 1)) * t; y += ((p >> 1) & 1) + (((q >> 1) & 1) - ((p >> 1) & 1)) * t; z += (p >> 2) + ((q >> 2) - (p >> 2)) * t; n++; }
      const f = fns[((k / B | 0) * by + (j / B | 0)) * bx + (i / B | 0)] || fns[(((k + 1) / B | 0) * by + ((j + 1) / B | 0)) * bx + ((i + 1) / B | 0)]; if (!f) continue;
      id[o] = pos.length / 3; pos.push(min[0] + (i + x / n) * cell, min[1] + (j + y / n) * cell, min[2] + (k + z / n) * cell); fv.push(f);
    }
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const o = k * sxy + j * sx + i, s = val[o] < 0;
      const quad = (a, b, c, d) => { const A = id[a], Bb = id[b], C = id[c], D = id[d]; if (A < 0 || Bb < 0 || C < 0 || D < 0) return; if (s) idx.push(A, Bb, C, A, C, D); else idx.push(A, C, Bb, A, D, C); };
      if (s !== (val[o + 1] < 0)) quad(o, o - sx, o - sx - sxy, o - sxy); if (s !== (val[o + sx] < 0)) quad(o, o - sxy, o - sxy - 1, o - 1); if (s !== (val[o + sxy] < 0)) quad(o, o - 1, o - 1 - sx, o - sx); }
    const N = pos.length / 3, P = new Float32Array(pos), Nn = new Float32Array(N * 3), C = new Float32Array(N * 3).fill(1), e = cell * .35, c = new THREE.Color();
    for (let i = 0; i < N; i++) { const f = fv[i]; let x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], gx, gy, gz;
      for (let s = 0; s <= project; s++) { gx = f(x + e, y, z) - f(x - e, y, z); gy = f(x, y + e, z) - f(x, y - e, z); gz = f(x, y, z + e) - f(x, y, z - e); const l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l; if (s < project) { const d = Math.max(-cell * .6, Math.min(cell * .6, f(x, y, z))); x -= gx * d; y -= gy * d; z -= gz * d; } }
      P.set([x, y, z], i * 3); Nn.set([gx, gy, gz], i * 3);
      let ao = 1; if (aoR) { let occ = 0; for (let s = 1; s <= 3; s++) { const h = aoR * s / 3; occ += Math.max(0, h - f(x + gx * h, y + gy * h, z + gz * h)) / h; } ao = Math.max(.12, 1 - occ / 3 * aoS); }
      if (colorAt) { colorAt(x, y, z, c, gx, gy, gz); C.set([c.r * ao, c.g * ao * lerp(.85, 1, ao), c.b * ao * lerp(.88, 1, ao)], i * 3); } else C.set([ao, ao * lerp(.85, 1, ao), ao * lerp(.88, 1, ao)], i * 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(Nn, 3)); geo.setAttribute('color', new THREE.BufferAttribute(C, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(N * 2), 2)); geo.setIndex(idx); return geo;
  }
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
  // 任意 SDF（要求梯度长度约 ≤ 1）
  const sdfMesh = (sdf, min, max, cell, o = {}) => isoMesh({ min, max, cell, fnFor: (x, y, z, r) => { const d = sdf(x, y, z); return d > r * (o.slack ?? 1.3) ? null : d < -r * (o.slack ?? 1.3) ? -1 : sdf; }, ...o });
  // 变径胶囊的光滑并集。prims: { a, b, ra, rb, c?, k? }；disp(x,y,z) 可叠加表面起伏
  function primMesh(prims, { cell = .08, k = .15, disp, dispMax = 0, pad = .3, color, ...o } = {}) {
    const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9]; const Q = prims.map(p => { const b = p.b || p.a, ra = p.ra, rb = p.rb ?? p.ra, R = Math.max(ra, rb); [[p.a.x, b.x], [p.a.y, b.y], [p.a.z, b.z]].forEach(([u, v], i) => { min[i] = Math.min(min[i], u - R, v - R); max[i] = Math.max(max[i], u + R, v + R); });
      const bx = b.x - p.a.x, by = b.y - p.a.y, bz = b.z - p.a.z; return { x: p.a.x, y: p.a.y, z: p.a.z, bx, by, bz, l2: bx * bx + by * by + bz * bz || 1e-9, ra, dr: rb - ra, k: p.k ?? Math.min(k, Math.max(.02, Math.min(ra, rb) * 1.6)), c: p.c !== undefined ? col(p.c) : null }; });
    const P = pad + dispMax + k; for (let i = 0; i < 3; i++) { min[i] -= P; max[i] += P; }
    const dist = (q, x, y, z) => { x -= q.x; y -= q.y; z -= q.z; let h = (x * q.bx + y * q.by + z * q.bz) / q.l2; h = h < 0 ? 0 : h > 1 ? 1 : h; x -= q.bx * h; y -= q.by * h; z -= q.bz * h; return Math.sqrt(x * x + y * y + z * z) - q.ra - q.dr * h; };
    const colored = Q.some(q => q.c);
    return isoMesh({ min, max, cell, fnFor: (x, y, z, r) => { const L = Q.filter(q => dist(q, x, y, z) < r * 1.1 + k + dispMax + (o.aoR || 0)); if (!L.length || !L.some(q => dist(q, x, y, z) < r * 1.05 + k + dispMax)) return null;
      // 扁平数组 + 提前跳过：只有与当前最近距离相差不到 k 的骨架段才参与融合
      const n = L.length * 10, T = new Float64Array(n); L.forEach((q, i) => T.set([q.x, q.y, q.z, q.bx, q.by, q.bz, 1 / q.l2, q.ra, q.dr, q.k], i * 10));
      const f = (x, y, z) => { let d = FAR; for (let i = 0; i < n; i += 10) { let a = x - T[i], b = y - T[i + 1], c = z - T[i + 2]; const bx = T[i + 3], by = T[i + 4], bz = T[i + 5]; let h = (a * bx + b * by + c * bz) * T[i + 6]; h = h < 0 ? 0 : h > 1 ? 1 : h; a -= bx * h; b -= by * h; c -= bz * h; const r = T[i + 7] + T[i + 8] * h, k = T[i + 9], lim = d + k + r, s = a * a + b * b + c * c; if (s >= lim * lim && lim > 0) continue;
        const e = Math.sqrt(s) - r, df = d > e ? d - e : e - d; if (df >= k) { if (e < d) d = e; } else { const w = (k - df) / k; d = (e < d ? e : d) - w * w * k * .25; } } return disp && d < dispMax * 3 + cell * 3 ? d - disp(x, y, z) : d; }; f.L = L; return f; },
      colorAt: colored ? (x, y, z, c) => { let w = 0, r = 0, g = 0, b = 0; for (const q of Q) { if (!q.c) continue; const d = dist(q, x, y, z); if (d > .6) continue; const e = Math.exp(-d * 9); w += e; r += q.c.r * e; g += q.c.g * e; b += q.c.b * e; } w ? c.setRGB(r / w, g / w, b / w) : c.set(0xffffff); } : color, ...o });
  }
  // 折线 → 一串变径胶囊
  function chain(pts, rf, extra = {}) { const out = []; for (let i = 0; i < pts.length - 1; i++) out.push({ a: pts[i], b: pts[i + 1], ra: rf(i / (pts.length - 1)), rb: rf((i + 1) / (pts.length - 1)), ...extra }); return out; }
  const smoothPts = (pts, n) => new THREE.CatmullRomCurve3(pts).getPoints(n);

  /* ---------------- 几何 ---------------- */
  // 平滑 UV 接缝处的法线
  function smoothNormals(geo) {
    geo.computeVertexNormals(); const p = geo.attributes.position, n = geo.attributes.normal, map = new Map(), Q = 1e4;
    for (let i = 0; i < p.count; i++) { const k = (Math.round(p.getX(i) * Q) * 73856093) ^ (Math.round(p.getY(i) * Q) * 19349663) ^ (Math.round(p.getZ(i) * Q) * 83492791); const l = map.get(k); l ? l.push(i) : map.set(k, [i]); }
    for (const ids of map.values()) if (ids.length > 1) { const a = ids[0]; const same = ids.filter(i => Math.abs(p.getX(i) - p.getX(a)) + Math.abs(p.getY(i) - p.getY(a)) + Math.abs(p.getZ(i) - p.getZ(a)) < 1e-3); let x = 0, y = 0, z = 0; same.forEach(i => { x += n.getX(i); y += n.getY(i); z += n.getZ(i); }); const l = Math.hypot(x, y, z) || 1; same.forEach(i => n.setXYZ(i, x / l, y / l, z / l)); }
    n.needsUpdate = true; return geo;
  }
  // 沿径向用 fbm 起伏
  function bumpy(geo, amp, freq, seed = 0) {
    const p = geo.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.set(p.getX(i), p.getY(i), p.getZ(i)); const l = v.length() || 1; const d = fbm(v.x * freq + seed * 7.1, v.y * freq + seed * 3.3, v.z * freq - seed * 5.7, 3); v.multiplyScalar((l + amp * d * 1.6) / l); p.setXYZ(i, v.x, v.y, v.z); }
    return smoothNormals(geo);
  }
  // 变径管：沿曲线，半径 = rf(t)
  function taperTube(curve, rf, tub = 48, rad = 10) {
    if (Array.isArray(curve)) curve = new THREE.CatmullRomCurve3(curve);
    const geo = new THREE.TubeGeometry(curve, tub, 1, rad, false), p = geo.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 0; i <= tub; i++) { const t = i / tub; curve.getPointAt(t, c); const r = rf(t); for (let j = 0; j <= rad; j++) { const k = i * (rad + 1) + j; v.set(p.getX(k), p.getY(k), p.getZ(k)).sub(c).multiplyScalar(r).add(c); p.setXYZ(k, v.x, v.y, v.z); } }
    return smoothNormals(geo);
  }
  // 高度场地形：height(x,z) 与 color(x,z,h,c)；圆盘状，近密远疏
  function terrain(R, height, color, { rings = 220, segs = 360, bias = 1.35 } = {}) {
    const P = [], C = [], idx = [], c = new THREE.Color(); P.push(0, height(0, 0), 0); color(0, 0, P[1], c); C.push(c.r, c.g, c.b);
    for (let i = 1; i <= rings; i++) { const r = R * Math.pow(i / rings, bias); for (let j = 0; j < segs; j++) { const a = (j + (i % 2) * .5) / segs * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r, h = height(x, z); P.push(x, h, z); color(x, z, h, c); C.push(c.r, c.g, c.b); } }
    const at = (i, j) => i === 0 ? 0 : 1 + (i - 1) * segs + (j + segs) % segs;
    for (let j = 0; j < segs; j++) idx.push(0, at(1, j + 1), at(1, j));
    for (let i = 1; i < rings; i++) for (let j = 0; j < segs; j++) { const o = i % 2; if (o) idx.push(at(i, j), at(i + 1, j + 1), at(i + 1, j), at(i, j), at(i, j + 1), at(i + 1, j + 1)); else idx.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3 * 2), 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }
  // 2D Voronoi（非周期或 x 方向周期）：返回 [F1, F2, id 0..1, dx, dz]
  function vor2(seed = 1, jit = .8, perX = 0) { const h = (x, y, s) => { if (perX) x = ((x % perX) + perX) % perX; let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed * 31 + s, 1274126177) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; }; const out = [0, 0, 0, 0, 0];
    return (x, y) => { const cx = Math.floor(x), cy = Math.floor(y); let d1 = 9, d2 = 9; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const gx = cx + i, gy = cy + j, dx = gx + .5 + (h(gx, gy, 1) - .5) * jit - x, dy = gy + .5 + (h(gx, gy, 2) - .5) * jit - y, d = Math.hypot(dx, dy); if (d < d1) { d2 = d1; d1 = d; out[2] = h(gx, gy, 3); out[3] = dx; out[4] = dy; } else if (d < d2) d2 = d; } out[0] = d1; out[1] = d2; return out; }; }
  // 星形体：每个方向 d → 半径 rf(d)，用于褶皱细胞膜
  function starGeo(res, rf) { const geo = new THREE.SphereGeometry(1, res, Math.round(res * .7)), p = geo.attributes.position, d = new THREE.Vector3(); for (let i = 0; i < p.count; i++) { d.set(p.getX(i), p.getY(i), p.getZ(i)).normalize(); const r = rf(d); p.setXYZ(i, d.x * r, d.y * r, d.z * r); } return smoothNormals(geo); }
  // 圆角化的球体（实例化细胞用，低/中/高模）
  const _cg = {}; function cellGeo(k = 1, lod = 1, amp = .07) { const key = k + '_' + lod + '_' + amp; return _cg[key] || (_cg[key] = bumpy(new THREE.SphereGeometry(1, [16, 26, 48][lod], [11, 18, 34][lod]), amp, 1.1, k)); }

  // 红细胞：Evans–Fung 双凹圆盘
  const _rbc = {}; function rbcGeo(lo = false) {
    if (_rbc[lo]) return _rbc[lo]; const pts = [], R = 1, N = lo ? 14 : 40, z = x => .5 * R * Math.sqrt(Math.max(0, 1 - x * x)) * (.207161 + 2.002558 * x * x - 1.122762 * x ** 4);
    for (let i = 0; i <= N; i++) { const th = i / N * Math.PI / 2, x = Math.sin(th); pts.push(new THREE.Vector2(Math.max(1e-4, x * R), -Math.max(z(x), 0))); }
    for (let i = N - 1; i >= 0; i--) { const th = i / N * Math.PI / 2, x = Math.sin(th); pts.push(new THREE.Vector2(Math.max(1e-4, x * R), Math.max(z(x), 0))); }
    return (_rbc[lo] = smoothNormals(new THREE.LatheGeometry(pts, lo ? 28 : 64)));
  }
  // 斐波那契球面均匀点
  function fib(i, n) { const y = 1 - (i + .5) / n * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996323; return V3(Math.cos(a) * r, y, Math.sin(a) * r); }
  function randDir(r = Math.random) { const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u); return V3(Math.cos(a) * s, u, Math.sin(a) * s); }
  // 实例化：fn(i, dummy) 设置位姿，可返回颜色
  const _d = new THREE.Object3D(), _c = new THREE.Color();
  function inst(geo, material, n, fn) {
    const m = new THREE.InstancedMesh(geo, material, n);
    for (let i = 0; i < n; i++) { _d.position.set(0, 0, 0); _d.rotation.set(0, 0, 0); _d.scale.set(1, 1, 1); const c = fn(i, _d); _d.updateMatrix(); m.setMatrixAt(i, _d.matrix); if (c !== undefined && c !== null) m.setColorAt(i, _c.set(c)); }
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; return m;
  }
  // 合并几何（统一属性：position / normal / uv）
  function merge(list) {
    const allIdx = list.every(g => g.index), withColor = list.some(g => g.attributes.color);
    const gs = list.map(g => { if (!allIdx && g.index) g = g.toNonIndexed(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k) || (k === 'color' && !withColor)) g.deleteAttribute(k);
      if (withColor && !g.attributes.color) paint(g, 0xffffff);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); if (!g.attributes.normal) g.computeVertexNormals(); return g; });
    return mergeGeometries(gs);
  }
  // 顶点着色（合并几何时区分部件颜色）
  function paint(geo, hex) { const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo; }
  // 沿某轴按长度重设 UV 的 v（胶囊体默认 UV 按顶点序号分布，长条会被拉伸）
  function axisUV(geo, axis = 'y') { geo.computeBoundingBox(); const b = geo.boundingBox, lo = b.min[axis], span = b.max[axis] - lo, p = geo.attributes.position, uv = geo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setY(i, (p['get' + axis.toUpperCase()](i) - lo) / span); uv.needsUpdate = true; return geo; }
  // 把网格的局部变换烘焙进几何
  function bake(geo, pos, quat, scale) { const m = new THREE.Matrix4().compose(pos || V3(0, 0, 0), quat || new THREE.Quaternion(), scale || V3(1, 1, 1)); return geo.applyMatrix4(m); }
  const qFrom = (a, b) => new THREE.Quaternion().setFromUnitVectors(a, b);
  // 随机游走曲线（分支用）
  function walk(start, dir, len, n, curl, r = Math.random) { const pts = [start.clone()], p = start.clone(), d = dir.clone().normalize(); for (let i = 0; i < n; i++) { d.add(V3(r() - .5, r() - .5, r() - .5).multiplyScalar(curl)).normalize(); p.addScaledVector(d, len / n); pts.push(p.clone()); } return pts; }

  /* ---------------- 粒子 ---------------- */
  function particles({ n = 300, R = 30, y0 = .5, y1 = 12, color = 0xffffff, size = .25, opacity = .7, additive = true, tex = 'sprite', drift = .3 }) {
    const pos = new Float32Array(n * 3), ph = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() * 2 - 1) * R; pos[i * 3 + 1] = y0 + Math.random() * (y1 - y0); pos[i * 3 + 2] = (Math.random() * 2 - 1) * R; ph[i] = Math.random() * 6.28; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color, size, map: colorTex(tex), transparent: true, opacity, depthWrite: false, sizeAttenuation: true, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const pts = new THREE.Points(g, m); pts.frustumCulled = false;
    pts.userData.update = (t, dt) => { const a = g.attributes.position.array; for (let i = 0; i < n; i++) { a[i * 3] += Math.cos(t * .4 + ph[i]) * dt * drift; a[i * 3 + 1] += Math.sin(t * .6 + ph[i] * 2) * dt * drift * .6; a[i * 3 + 2] += Math.sin(t * .3 + ph[i]) * dt * drift; } g.attributes.position.needsUpdate = true; };
    return pts;
  }

  /* ---------------- 氛围：背景穹顶 / 雾 / 灯光 / 环境反射 ---------------- */
  const pmrem = new THREE.PMREMGenerator(renderer); const envCache = {};
  function envMap(top, mid, bot, key = 0xffffff, rimC = 0xffffff) {
    const k = [top, mid, bot, key, rimC].join('_'); if (envCache[k]) return envCache[k];
    const s = new THREE.Scene(), geo = new THREE.SphereGeometry(10, 48, 24), p = geo.attributes.position, cl = new Float32Array(p.count * 3);
    const ct = new THREE.Color(top), cm = new THREE.Color(mid), cb = new THREE.Color(bot), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 10; if (y > 0) c.lerpColors(cm, ct, Math.pow(y, .8)); else c.lerpColors(cm, cb, Math.pow(-y, .5)); cl.set([c.r, c.g, c.b], i * 3); }
    geo.setAttribute('color', new THREE.BufferAttribute(cl, 3)); s.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const box = (x, y, z, w, h, i, cc = key) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(cc).multiplyScalar(i), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
    box(3.5, 8, 3.5, 4.5, 3, 4.5); box(-7.5, 3.5, -4.5, 2, 6, 2.4, rimC); box(8, 1, -5, 1.2, 5, 1.6, rimC);
    return (envCache[k] = pmrem.fromScene(s, .015).texture);
  }
  // 背景穹顶：地平线与雾同色，向上渐变，带缓慢流动的云絮
  const dome = new THREE.Mesh(new THREE.SphereGeometry(180, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uTime: U.time, uVol: U.vol, uFog: { value: new THREE.Color() }, uTop: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `uniform highp sampler3D uVol; uniform float uTime; uniform vec3 uFog, uTop, uGlow; varying vec3 vD;
      void main(){ vec3 d = normalize(vD); float h = d.y; float n = texture(uVol, d * .32 + vec3(uTime * .003, 0, 0)).r * .65 + texture(uVol, d * .8 - vec3(0, uTime * .004, 0)).r * .35;
        vec3 c = mix(uFog, uTop, smoothstep(.06, .8, h)); c += uGlow * smoothstep(.35, .8, n) * smoothstep(-.02, .3, h) * .6; c += uGlow * pow(max(0.0, dot(d, normalize(vec3(-.45, .28, -.8)))), 6.0) * .9; gl_FragColor = vec4(c, 1.0); }` }));
  dome.frustumCulled = false; dome.renderOrder = -100; scene.add(dome);
  const FX = { aoTint: new THREE.Color(0x300808), ao: 1, dof: 1, sat: .96, contrast: 1.04, lift: new THREE.Color(0) };
  function mood(o) {
    const fog = new THREE.Color(o.bg); scene.background = null; scene.fog = new THREE.FogExp2(fog, (o.fogD ?? .02) * 1.42);
    dome.material.uniforms.uFog.value.copy(fog); dome.material.uniforms.uTop.value.set(o.top ?? o.bg); dome.material.uniforms.uGlow.value.set(o.glow ?? o.rim ?? 0x000000).multiplyScalar(o.glowI ?? .16);
    lights.hemi.color.set(o.sky ?? 0xffffff); lights.hemi.groundColor.set(o.ground ?? 0x222233); lights.hemi.intensity = (o.hemiI ?? .5) * .7;
    lights.sun.color.set(o.key ?? 0xffffff); lights.sun.intensity = o.keyI ?? 2.4;
    lights.rim.color.set(o.rim ?? 0x88ccff); lights.rim.intensity = o.rimI ?? 1.6;
    renderer.toneMappingExposure = (o.exposure ?? 1) * .7; X.bloom.strength = o.bloom ?? .28;
    FX.aoTint.set(o.aoTint ?? o.ground ?? 0x200808); FX.dof = o.dof ?? 1; FX.sat = o.sat ?? .96; FX.contrast = o.contrast ?? 1.04;
    const e = o.env || [o.sky ?? 0xffffff, o.bg, o.ground ?? 0x111111]; scene.environment = envMap(e[0], e[1], e[2], o.key ?? 0xffffff, o.rim ?? 0xffffff);
  }
  function contactShadow(r, opacity = .5) { const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 3.2, r * 3.2), new THREE.MeshBasicMaterial({ map: colorTex('shadow'), transparent: true, opacity, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.y = .32; m.renderOrder = 1; return m; }

  /* ---------------- 后期管线 ----------------
     场景（MSAA + HDR + 深度）→ 半分辨率环境遮蔽 → 双边模糊 → 合成 → 半分辨率散景景深 → 合成。
     之后接 Bloom → 色调映射 → 调色收尾 */
  const QV = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  class ScenePass extends Pass {
    constructor(camera) {
      super(); this.camera = camera; this.needsSwap = true; this.quality = 2; this.focus = 14; this.dofK = 1;
      const H = THREE.HalfFloatType, rt = o => new THREE.WebGLRenderTarget(4, 4, { type: H, depthBuffer: false, ...o });
      this.rtS = rt({ depthBuffer: true, samples: 4 }); this.rtS.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
      this.rtA = rt(); this.rtB = rt(); this.rtC = rt(); this.rtD = rt();
      const D = `uniform highp sampler2D tDepth; uniform vec2 uNF; float lin(vec2 u){ float d = textureLod(tDepth, u, 0.0).r; return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }`;
      const sm = (uniforms, fs) => new THREE.ShaderMaterial({ uniforms, vertexShader: QV, fragmentShader: 'varying vec2 vUv;\n' + fs, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending });
      const nf = { value: new THREE.Vector2(.1, 400) }, tan = { value: new THREE.Vector2(1, 1) }, px = { value: new THREE.Vector2() }; this.nf = nf; this.tan = tan; this.px = px;
      this.mAO = sm({ tDepth: { value: this.rtS.depthTexture }, uNF: nf, uTan: tan, uR: { value: 1.1 } }, D + `uniform vec2 uTan; uniform float uR;
        vec3 P(vec2 u){ float z = lin(u); return vec3((u * 2.0 - 1.0) * uTan * z, -z); }
        void main(){ float z = lin(vUv); if (z > 70.0) { gl_FragColor = vec4(1.0, z, 0, 1); return; } vec3 p = P(vUv); vec2 t = 1.0 / vec2(textureSize(tDepth, 0));
          vec3 r = P(vUv + vec2(t.x, 0)) - p, l = p - P(vUv - vec2(t.x, 0)), u = P(vUv + vec2(0, t.y)) - p, d = p - P(vUv - vec2(0, t.y)); vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          float a0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832, occ = 0.0; vec2 rs = uR / (uTan * z) * .5; rs = min(rs, vec2(.16));
          for (int i = 0; i < 14; i++) { float f = (float(i) + .5) / 14.0, a = a0 + float(i) * 2.399963; vec3 q = P(vUv + vec2(cos(a), sin(a)) * rs * f) - p; float d2 = dot(q, q), nd = dot(q, n) - .012 * z * .2 - .02; occ += max(0.0, nd) / (sqrt(d2) + .04) * (1.0 - smoothstep(uR * uR * .5, uR * uR * 1.8, d2)); }
          gl_FragColor = vec4(clamp(1.0 - occ / 14.0 * 2.5, 0.0, 1.0), z, 0, 1); }`);
      this.mBlur = sm({ t: { value: null }, uD: { value: new THREE.Vector2() } }, `uniform sampler2D t; uniform vec2 uD; void main(){ vec2 c = texture2D(t, vUv).rg; float zp = texture2D(t, vUv + uD).g - c.g, zm = c.g - texture2D(t, vUv - uD).g, dz = abs(zp) < abs(zm) ? zp : zm; float s = 0.0, w = 0.0; for (int i = -4; i <= 4; i++) { vec2 q = textureLod(t, vUv + uD * float(i), 0.0).rg; float k = exp(-float(i * i) * .09) * exp(-abs(q.g - c.g - dz * float(i)) * 3.0 / (.03 * c.g + .1 + abs(dz) * 1.5)); s += q.r * k; w += k; } gl_FragColor = vec4(s / w, c.g, 0, 1); }`);
      this.mComp = sm({ tC: { value: this.rtS.texture }, tA: { value: null }, tDepth: { value: this.rtS.depthTexture }, uNF: nf, uTint: { value: FX.aoTint }, uAO: { value: 1 }, uFocus: { value: 14 }, uDof: { value: 1 } }, D + `uniform sampler2D tC, tA; uniform vec3 uTint; uniform float uAO, uFocus, uDof;
        void main(){ vec3 c = min(texture2D(tC, vUv).rgb, vec3(24.0)); float z = lin(vUv); float ao = mix(1.0, texture2D(tA, vUv).r, uAO * exp(-z * .018)); float l = max(c.r, max(c.g, c.b));
          vec3 dk = c * mix(vec3(.25), normalize(c + uTint * .5 + 1e-4), .55); c = mix(dk, c, clamp(ao + smoothstep(.9, 2.5, l), 0.0, 1.0));
          float k = (z - uFocus) / z; k = sign(k) * max(0.0, abs(k) - (k > 0.0 ? .16 : .2)); k = clamp(k * (k > 0.0 ? 1.55 : 2.6), -1.0, 1.0) * uDof; gl_FragColor = vec4(c, k); }`);
      this.mDof = sm({ t: { value: this.rtC.texture }, uPx: px, uMax: { value: 9 } }, `uniform sampler2D t; uniform vec2 uPx; uniform float uMax;
        void main(){ vec4 c = texture2D(t, vUv); float cs = abs(c.a) * uMax, tot = 1.0, near = 0.0; vec3 col = min(c.rgb, vec3(9.0)); float r = .9, a = 0.0;
          for (int i = 0; i < 44; i++) { a += 2.399963; vec4 s = textureLod(t, vUv + vec2(cos(a), sin(a)) * uPx * r, 0.0); float ss = abs(s.a) * uMax; if (s.a > c.a) ss = clamp(ss, 0.0, cs * 2.0); float m = smoothstep(r - .7, r + .7, ss); col += mix(col / tot, min(s.rgb, vec3(9.0)), m); if (s.a < -.02) near += m; tot += 1.0; r = min(r + .92 / r, uMax); }
          gl_FragColor = vec4(col / tot, max(smoothstep(.35, 1.3, cs), clamp(near / tot * 2.2, 0.0, 1.0))); }`);
      this.mMix = sm({ tS: { value: this.rtC.texture }, tD: { value: this.rtD.texture }, uDof: { value: 1 } }, `uniform sampler2D tS, tD; uniform float uDof; void main(){ vec4 s = texture2D(tS, vUv), d = texture2D(tD, vUv); gl_FragColor = vec4(mix(s.rgb, d.rgb, d.a * step(.01, uDof)), 1.0); }`);
      this.q = new FullScreenQuad(null);
    }
    setSize(w, h) { this.rtS.setSize(w, h); this.rtC.setSize(w, h); const a = Math.ceil(w / 2), b = Math.ceil(h / 2); [this.rtA, this.rtB, this.rtD].forEach(r => r.setSize(a, b)); this.w = w; this.h = h; this.px.value.set(2 / w, 2 / h); this.mDof.uniforms.uMax.value = 4 + h / 200; }
    draw(r, m, t) { this.q.material = m; r.setRenderTarget(t); this.q.render(r); }
    render(r, write) {
      const cam = this.camera, t = Math.tan(cam.fov * Math.PI / 360); this.nf.value.set(cam.near, cam.far); this.tan.value.set(t * cam.aspect, t);
      r.setRenderTarget(this.rtS); r.clear(); r.render(scene, cam);
      const ao = this.quality > 0 ? FX.ao : 0, dof = this.quality > 0 ? FX.dof * this.dofK : 0;
      if (ao) { this.draw(r, this.mAO, this.rtA); const b = this.mBlur.uniforms; b.t.value = this.rtA.texture; b.uD.value.set(2 / this.w, 0); this.draw(r, this.mBlur, this.rtB); b.t.value = this.rtB.texture; b.uD.value.set(0, 2 / this.h); this.draw(r, this.mBlur, this.rtA); }
      const c = this.mComp.uniforms; c.tA.value = this.rtA.texture; c.uAO.value = ao; c.uFocus.value = this.focus; c.uDof.value = dof; this.draw(r, this.mComp, this.rtC);
      if (dof) this.draw(r, this.mDof, this.rtD); this.mMix.uniforms.uDof.value = dof; this.draw(r, this.mMix, this.renderToScreen ? null : write);
    }
  }
  // 收尾：分离色调 · 饱和 · 对比 · 暗角 · 轻微颗粒
  const FinishShader = {
    uniforms: { tDiffuse: { value: null }, uTime: U.time, uSat: { value: 1 }, uCon: { value: 1 } },
    vertexShader: QV.replace('vec4(position.xy, 0.0, 1.0)', 'projectionMatrix * modelViewMatrix * vec4(position, 1.0)'),
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uSat, uCon; varying vec2 vUv;
      void main(){ vec2 c = vUv - .5; float d = length(c * vec2(1.0, .85)); vec3 col = texture2D(tDiffuse, vUv).rgb;
        float l = dot(col, vec3(.2126, .7152, .0722)); col = mix(vec3(l), col, uSat); col = mix(vec3(.36), col, uCon); col += vec3(-.006, .0, .012) * (1.0 - l) ; col *= mix(1.0, smoothstep(.92, .28, d), .5);
        float n = fract(sin(dot(vUv * 1000.0 + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453); col += (n - .5) * .016; gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0); }`
  };

  // 释放一棵对象树占用的 GPU 资源（缓存的几何/材质下次使用时会自动重新上传）
  function dispose(root) { root.traverse(n => { if (n.geometry) n.geometry.dispose(); if (n.isInstancedMesh) n.dispose(); const ms = n.material ? (Array.isArray(n.material) ? n.material : [n.material]) : []; ms.forEach(m => m.dispose()); }); }
  // 投射 / 接收阴影
  function shadows(root, cast = true, recv = true) { root.traverse(o => { if (o.isMesh && !(o.material.transparent && !o.material.alphaTest)) { o.castShadow = cast; o.receiveShadow = recv; } }); return root; }

  const X = { U, FX, dome, bloom: { strength: 0 }, rng, lerp, sstep, simplex, fbm, ridged, colorTex, bio, shell, fade, mat, pmat, glowMat, spriteMat, glowSprite, isoMesh, sdfMesh, primMesh, chain, smoothPts, smin, terrain, vor2, cellGeo, starGeo,
    smoothNormals, bumpy, taperTube, rbcGeo, fib, randDir, inst, merge, paint, axisUV, bake, qFrom, walk, particles, envMap, mood, contactShadow, ScenePass, FinishShader, dispose, shadows };
  return X;
};
