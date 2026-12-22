import {
  AmbientLight, BoxGeometry, CatmullRomCurve3, Color, CylinderGeometry, DirectionalLight, Group, HemisphereLight,
  InstancedMesh, Mesh, MeshStandardMaterial, Object3D, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene,
  ShadowMaterial, TubeGeometry, Vector3, WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const BLUE = 0x1d4ed8, ORANGE = 0xf26a1b, STONE = 0xdfe6ef, PALE = 0x9db0c6, INK = 0x33465c;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (t) => 1 - (1 - t) ** 3;
/** Overshoots a little, so the two halves settle into place. */
const settle = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const mat = (color, more = {}) => new MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.04, ...more });
const mesh = (geo, m, cast = true) => Object.assign(new Mesh(geo, m), { castShadow: cast, receiveShadow: true });

function island({ x, z, color, r = 1.5, planned }) {
  const g = new Group();
  const h = 1.5;
  const base = mesh(new CylinderGeometry(r, r * 0.86, h, 64), mat(planned ? 0xeaeff5 : STONE));
  base.position.y = -h / 2;
  const cap = mesh(new CylinderGeometry(r * 1.02, r * 1.02, 0.14, 64), mat(planned ? 0xb4c3d4 : color));
  cap.position.y = 0.02;
  g.add(base, cap);
  g.position.set(x, 0, z);
  return g;
}

/** Half a bridge, hinged where it meets its island. Local x runs towards the middle of the gap. */
function half({ length, rise, width, color, planned }) {
  const g = new Group();
  const arch = (x) => rise * (1 - ((length - x) / length) ** 2);
  const n = Math.max(6, Math.round(length / 0.27));
  const step = length / n;
  const skin = mat(planned ? PALE : color, planned ? { transparent: true, opacity: 0.8 } : {});
  const planks = new InstancedMesh(new RoundedBoxGeometry(step * 0.9, 0.13, width, 2, 0.035), skin, planned ? Math.ceil(n / 2) : n);
  planks.castShadow = !planned;
  planks.receiveShadow = true;
  const o = new Object3D();
  for (let k = 0; k < planks.count; k++) {
    const x = ((planned ? k * 2 : k) + 0.5) * step;
    o.position.set(x, arch(x), 0);
    o.rotation.z = Math.atan2(arch(x + 0.01) - arch(x - 0.01), 0.02);
    o.updateMatrix();
    planks.setMatrixAt(k, o.matrix);
  }
  g.add(planks);
  if (planned) return g;
  const line = (lift, side, radius, c) => {
    const pts = Array.from({ length: 16 }, (_, i) => { const x = (i / 15) * length; return new Vector3(x, arch(x) + lift(x), side); });
    return mesh(new TubeGeometry(new CatmullRomCurve3(pts), 40, radius, 10), mat(c));
  };
  for (const s of [-1, 1]) {
    const side = (s * width) / 2;
    g.add(line(() => 0.5, side, 0.035, INK), line((x) => -0.1 - 0.75 * (1 - x / length) ** 2, side * 0.9, 0.065, color));
    for (let i = 0; i <= 5; i++) {
      const x = Math.min(length - 0.04, (i / 5) * length);
      const post = mesh(new CylinderGeometry(0.026, 0.026, 0.5, 8), mat(INK));
      post.position.set(x, arch(x) + 0.25, side);
      g.add(post);
    }
  }
  return g;
}

/** Two halves, one from each side. join(0) is pulled apart, join(1) is lined up. */
function bridge(a, b, { width = 1.3, rise = 0.95, planned = false, flow = 'both', count = 3 } = {}) {
  const from = new Vector3(a.x, 0, a.z), to = new Vector3(b.x, 0, b.z);
  const dir = to.clone().sub(from).normalize();
  from.addScaledVector(dir, (a.r ?? 1.5) * 0.93);
  to.addScaledVector(dir, -(b.r ?? 1.5) * 0.93);
  const span = from.distanceTo(to);
  const angle = -Math.atan2(dir.z, dir.x);
  const g = new Group();
  const halves = [[from, angle, a], [to, angle + Math.PI, b]].map(([p, turn, side]) => {
    const hinge = new Group();
    hinge.position.copy(p);
    hinge.position.y = 0.08;
    hinge.rotation.order = 'YXZ';
    const h = half({ length: span / 2, rise, width, color: side.color, planned });
    hinge.add(h);
    hinge.userData.turn = turn;
    g.add(hinge);
    return hinge;
  });
  const across = new Vector3(-dir.z, 0, dir.x);
  const box = new RoundedBoxGeometry(0.4, 0.34, 0.34, 3, 0.07);
  const packets = planned ? [] : (flow === 'both' ? [1, -1] : [flow === 'out' ? 1 : -1]).flatMap((way) =>
    Array.from({ length: count }, (_, i) => {
      const p = mesh(box, mat(way > 0 ? a.color : b.color, { roughness: 0.35 }));
      p.rotation.y = angle;
      p.userData = { way, at: i / count + (way > 0 ? 0 : 0.5 / count) };
      g.add(p);
      return p;
    }));
  let joined = 0;
  return {
    group: g,
    join(t) {
      joined = t;
      halves.forEach((h, i) => {
        const off = 1 - t;
        h.rotation.y = h.userData.turn + off * (i ? 0.3 : 0.24);
        h.rotation.z = off * (i ? 0.16 : 0.36);
        h.rotation.x = off * (i ? -0.16 : 0.1);
      });
    },
    move(seconds, strength) {
      for (const p of packets) {
        const u = (p.userData.at + seconds * 0.085) % 1;
        const along = p.userData.way > 0 ? u : 1 - u;
        p.position.lerpVectors(from, to, along).addScaledVector(across, (p.userData.way * width) / 4.4);
        p.position.y = 0.33 + rise * (1 - (2 * along - 1) ** 2);
        const size = clamp(Math.min(u, 1 - u) * 14) * strength * (joined > 0.98 ? 1 : 0);
        p.visible = size > 0.01;
        p.scale.setScalar(Math.max(0.001, size));
      }
    },
  };
}

function stage(host, { look, place, reach }) {
  const canvas = host.querySelector('canvas');
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  scene.add(new HemisphereLight(0xffffff, 0xcfdcec, 1.9), new AmbientLight(0xffffff, 0.5));
  const sun = new DirectionalLight(0xffffff, 2.5);
  sun.position.set(-5, 11, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 40 });
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  const ground = new Mesh(new PlaneGeometry(80, 80), new ShadowMaterial({ color: new Color(0x274060), opacity: 0.13 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1.5;
  ground.receiveShadow = true;
  scene.add(ground);

  const camera = new PerspectiveCamera(28, 1, 0.1, 120);
  const labels = [...host.querySelectorAll('[data-at]')];
  const spots = new Map();
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  if (!still && matchMedia('(hover: hover)').matches) {
    host.addEventListener('pointermove', (e) => {
      const r = host.getBoundingClientRect();
      pointer.x = (e.clientX - r.left) / r.width - 0.5;
      pointer.y = (e.clientY - r.top) / r.height - 0.5;
    });
    host.addEventListener('pointerleave', () => { pointer.x = pointer.y = 0; });
  }
  let w = 0, h = 0, visible = false, frame = 0, last = 0, clock = 0;
  const v = new Vector3();
  const api = { scene, spots, tick: () => {}, onShow: () => {}, draw };

  function draw() {
    if (!w) return;
    const { angle, tilt, distance } = place(w / h);
    pointer.sx += (pointer.x - pointer.sx) * 0.06;
    pointer.sy += (pointer.y - pointer.sy) * 0.06;
    const a = angle + pointer.sx * 0.35, t = tilt + pointer.sy * 0.16;
    camera.position.set(Math.sin(a) * Math.cos(t) * distance, Math.sin(t) * distance, Math.cos(a) * Math.cos(t) * distance).add(look);
    camera.lookAt(look);
    renderer.render(scene, camera);
    for (const el of labels) {
      v.copy(spots.get(el.dataset.at)).project(camera);
      el.style.transform = `translate(-50%, -50%) translate(${Math.min(w - el.offsetWidth / 2 - 6, Math.max(el.offsetWidth / 2 + 6, ((v.x + 1) / 2) * w))}px, ${((1 - v.y) / 2) * h}px)`;
    }
  }
  function loop(now) {
    frame = requestAnimationFrame(loop);
    const dt = Math.min(0.2, (now - last) / 1000);
    last = now;
    clock += dt;
    api.tick(clock, dt);
    draw();
  }
  new ResizeObserver(() => {
    w = host.clientWidth;
    h = host.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  }).observe(host);
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    cancelAnimationFrame(frame);
    if (!visible) return;
    api.onShow();
    if (still) return draw();
    last = performance.now();
    frame = requestAnimationFrame(loop);
  }, { threshold: 0.12 }).observe(host);
  host.classList.add('ready');
  return api;
}

const mix = (a, b, t) => a + (b - a) * clamp(t);

function hero(host) {
  const left = { x: -4.7, z: 0, r: 1.75, color: BLUE }, right = { x: 4.7, z: 0, r: 1.75, color: ORANGE };
  const s = stage(host, {
    reach: 9,
    look: new Vector3(0, 0.15, 0),
    // Wide screens see it from the side; on a phone it runs into the distance so it still fills the space.
    place: (aspect) => {
      const wide = (aspect - 0.8) / 1.4;
      return { angle: mix(0.86, 0.3, wide), tilt: mix(0.5, 0.3, wide), distance: aspect < 1.1 ? 25 / Math.min(1, aspect * 1.08) : mix(21, 12.6, (aspect - 1.1) / 1.4) };
    },
  });
  const span = bridge(left, right, { width: 1.7, rise: 1.25, count: 4 });
  s.scene.add(island(left), island(right), span.group);
  for (const [i, side] of [left, right].entries()) {
    // Loose blocks waiting on each side: the files, mail and chats each AI can reach.
    for (const [dx, dz, dy, size] of [[-0.75, -0.75, 0, 0.5], [-0.15, -1.1, 0, 0.42], [-0.75, -0.75, 0.48, 0.38], [-0.8, 0.85, 0, 0.44]]) {
      const b = mesh(new RoundedBoxGeometry(size, size, size, 3, 0.07), mat(i ? 0xffb488 : 0x8fb0ff));
      b.position.set(side.x + (i ? -dx : dx), 0.1 + size / 2 + dy, dz);
      b.rotation.y = dx * 2 + dz;
      s.scene.add(b);
    }
  }
  s.spots.set('claude', new Vector3(left.x, -0.72, left.r + 0.05));
  s.spots.set('chatgpt', new Vector3(right.x, -0.72, right.r + 0.05));

  const button = host.parentElement.querySelector('[data-toggle]');
  const status = host.parentElement.querySelector('[data-status]');
  let target = 1, t = still ? 1 : 0, wait = 0.7, flow = still ? 1 : 0;
  let said = '';
  const say = () => {
    button.textContent = target ? 'Pull it apart' : 'Join it up';
    const now = t === 1 ? 'Data crosses both ways.' : 'You copy and paste.';
    if (now !== said) status.textContent = said = now;
  };
  say();
  button.hidden = false;
  button.addEventListener('click', () => {
    target = 1 - target;
    wait = 0;
    say();
    if (still) { t = flow = target; say(); span.join(t); span.move(1.2, flow); s.draw(); }
  });
  span.join(t);
  span.move(1.2, flow);
  s.tick = (now, dt) => {
    wait -= dt;
    if (wait <= 0) t = clamp(t + (target ? dt / 1.7 : -dt / 0.9));
    say();
    flow = clamp(flow + (t === 1 ? dt * 1.6 : -dt * 6));
    const pose = target ? settle(t) : ease(t);
    // While it is apart the halves drift, as if looking for each other.
    span.join(pose - (1 - t) * 0.07 * Math.sin(now * 1.6));
    span.move(now, flow);
  };
}

function map(host) {
  const at = {
    claude: { x: -3, z: 0.3, r: 1.25, color: BLUE }, chatgpt: { x: 3, z: 0.3, r: 1.25, color: ORANGE },
    gemini: { x: 0, z: 4.6, r: 1.05, color: 0x4b6a8c }, editors: { x: 0, z: -4, r: 1.05, color: 0x4b6a8c },
    perplexity: { x: -7, z: -3.2, r: 0.95, planned: true }, copilot: { x: 7, z: -3.2, r: 0.95, planned: true },
    mistral: { x: -7, z: 3.8, r: 0.95, planned: true }, more: { x: 7, z: 3.8, r: 0.95, planned: true },
  };
  const s = stage(host, {
    reach: 13,
    look: new Vector3(0, -0.3, 0.2),
    place: (aspect) => ({ angle: 0, tilt: mix(1.0, 0.72, (aspect - 0.8) / 1.2), distance: 23.5 * Math.max(1, 1.9 / aspect) }),
  });
  const thin = { width: 0.85, rise: 0.5, count: 2 };
  const links = [
    bridge(at.claude, at.chatgpt, { width: 1.2, rise: 0.7, count: 3 }),
    bridge(at.gemini, at.claude, { ...thin, flow: 'out' }), bridge(at.gemini, at.chatgpt, { ...thin, flow: 'out' }),
    bridge(at.editors, at.claude, { ...thin, flow: 'out' }), bridge(at.editors, at.chatgpt, { ...thin, flow: 'out' }),
    bridge(at.perplexity, at.claude, { ...thin, planned: true }), bridge(at.mistral, at.claude, { ...thin, planned: true }),
    bridge(at.copilot, at.chatgpt, { ...thin, planned: true }), bridge(at.more, at.chatgpt, { ...thin, planned: true }),
  ];
  for (const [name, i] of Object.entries(at)) {
    s.scene.add(island(i));
    s.spots.set(name, new Vector3(i.x, -0.62, i.z + i.r));
  }
  for (const l of links) s.scene.add(l.group);
  const t = links.map(() => (still ? 1 : 0));
  let age = 0, flow = still ? 1 : 0;
  links.forEach((l) => { l.join(still ? 1 : 0); l.move(1.2, flow); });
  s.tick = (now, dt) => {
    age += dt;
    links.forEach((l, i) => {
      t[i] = clamp((age - 0.2 - i * 0.16) / 1.1);
      l.join(settle(t[i]));
      l.move(now, clamp(age - 1.8 - i * 0.1));
    });
  };
}

for (const [id, build] of [['hero-scene', hero], ['map-scene', map]]) {
  const host = document.getElementById(id);
  // Without WebGL the still picture in the page stays in place.
  try { if (host) build(host); } catch (e) { host.classList.add('failed'); console.warn('3D scene unavailable', e); }
}
