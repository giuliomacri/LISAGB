/* The sky around the orbit of LISA, seen from outside: true positions (rings), fitted ones (dots) with their
 * 1 and 2 sigma errors at real size, and LISA going around the Sun. Ecliptic coordinates, north up. */
import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
const V = (l, b, r = 1) => new THREE.Vector3(r * Math.cos(b) * Math.cos(l), r * Math.sin(b), -r * Math.cos(b) * Math.sin(l));   // three.js has y up
const FACE = `varying float vF; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vF = dot(normalize(w.xyz), normalize(cameraPosition)); gl_Position = projectionMatrix * viewMatrix * w; }`;
function faceMat(color, alpha, back, opt = {}) {          // fades on the far side of the sphere
  return new THREE.ShaderMaterial(Object.assign({ transparent: true, depthTest: false, side: THREE.DoubleSide,
    uniforms: { c: { value: new THREE.Color(color).convertLinearToSRGB() }, a: { value: alpha }, b: { value: back } },
    vertexShader: FACE, fragmentShader: `uniform vec3 c; uniform float a; uniform float b; varying float vF; void main(){ gl_FragColor = vec4(c, a * mix(b, 1.0, smoothstep(-0.12, 0.12, vF))); }` }, opt));
}
const lineOf = (pts, mat) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
function sprite(draw) {
  const c = document.createElement("canvas"); c.width = c.height = 128; draw(c.getContext("2d")); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export class Sky3D {
  constructor(box, { onSelect, onTime }) {
    this.box = box; this.onSelect = onSelect; this.onTime = onTime; this.items = []; this.playing = !matchMedia("(prefers-reduced-motion: reduce)").matches; this.time = 0.12;
    const r = this.r = new THREE.WebGLRenderer({ antialias: true, alpha: true }); r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.domElement.style.display = "block"; r.domElement.setAttribute("aria-hidden", "true"); box.appendChild(r.domElement);
    this.labels = document.createElement("div"); this.labels.className = "sky-labels"; box.appendChild(this.labels);
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(32, 1, 0.01, 50); this.home = V(4.1, 0.42, 4.15); this.cam.position.copy(this.home);
    const k = this.ctl = new OrbitControls(this.cam, r.domElement); k.enablePan = false; k.enableZoom = false; k.enableDamping = true; k.dampingFactor = 0.09; k.rotateSpeed = 0.55; k.minDistance = 1.45; k.maxDistance = 6;
    r.domElement.style.touchAction = "pan-y";
    // sphere and grid
    const disc = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
      vertexShader: `varying vec3 n; varying vec3 p; void main(){ vec4 m = modelViewMatrix * vec4(position,1.0); n = normalMatrix * normal; p = m.xyz; gl_Position = projectionMatrix * m; }`,
      fragmentShader: `varying vec3 n; varying vec3 p; void main(){ float f = 1.0 - abs(dot(normalize(n), normalize(p))); gl_FragColor = vec4(0.36,0.47,0.75, 0.05 + 0.34 * pow(f, 3.0)); }` })); disc.renderOrder = 0; this.scene.add(disc);
    const g = faceMat("#8fa3cf", 0.34, 0.3), e = faceMat("#c4d0ee", 0.85, 0.35), ring = (f) => Array.from({ length: 181 }, (_, i) => f(i / 180));
    for (let b = -60; b <= 60; b += 30) this.scene.add(lineOf(ring((t) => V(2 * Math.PI * t, b * Math.PI / 180)), b ? g : e));
    for (let l = 0; l < 180; l += 30) this.scene.add(lineOf(ring((t) => V(l * Math.PI / 180, 0).multiplyScalar(Math.cos(2 * Math.PI * t)).add(new THREE.Vector3(0, Math.sin(2 * Math.PI * t), 0))), g));
    // Sun, orbit, Earth, LISA
    const a = this.ro = 0.40; this.scene.add(lineOf(ring((t) => V(2 * Math.PI * t, 0, a)), new THREE.LineBasicMaterial({ color: "#7f8fb8", transparent: true, opacity: 0.8 })));
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(0.05, 32, 24), new THREE.MeshBasicMaterial({ color: "#ffcf5c" })));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: sprite((c) => { const q = c.createRadialGradient(64, 64, 4, 64, 64, 64); q.addColorStop(0, "rgba(255,205,90,.85)"); q.addColorStop(.35, "rgba(255,170,60,.28)"); q.addColorStop(1, "rgba(255,150,40,0)"); c.fillStyle = q; c.fillRect(0, 0, 128, 128); }), depthWrite: false })); glow.scale.setScalar(0.36); this.scene.add(glow);
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(0.021, 24, 16), new THREE.MeshBasicMaterial({ color: "#6fb1ff" })); this.scene.add(this.earth);
    this.lisa = new THREE.Group(); this.tri = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: "#ff9d57", transparent: true, opacity: 0.45, side: THREE.DoubleSide })); this.triL = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#ffb27a" })); this.lisa.add(this.tri, this.triL); this.scene.add(this.lisa);
    this.sc = [0, 1, 2].map(() => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.011, 16, 12), new THREE.MeshBasicMaterial({ color: "#ffd9a8" })); this.scene.add(m); return m; });
    this.tags = {}; for (const [k2, t] of [["sun", "Sun"], ["earth", "Earth"], ["lisa", "LISA"]]) { const d = document.createElement("span"); d.className = "sky-tag"; d.textContent = t; this.labels.appendChild(d); this.tags[k2] = d; }
    this.group = new THREE.Group(); this.scene.add(this.group);
    const line = (w, f) => (c) => { c.lineWidth = w; c.lineCap = "round"; c.strokeStyle = "#fff"; c.beginPath(); f(c); c.stroke(); };
    this.texRing = sprite(line(9, (c) => c.arc(64, 64, 50, 0, 7))); this.texX = sprite(line(13, (c) => { c.moveTo(28, 28); c.lineTo(100, 100); c.moveTo(100, 28); c.lineTo(28, 100); })); this.texDot = sprite((c) => { c.fillStyle = "#fff"; c.beginPath(); c.arc(64, 64, 60, 0, 7); c.fill(); });
    this.ray = null; this.fly = null;
    let down = null; r.domElement.addEventListener("pointerdown", (ev) => { down = [ev.clientX, ev.clientY]; this.fly = null; });
    r.domElement.addEventListener("pointerup", (ev) => { if (down && Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) < 5) this.pick(ev); down = null; });
    new ResizeObserver(() => this.size()).observe(box); this.size(); this.visible = true; new IntersectionObserver((x) => { this.visible = x[0].isIntersecting; }).observe(box);
    let last = 0; const loop = (t) => { requestAnimationFrame(loop); if (!this.visible || this.hidden) { last = t; return; } const dt = Math.min(0.1, (t - last) / 1000); last = t; if (this.playing) { this.time = (this.time + dt / 26) % 1; this.onTime && this.onTime(this.time); this.dirty = true; } this.frame(); }; requestAnimationFrame(loop);
  }
  size() { const w = this.box.clientWidth, h = this.box.clientHeight; if (!w || !h) return; this.r.setSize(w, h); this.dirty = true; this.cam.aspect = w / h; this.cam.fov = w < h ? 32 * Math.min(1.5, h / w) : 32; this.cam.updateProjectionMatrix(); }
  /* items: {key, kind: "true" | "found" | "wrong", lam, beta, color, label, e1, e2} with e1, e2 lists of [lam, beta] */
  update(items, selected) {
    this.dirty = true;
    this.group.traverse((o) => { if (o.geometry && !o.isSprite) o.geometry.dispose(); if (o.material) o.material.dispose(); }); this.group.clear(); this.items = [];
    this.labels.querySelectorAll(".sky-n").forEach((x) => x.remove());
    for (const it of items) {
      const p = V(it.lam, it.beta), o = { it, p, parts: [] }, sel = it.key === selected;
      const spr = (map, color, s, alpha) => { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthTest: false, depthWrite: false })); m.position.copy(p); m.userData = { s, alpha }; m.renderOrder = 6; this.group.add(m); o.parts.push(m); };
      if (it.kind === "true") spr(this.texRing, sel ? "#ffffff" : "#dfe6f7", sel ? 0.092 : 0.07, 1);
      else if (it.kind === "wrong") spr(this.texX, sel ? "#ffffff" : "#aeb6c8", 0.05, 1);
      else {
        for (const [e, a] of [[it.e2, 0.34], [it.e1, 0.62]]) if (e) {
          const pts = e.map(([l, b]) => V(l, b)), n = pts.length, pos = new Float32Array(9 * n); for (let i = 0; i < n; i++) { p.toArray(pos, 9 * i); pts[i].toArray(pos, 9 * i + 3); pts[(i + 1) % n].toArray(pos, 9 * i + 6); }
          const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); const m = new THREE.Mesh(geo, faceMat(it.color, a, 0.35, { depthWrite: false })); m.renderOrder = 4; this.group.add(m);
        }
        spr(this.texDot, it.color, 0.016, 1);
      }
      if (it.label) { const s = document.createElement("button"); s.type = "button"; s.className = "sky-n"; s.textContent = it.label; s.style.color = it.color; s.tabIndex = -1; if (sel) s.classList.add("on"); s.onclick = () => this.onSelect(it.key); this.labels.appendChild(s); o.tag = s; }
      this.items.push(o);
    }
    if (this.ray) { this.scene.remove(this.ray); this.ray = null; }
    const s = items.find((i) => i.key === selected && i.kind !== "true") || items.find((i) => i.key === selected);
    if (s) { this.ray = lineOf([new THREE.Vector3(), V(s.lam, s.beta)], new THREE.LineDashedMaterial({ color: s.color || "#ffffff", dashSize: 0.03, gapSize: 0.022, transparent: true, opacity: 0.9 })); this.ray.computeLineDistances(); this.scene.add(this.ray); }
  }
  face(lam, beta, dist) { this.fly = { to: V(lam, Math.max(-1.2, Math.min(1.2, beta)), dist || this.cam.position.length()), t: 0, from: this.cam.position.clone() }; }
  zoom(f) { const d = Math.max(1.45, Math.min(6, this.cam.position.length() * f)); this.fly = { to: this.cam.position.clone().setLength(d), t: 0, from: this.cam.position.clone() }; }
  reset() { this.fly = { to: this.home.clone(), t: 0, from: this.cam.position.clone() }; }
  pick(ev) {
    const b = this.r.domElement.getBoundingClientRect(), x = ev.clientX - b.left, y = ev.clientY - b.top; let best = 22, hit = null;
    for (const o of this.items) { const q = this.project(o.p); if (q.f < -0.05) continue; const d = Math.hypot(q.x - x, q.y - y); if (d < best) { best = d; hit = o; } } if (hit) this.onSelect(hit.it.key);
  }
  project(p) { const q = p.clone().project(this.cam); return { x: (q.x + 1) / 2 * this.box.clientWidth, y: (1 - q.y) / 2 * this.box.clientHeight, f: p.clone().normalize().dot(this.cam.position.clone().normalize()) }; }
  frame() {
    if (this.fly) {
      const f = this.fly; f.t = Math.min(1, f.t + 0.035); const u = f.t * f.t * (3 - 2 * f.t), a = f.from.clone().normalize(), b = f.to.clone().normalize(), ang = a.angleTo(b);
      const v = ang < 1e-4 ? b : a.multiplyScalar(Math.sin((1 - u) * ang) / Math.sin(ang)).add(b.multiplyScalar(Math.sin(u * ang) / Math.sin(ang))); this.cam.position.copy(v.setLength(f.from.length() * (1 - u) + f.to.length() * u)); if (f.t >= 1) this.fly = null;
    }
    if (this.fly) this.dirty = true; if (!this.ctl.update() && !this.dirty) return; this.dirty = false;        // draw only when something moved
    const al = 2 * Math.PI * this.time, a = this.ro, ec = 0.052, sc = [0, 1, 2].map((i) => { const k = 2 * Math.PI * i / 3, x = a * Math.cos(al) + 0.5 * ec * a * (Math.cos(2 * al - k) - 3 * Math.cos(k)), y = a * Math.sin(al) + 0.5 * ec * a * (Math.sin(2 * al - k) - 3 * Math.sin(k)), z = -Math.sqrt(3) * ec * a * Math.cos(al - k); return new THREE.Vector3(x, z, -y); });
    this.sc.forEach((m, i) => m.position.copy(sc[i])); this.tri.geometry.setFromPoints(sc); this.triL.geometry.setFromPoints(sc); this.earth.position.copy(V(al + 20 * Math.PI / 180, 0, a));
    const z = Math.min(1, this.cam.position.length() / 4.15);
    for (const o of this.items) {
      const q = this.project(o.p), near = q.f > 0 ? 1 : 0.34; for (const m of o.parts) { m.scale.setScalar(m.userData.s * (0.35 + 0.65 * z)); m.material.opacity = m.userData.alpha * near; }
      if (o.tag) { o.tag.style.transform = `translate(${(q.x + 9).toFixed(1)}px,${(q.y - 22).toFixed(1)}px)`; o.tag.style.opacity = near; o.tag.style.pointerEvents = near === 1 ? "auto" : "none"; }
    }
    const put = (d, p, dy) => { const q = this.project(p); d.style.transform = `translate(${q.x.toFixed(1)}px,${(q.y + dy).toFixed(1)}px) translateX(-50%)`; }; put(this.tags.sun, new THREE.Vector3(0.0001, 0, 0), 14); put(this.tags.earth, this.earth.position, -25); put(this.tags.lisa, V(al, 0, a), 14);
    this.r.render(this.scene, this.cam);
  }
}
