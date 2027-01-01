/**
 * viewer.js — the shared Three.js viewer for all five SDF systems.
 *
 * Each system is a recipe module (src/systems/<id>.js) exporting
 * { id, label, tagline, desc, sliders, defaultOpts, recipe, createWorld,
 *   views, defaultView }. Its demo page is a thin shell that calls
 *   startViewer(system); this file builds the UI from that definition and
 *   runs the whole pipeline: compose SDF -> sample -> Surface Nets ->
 *   colourise (+AO) -> ice mesh -> river/dust/labels -> render, with orbit
 *   + zoom-to-cursor + double-click focus, an Unreal-style WASD fly camera,
 *   section slice, sun control and OBJ export.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { DOMAIN } from "./terrain.js";
import { colorize, makeGrid, meshSurfaceNets, meshToOBJ, sampleFieldAsync } from "./mesher.js";

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// UI generation: each system page is a thin shell; the viewer builds the
// whole interface (title, panel, tours, how-it's-built) from the system
// module so there is exactly one viewer implementation to maintain.
// ---------------------------------------------------------------------------
const UI_CSS = `
  :root{
    --accent:#e8a34c; --accent2:#7fc7de; --panel:rgba(14,16,20,.78);
    --panel-brd:rgba(255,255,255,.12); --txt:#eef1f4; --dim:#a7b0b8;
  }
  *{box-sizing:border-box}
  html,body{margin:0;height:100%;overflow:hidden;background:#0b0d10;color:var(--txt);
    font-family:ui-sans-system,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  #scene{position:fixed;inset:0}
  #scene canvas{display:block}
  .glass{background:var(--panel);border:1px solid var(--panel-brd);border-radius:14px;
    backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
    box-shadow:0 10px 34px rgba(0,0,0,.45)}
  #title{position:fixed;top:14px;left:14px;padding:12px 16px;z-index:20;max-width:min(430px,86vw)}
  #title h1{margin:0;font-size:19px;letter-spacing:.14em;font-weight:800}
  #title h1 .sdf{color:var(--accent)}
  #title p{margin:5px 0 0;font-size:12.5px;color:var(--dim);line-height:1.45}
  #title p b{color:var(--txt)}
  #panel{position:fixed;left:14px;top:118px;width:288px;max-width:86vw;z-index:20;
    padding:12px 14px 14px;max-height:calc(100vh - 210px);overflow-y:auto}
  #panel h2{margin:2px 0 8px;font-size:11px;letter-spacing:.18em;color:var(--dim);font-weight:700}
  .sysdesc{font-size:11.5px;color:var(--dim);line-height:1.55;margin-bottom:7px}
  .syslinks{font-size:11.5px;color:var(--dim);margin-bottom:2px;line-height:1.6}
  .syslinks a{color:var(--accent2);text-decoration:none;font-weight:700}
  .syslinks a:hover{text-decoration:underline}
  .row{margin:10px 0 0}
  .row label{display:flex;justify-content:space-between;font-size:12px;color:var(--dim);margin-bottom:4px}
  .row label output{color:var(--accent);font-variant-numeric:tabular-nums;font-weight:700}
  input[type=range]{width:100%;accent-color:var(--accent);height:20px;margin:0}
  input[type=number],select{width:100%;background:rgba(255,255,255,.07);color:var(--txt);
    border:1px solid var(--panel-brd);border-radius:8px;padding:6px 8px;font-size:13px}
  .checks{display:grid;grid-template-columns:1fr 1fr;gap:6px 10px;margin-top:10px;font-size:12px}
  .checks label{display:flex;gap:6px;align-items:center;color:var(--dim);cursor:pointer}
  .checks input{accent-color:var(--accent)}
  .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:10px;
    border:1px solid var(--panel-brd);background:rgba(255,255,255,.07);color:var(--txt);
    padding:9px 12px;font-size:13px;font-weight:700;cursor:pointer}
  .btn:hover{background:rgba(255,255,255,.13)}
  .btn.active{border-color:var(--accent);background:rgba(232,163,76,.18)}
  .btn.primary{background:var(--accent);color:#1c1206;border-color:transparent;width:100%;margin-top:14px}
  .btn.primary:hover{background:#f2b264}
  .btnrow{display:flex;gap:8px;margin-top:8px}
  .btnrow .btn{flex:1;font-size:12px;padding:8px 6px}
  .btn:disabled{opacity:.45;cursor:wait}
  #stats{margin-top:12px;font-size:11.5px;line-height:1.6;color:var(--dim);
    border-top:1px solid var(--panel-brd);padding-top:10px;font-variant-numeric:tabular-nums}
  #stats b{color:var(--txt)}
  #tours{position:fixed;left:50%;transform:translateX(-50%);bottom:14px;z-index:20;
    display:flex;gap:6px;padding:8px;max-width:94vw;overflow-x:auto}
  #tours button{white-space:nowrap;border-radius:9px;border:1px solid var(--panel-brd);
    background:rgba(255,255,255,.06);color:var(--txt);padding:8px 12px;font-size:12.5px;font-weight:600;cursor:pointer}
  #tours button:hover{background:rgba(232,163,76,.25)}
  #tours button.active{background:var(--accent);color:#1c1206;border-color:transparent}
  #how{position:fixed;right:14px;bottom:14px;z-index:20;width:300px;max-width:86vw;padding:10px 14px}
  #how summary{cursor:pointer;font-size:12px;font-weight:800;letter-spacing:.12em;color:var(--accent)}
  #how ol{margin:9px 0 4px;padding-left:18px;font-size:12px;line-height:1.65;color:var(--dim)}
  #how ol b{color:var(--txt)}
  #how ol .minus{color:#f08a6b;font-weight:800}
  #how ol .plus{color:#9ad48a;font-weight:800}
  #labels{position:fixed;inset:0;pointer-events:none;z-index:10;overflow:hidden}
  .lbl{position:absolute;transform:translate(-50%,-130%);white-space:nowrap;
    font-size:11px;font-weight:700;letter-spacing:.02em;color:#fff;
    background:rgba(10,12,15,.72);border:1px solid rgba(255,255,255,.25);
    padding:4px 8px;border-radius:999px}
  .lbl::after{content:"";position:absolute;left:50%;top:100%;transform:translateX(-50%);
    border:5px solid transparent;border-top-color:rgba(10,12,15,.72)}
  #progress{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:40;
    width:min(420px,88vw);padding:18px 20px;text-align:center}
  #progress .bar{height:10px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden;margin:12px 0 8px}
  #progressBar{height:100%;width:0%;background:linear-gradient(90deg,var(--accent),var(--accent2));transition:width .15s}
  #progressText{font-size:12.5px;color:var(--dim)}
  #hint{position:fixed;top:14px;right:14px;z-index:20;padding:9px 13px;font-size:12px;color:var(--dim)}
  #hint b{color:var(--txt)}
  @media (max-width:820px){
    #how{display:none}
    #panel{top:auto;bottom:74px;max-height:44vh}
    #title p{display:none}
    #hint{display:none}
  }
`;

const SLIDER_DEFS = [
  { key: "seed", id: "seedInput", out: "seedOut", label: "Seed", type: "number", def: 7, always: true },
  { key: "erosion", id: "erosionRange", out: "erosionOut", label: "Erosion detail", def: 0.75, min: 0, max: 1.5, step: 0.05 },
  { key: "strata", id: "strataRange", out: "strataOut", label: "Strata bands", def: 1, min: 0.4, max: 2.2, step: 0.05 },
  { key: "width", id: "widthRange", out: "widthOut", label: "Canyon width", def: 1, min: 0.7, max: 1.3, step: 0.02 },
  { key: "cave", id: "caveRange", out: "caveOut", label: "Cave size", def: 1, min: 0.7, max: 1.45, step: 0.02 },
  { key: "snow", id: "snowRange", out: "snowOut", label: "Snowline (m)", def: 29, min: 8, max: 40, step: 1 },
];
const SLIDER_OPT = { seed: "seed", erosion: "erosion", strata: "strata", width: "canyonWidthScale", cave: "caveScale", snow: "snowline" };
const SYSTEMS_NAV = [["", "Hub"], ["canyon", "Canyon"], ["cave", "Cave"], ["arch", "Arch & Bridge"], ["ice", "Ice"], ["formations", "Formations"]];

function buildUI(SYSTEM) {
  document.title = "Frontier SDF Rock System · " + SYSTEM.label;
  const style = document.createElement("style");
  style.textContent = UI_CSS;
  document.head.appendChild(style);

  const sliderRows = SLIDER_DEFS.map((d) => {
    const show = d.always || (SYSTEM.sliders || []).includes(d.key);
    const hide = show ? "" : ' style="display:none"';
    if (d.type === "number")
      return `<div class="row" data-slider="${d.key}"${hide}><label>${d.label} <output id="${d.out}"></output></label><input type="number" id="${d.id}" value="${d.def}" step="1"></div>`;
    return `<div class="row" data-slider="${d.key}"${hide}><label>${d.label} <output id="${d.out}"></output></label><input type="range" id="${d.id}" min="${d.min}" max="${d.max}" step="${d.step}" value="${d.def}"></div>`;
  }).join("");

  const nav = SYSTEMS_NAV.map(([id, label]) => {
    const href = id ? `../${id}/` : "../";
    const cur = id === SYSTEM.id ? ' style="color:var(--accent);text-decoration:underline"' : "";
    return `<a href="${href}"${cur}>${label}</a>`;
  }).join(" · ");

  const tours = SYSTEM.views.map((v, i) =>
    `<button data-view="${v.id}"${i === 0 ? ' class="active"' : ""}>${v.label}</button>`).join("");

  const recipe = SYSTEM.recipe.map((s) => `<li>${s}</li>`).join("");

  const wrap = document.createElement("div");
  wrap.innerHTML = `
<header id="title" class="glass">
  <h1>FRONTIER <span class="sdf">SDF ROCK SYSTEM</span></h1>
  <p><b>${SYSTEM.label}</b> — ${SYSTEM.tagline}</p>
</header>

<div id="hint" class="glass"><b>Drag</b> orbit · <b>wheel</b> zoom to cursor · <b>right-drag</b> pan · <b>double-click</b> focus · <b>V</b> fly cam</div>

<aside id="panel" class="glass">
  <h2>${SYSTEM.label.toUpperCase()}</h2>
  <div class="sysdesc">${SYSTEM.desc}</div>
  <div class="syslinks"><b>Systems:</b> ${nav}</div>

  <h2 style="margin-top:14px">LANDSCAPE</h2>
  ${sliderRows}

  <h2 style="margin-top:16px">SUN (LIVE)</h2>
  <div class="row"><label>Azimuth <output id="sunAzOut"></output></label>
    <input type="range" id="sunAzRange" min="0" max="360" step="1" value="215"></div>
  <div class="row"><label>Elevation <output id="sunElRangeOut"></output></label>
    <input type="range" id="sunElRange" min="6" max="75" step="1" value="32"></div>

  <h2 style="margin-top:16px">SECTION SLICE (SHOWS THE CAVES ARE REAL)</h2>
  <div class="row"><label>Slice plane X <output id="sliceOut"></output></label>
    <input type="range" id="sliceRange" min="-44" max="44" step="0.5" value="44">
    <div class="checks" style="margin-top:2px"><label><input type="checkbox" id="sliceCheck"> Enable slice</label></div></div>

  <h2 style="margin-top:16px">CAMERA</h2>
  <div class="btnrow" style="margin-top:0">
    <button class="btn" id="camOrbitBtn">◎ Orbit</button>
    <button class="btn" id="camFlyBtn">Unreal fly · WASD</button>
  </div>
  <div style="font-size:11px;color:var(--dim);margin-top:6px;line-height:1.55">
    Fly: <b style="color:var(--txt)">drag</b> look · <b style="color:var(--txt)">WASD</b> move ·
    <b style="color:var(--txt)">Q/E</b> down/up · <b style="color:var(--txt)">Shift</b> boost ·
    <b style="color:var(--txt)">wheel</b> speed <span id="flySpeedOut" style="color:var(--accent);font-weight:700">×1.0</span><br>
    Orbit: wheel zooms to cursor · double-click rock to focus · <b style="color:var(--txt)">V</b> toggles fly · <b style="color:var(--txt)">Esc</b> exits fly
  </div>

  <h2 style="margin-top:16px">QUALITY &amp; VIEW</h2>
  <div class="row"><label>Mesh resolution</label>
    <select id="resolutionSelect">
      <option value="1.6">Draft — fast preview</option>
      <option value="1.05" selected>Balanced — recommended</option>
      <option value="0.72">Cinematic — slow, fine caves</option>
    </select></div>
  <div class="checks">
    <label><input type="checkbox" id="labelsCheck" checked> Labels</label>
    <label><input type="checkbox" id="riverCheck" checked> River</label>
    <label><input type="checkbox" id="dustCheck" checked> Dust motes</label>
    <label><input type="checkbox" id="orbitCheck"> Auto-orbit</label>
    <label><input type="checkbox" id="wireCheck"> Wireframe</label>
  </div>

  <button class="btn primary" id="rebuildBtn">⟳ Rebuild world</button>
  <div class="btnrow">
    <button class="btn" id="exportBtn">↓ Export rock OBJ</button>
    <button class="btn" id="exportIceBtn">↓ Export ice OBJ</button>
  </div>

  <div id="stats">Building…</div>
</aside>

<details id="how" class="glass">
  <summary>HOW THIS SYSTEM IS BUILT</summary>
  <ol>${recipe}</ol>
</details>

<nav id="tours" class="glass">
  ${tours}
</nav>

<div id="progress" class="glass">
  <div style="font-weight:800;letter-spacing:.12em;font-size:13px">CARVING ROCK FROM THE FIELD…</div>
  <div class="bar"><div id="progressBar"></div></div>
  <div id="progressText">Starting</div>
</div>`;
  while (wrap.firstChild) document.body.appendChild(wrap.firstChild);

  // initial slider values come from the system's default options
  for (const d of SLIDER_DEFS) {
    const el = document.getElementById(d.id);
    const v = (SYSTEM.defaultOpts || {})[SLIDER_OPT[d.key]];
    if (el && v !== undefined) el.value = v;
  }
}

export function startViewer(SYSTEM) {
  buildUI(SYSTEM);
  // ---------------------------------------------------------------- renderer
  const container = $("scene");
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.localClippingEnabled = true;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcbb59a, 150, 560);

  const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.1, 1400);
  camera.position.set(-58, 46, 72);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = 1.62;
  controls.minDistance = 1.0;
  controls.maxDistance = 420;
  controls.target.set(0, 9, -10);
  controls.autoRotateSpeed = 0.55;
  controls.screenSpacePanning = false; // pan slides along the ground plane, never dives under terrain
  // Zoom uses our own zoom-to-cursor handler (see cameras section below):
  // the scale factor is clamped BEFORE it is applied, so reaching the
  // min/max distance is a smooth stop instead of a jump.
  controls.enableZoom = false;
  const MIN_ZOOM = 1.0, MAX_ZOOM = 420;

  // ---------------------------------------------------------------- cameras
  // Orbit (drag / pan / zoom-to-cursor / double-click focus) plus an
  // Unreal-style WASD fly camera. Toggle with the CAMERA buttons, V, or Esc.
  const raycaster = new THREE.Raycaster();
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
  const UP_VEC = new THREE.Vector3(0, 1, 0);
  const cvs = renderer.domElement;

  const fly = {
    mode: "orbit",
    yaw: 0, pitch: 0,
    vel: new THREE.Vector3(),
    keys: new Set(),
    speedMul: 1, baseSpeed: 16,
    lookId: null, lastLook: null, lastMid: null, lastPinch: 0,
    orbitDist: 100,
  };
  const pointers = new Map();

  // Zoom toward the point under the cursor: camera and target both move
  // toward that point by the same fraction, so the point stays under the
  // cursor, the view direction is unchanged, and the radius scales by s.
  // s is clamped against MIN_ZOOM/MAX_ZOOM BEFORE applying — hitting a
  // limit is a smooth stop, never a jump.
  function applyZoomToPoint(s, cx, cy) {
    const r0 = camera.position.distanceTo(controls.target);
    if (r0 < 1e-4) return;
    const ndc = new THREE.Vector2((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const n = camera.getWorldDirection(tmpA);
    const denom = raycaster.ray.direction.dot(n);
    const P = tmpB.copy(controls.target);
    if (Math.abs(denom) > 1e-4) {
      const t = tmpC.copy(controls.target).sub(camera.position).dot(n) / denom;
      if (t > 0) P.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, t);
    }
    let r1 = clamp(r0 * s, MIN_ZOOM, MAX_ZOOM);
    if (s < 1) r1 = Math.min(r1, r0);       // zooming in never reverses (e.g. focus < MIN_ZOOM away)
    else if (s > 1) r1 = Math.max(r1, r0);  // same for zooming out past MAX_ZOOM
    const f = 1 - r1 / r0;
    if (!f) return;
    camera.position.addScaledVector(tmpC.copy(P).sub(camera.position), f);
    controls.target.addScaledVector(tmpC.copy(P).sub(controls.target), f);
    flyAnim = null;
  }

  function syncCamUI() {
    $("camOrbitBtn").classList.toggle("active", fly.mode === "orbit");
    $("camFlyBtn").classList.toggle("active", fly.mode === "fly");
    $("hint").innerHTML = fly.mode === "fly"
      ? "<b>WASD</b> fly · <b>Q/E</b> down/up · <b>Shift</b> boost · <b>wheel</b> speed · <b>drag</b> look · <b>Esc</b> orbit"
      : "<b>Drag</b> orbit · <b>wheel</b> zoom to cursor · <b>right-drag</b> pan · <b>double-click</b> focus · <b>V</b> fly cam";
    $("flySpeedOut").textContent = "×" + fly.speedMul.toFixed(1);
  }

  function setCamMode(mode) {
    if (mode === fly.mode) { syncCamUI(); return; }
    if (mode === "fly") {
      flyAnim = null;
      fly.orbitDist = camera.position.distanceTo(controls.target);
      camera.getWorldDirection(tmpA);
      fly.pitch = Math.asin(clamp(tmpA.y, -1, 1));
      fly.yaw = Math.atan2(-tmpA.x, -tmpA.z);
      camera.rotation.order = "YXZ";
      camera.rotation.set(fly.pitch, fly.yaw, 0);
      fly.vel.set(0, 0, 0);
      fly.keys.clear();
      controls.enabled = false;
      controls.autoRotate = false;
      fly.mode = "fly";
      cvs.style.cursor = "crosshair";
    } else {
      fly.mode = "orbit";
      fly.keys.clear();
      fly.vel.set(0, 0, 0);
      fly.lookId = null; fly.lastMid = null; fly.lastPinch = 0;
      controls.enabled = pointers.size < 2;
      camera.getWorldDirection(tmpA);
      const d = clamp(fly.orbitDist || 60, 6, 160);
      controls.target.copy(camera.position).addScaledVector(tmpA, d);
      controls.autoRotate = $("orbitCheck").checked;
      cvs.style.cursor = "";
    }
    syncCamUI();
  }

  const wishDir = new THREE.Vector3(), wishVel = new THREE.Vector3();
  function updateFly(dt) {
    const k = fly.keys;
    const f = ((k.has("KeyW") || k.has("ArrowUp")) ? 1 : 0) - ((k.has("KeyS") || k.has("ArrowDown")) ? 1 : 0);
    const r = ((k.has("KeyD") || k.has("ArrowRight")) ? 1 : 0) - ((k.has("KeyA") || k.has("ArrowLeft")) ? 1 : 0);
    const u = ((k.has("KeyE") || k.has("Space")) ? 1 : 0) -
              ((k.has("KeyQ") || k.has("KeyC") || k.has("ControlLeft") || k.has("ControlRight")) ? 1 : 0);
    camera.getWorldDirection(tmpA);
    tmpB.crossVectors(tmpA, UP_VEC);
    if (tmpB.lengthSq() < 1e-6) tmpB.set(1, 0, 0); else tmpB.normalize();
    wishDir.set(0, 0, 0).addScaledVector(tmpA, f).addScaledVector(tmpB, r);
    wishDir.y += u;
    if (wishDir.lengthSq() > 1) wishDir.normalize();
    const boost = (k.has("ShiftLeft") || k.has("ShiftRight")) ? 3.2 : 1;
    wishVel.copy(wishDir).multiplyScalar(fly.baseSpeed * fly.speedMul * boost);
    fly.vel.lerp(wishVel, 1 - Math.exp(-dt * 7)); // smooth UE-style acceleration
    camera.position.addScaledVector(fly.vel, dt);
    camera.rotation.set(fly.pitch, fly.yaw, 0);
  }

  // wheel: zoom-to-cursor in orbit mode, fly-speed in fly mode
  cvs.addEventListener("wheel", (e) => {
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1); // normalize line-mode wheels
    if (fly.mode === "fly") {
      e.preventDefault();
      fly.speedMul = clamp(fly.speedMul * Math.exp(-dy * 0.0012), 0.08, 10);
      syncCamUI();
    } else {
      e.preventDefault();
      applyZoomToPoint(clamp(Math.exp(dy * 0.0012), 0.6, 1.7), e.clientX, e.clientY);
    }
  }, { passive: false });
  cvs.addEventListener("contextmenu", (e) => e.preventDefault()); // RMB look in fly mode

  function ptrMidpoint() {
    const pts = [...pointers.values()];
    return {
      x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2,
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
    };
  }
  cvs.addEventListener("pointerdown", (e) => {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (fly.mode === "fly") {
      if (pointers.size === 1 && (e.pointerType === "touch" || e.button === 0 || e.button === 2)) {
        fly.lookId = e.pointerId;
        fly.lastLook = { x: e.clientX, y: e.clientY };
      } else if (pointers.size === 2) {
        fly.lookId = null;
        fly.lastMid = ptrMidpoint();
      }
    } else if (pointers.size === 2 && e.pointerType !== "mouse") {
      controls.enabled = false; // pinch-zoom is handled below
      const m = ptrMidpoint();
      fly.lastMid = m; fly.lastPinch = m.dist;
    }
  });
  cvs.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (fly.mode === "fly") {
      if (fly.lookId === e.pointerId && pointers.size === 1 && fly.lastLook) {
        const dx = e.clientX - fly.lastLook.x, dy = e.clientY - fly.lastLook.y;
        fly.lastLook = { x: e.clientX, y: e.clientY };
        fly.yaw -= dx * 0.0026;
        fly.pitch = clamp(fly.pitch - dy * 0.0026, -1.54, 1.54);
        camera.rotation.set(fly.pitch, fly.yaw, 0);
      } else if (pointers.size === 2 && fly.lastMid) {
        // two-finger drag: push forward/back + strafe
        const m = ptrMidpoint();
        const dx = m.x - fly.lastMid.x, dy = m.y - fly.lastMid.y;
        fly.lastMid = m;
        camera.getWorldDirection(tmpA);
        tmpB.crossVectors(tmpA, UP_VEC).normalize();
        camera.position.addScaledVector(tmpA, -dy * 0.07).addScaledVector(tmpB, dx * 0.07);
      }
    } else if (pointers.size === 2 && fly.lastMid && e.pointerType !== "mouse") {
      // pinch zoom toward the pinch midpoint
      const m = ptrMidpoint();
      if (fly.lastPinch > 0 && m.dist > 0) applyZoomToPoint(clamp(fly.lastPinch / m.dist, 0.85, 1.18), m.x, m.y);
      fly.lastMid = m; fly.lastPinch = m.dist;
    }
  });
  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (fly.lookId === e.pointerId) fly.lookId = null;
    if (pointers.size < 2) {
      fly.lastMid = null; fly.lastPinch = 0;
      if (fly.mode === "orbit") controls.enabled = true;
    }
  }
  cvs.addEventListener("pointerup", endPointer);
  cvs.addEventListener("pointercancel", endPointer);

  const isEditableTarget = (t) =>
    t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
  addEventListener("keydown", (e) => {
    if (isEditableTarget(e.target)) return; // never steal keys from sliders/inputs
    if (e.code === "Escape" && fly.mode === "fly") { setCamMode("orbit"); return; }
    if (e.code === "KeyV" && !e.repeat) { setCamMode(fly.mode === "fly" ? "orbit" : "fly"); return; }
    if (fly.mode !== "fly") return;
    if (e.code === "Space") e.preventDefault(); // Space = fly up, not button activation
    fly.keys.add(e.code);
  });
  addEventListener("keyup", (e) => fly.keys.delete(e.code));
  addEventListener("blur", () => fly.keys.clear());

  $("camOrbitBtn").addEventListener("click", (e) => { setCamMode("orbit"); e.currentTarget.blur(); });
  $("camFlyBtn").addEventListener("click", (e) => { setCamMode("fly"); e.currentTarget.blur(); });

  // double-click a rock face to move the orbit focus point there
  cvs.addEventListener("dblclick", (e) => {
    if (fly.mode !== "orbit" || !rockMesh) return;
    const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects([rockMesh, iceMesh].filter(Boolean), false);
    if (hits.length) { flyAnim = null; controls.target.copy(hits[0].point); }
  });

  syncCamUI();

  // sky dome: gradient + sun glow
  const skyUniforms = {
    topColor: { value: new THREE.Color(0x5d7ea6) },
    horizonColor: { value: new THREE.Color(0xcbb59a) },
    sunDirection: { value: new THREE.Vector3(0, 1, 0) },
    sunColor: { value: new THREE.Color(0xffd9a8) },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(700, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: skyUniforms,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 topColor, horizonColor, sunColor; uniform vec3 sunDirection; varying vec3 vDir;
        void main(){
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
          float s = max(dot(normalize(vDir), normalize(sunDirection)), 0.0);
          col += sunColor * (pow(s, 350.0) * 1.6 + pow(s, 8.0) * 0.22);
          gl_FragColor = vec4(col, 1.0);
        }`,
    })
  );
  sky.frustumCulled = false;
  scene.add(sky);

  // lights
  const sun = new THREE.DirectionalLight(0xffd9a8, 3.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -85; sun.shadow.camera.right = 85;
  sun.shadow.camera.top = 85; sun.shadow.camera.bottom = -85;
  sun.shadow.camera.near = 20; sun.shadow.camera.far = 420;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.55;
  sun.target.position.set(0, 6, 0);
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xbcd3e8, 0x8a6a4e, 0.85);
  scene.add(hemi);
  // warm spelunker lamps in the cave chambers (interior fill — the sun never reaches in)
  const caveLampA = new THREE.PointLight(0xffc978, 0, 30, 1.8);
  const caveLampB = new THREE.PointLight(0xffc978, 0, 34, 1.8);
  scene.add(caveLampA, caveLampB);

  // soft cool bounce into the gorge so shadowed walls keep detail (cinematic fill)
  const bounce = new THREE.DirectionalLight(0x9db8cc, 0.5);
  bounce.position.set(60, 30, -40);
  scene.add(bounce);

  function updateSun() {
    const az = (+$("sunAzRange").value) * Math.PI / 180;
    const el = (+$("sunElRange").value) * Math.PI / 180;
    const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    sun.position.copy(dir).multiplyScalar(190).add(new THREE.Vector3(0, 6, 0));
    skyUniforms.sunDirection.value.copy(dir);
    $("sunAzOut").textContent = `${$("sunAzRange").value}°`;
    $("sunElRangeOut").textContent = `${$("sunElRange").value}°`;
  }

  // section-slice clipping plane (reveals cave interiors as a cutting plane)
  const slicePlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 44);

  // ---------------------------------------------------------------- materials
  const rockMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.94, metalness: 0.0,
    clippingPlanes: [slicePlane], clipShadows: true,
  });
  const iceMat = new THREE.MeshPhysicalMaterial({
    color: 0xcfeeff, vertexColors: true, roughness: 0.16, metalness: 0.0,
    transparent: true, opacity: 0.9, clearcoat: 0.6, clearcoatRoughness: 0.25,
    emissive: 0x122c3a, clippingPlanes: [slicePlane], clipShadows: true,
  });

  // river: canvas flow texture scrolled each frame
  function makeFlowTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#8fc3d8"; g.fillRect(0, 0, 256, 256);
    let s = 12345;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 900; i++) {
      const x = rnd() * 256, y = rnd() * 256, l = 6 + rnd() * 26;
      g.strokeStyle = rnd() < 0.5 ? "rgba(255,255,255,0.20)" : "rgba(38,96,120,0.20)";
      g.lineWidth = 1 + rnd() * 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 3 - 1.5, y + l); g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const flowTex = makeFlowTexture();
  const riverMat = new THREE.MeshStandardMaterial({
    map: flowTex, color: 0x9fd2e2, roughness: 0.16, metalness: 0.05,
    transparent: true, opacity: 0.86,
  });

  // dust motes drifting in the gorge light
  function makeDust(riverPts) {
    const N = 650;
    const pos = new Float32Array(N * 3);
    const base = [];
    let s = 999;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < N; i++) {
      const r = riverPts[Math.floor(rnd() * riverPts.length)];
      const x = r.x + (rnd() - 0.5) * (r.w * 3.4), z = r.z + (rnd() - 0.5) * 14, y = r.y + 1 + rnd() * 17;
      base.push([x, y, z, rnd() * Math.PI * 2]);
      pos.set([x, y, z], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffe2b0, size: 0.17, transparent: true, opacity: 0.4,
      depthWrite: false, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.userData.base = base;
    return pts;
  }

  // ---------------------------------------------------------------- backdrop
  let backdrop = null;
  function makeBackdrop(climate) {
    if (backdrop) { scene.remove(backdrop); backdrop.traverse((o) => { o.geometry?.dispose(); }); }
    backdrop = new THREE.Group();
    const groundCol = climate === "ice" ? 0xaebfca : 0xb28c63;
    const mesaCol = climate === "ice" ? 0x7d8f9c : 0x9a6a4c;
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(640, 48).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: groundCol, roughness: 1 })
    );
    ground.position.y = -7.7;
    ground.receiveShadow = true;
    backdrop.add(ground);
    let seed = 4242;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const mesaMat = new THREE.MeshStandardMaterial({ color: mesaCol, roughness: 1, flatShading: true });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.4;
      const dist = 190 + rnd() * 160, r = 34 + rnd() * 46, h = 26 + rnd() * 34;
      const mesa = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.66, r, h, 7), mesaMat);
      mesa.position.set(Math.cos(a) * dist, -8 + h / 2, Math.sin(a) * dist);
      mesa.rotation.y = rnd() * Math.PI;
      backdrop.add(mesa);
    }
    scene.add(backdrop);
  }

  // ---------------------------------------------------------------- river ribbon
  function makeRiver(riverPts, climate) {
    const n = riverPts.length;
    const pos = new Float32Array(n * 2 * 3);
    const uv = new Float32Array(n * 2 * 2);
    const idx = [];
    for (let i = 0; i < n; i++) {
      const p = riverPts[i];
      const pPrev = riverPts[Math.max(0, i - 1)], pNext = riverPts[Math.min(n - 1, i + 1)];
      let tx = pNext.x - pPrev.x, tz = pNext.z - pPrev.z;
      const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const px = -tz, pz = tx;
      pos.set([p.x - px * p.w, p.y, p.z - pz * p.w], i * 6);
      pos.set([p.x + px * p.w, p.y, p.z + pz * p.w], i * 6 + 3);
      uv.set([0, i * 0.32, 1, i * 0.32], i * 4);
      if (i < n - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setIndex(idx);
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, riverMat);
    mesh.receiveShadow = true;
    riverMat.color.set(climate === "ice" ? 0xd6ecf5 : 0x9fd2e2);
    riverMat.opacity = climate === "ice" ? 0.96 : 0.86;
    riverMat.roughness = climate === "ice" ? 0.42 : 0.16;
    return mesh;
  }

  // ---------------------------------------------------------------- build pipeline
  let world = null, rockMesh = null, iceMesh = null, riverMesh = null, dust = null;
  let rockMeshData = null, iceMeshData = null;
  let building = false;

  const progressEl = $("progress"), progressBar = $("progressBar"), progressText = $("progressText");
  function setProgress(f, text) {
    progressBar.style.width = `${Math.round(clamp(f, 0, 1) * 100)}%`;
    if (text) progressText.textContent = text;
  }

  function readLandscapeOpts() {
    return {
      ...(SYSTEM.defaultOpts || {}),
      seed: parseInt($("seedInput").value || "7", 10),
      erosion: +$("erosionRange").value,
      strata: +$("strataRange").value,
      canyonWidthScale: +$("widthRange").value,
      caveScale: +$("caveRange").value,
      snowline: +$("snowRange").value,
    };
  }

  function toThreeGeometry(meshData) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(meshData.positions, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(meshData.normals, 3));
    if (meshData.colors) geo.setAttribute("color", new THREE.BufferAttribute(meshData.colors, 3));
    geo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 14, 0), 160);
    return geo;
  }

  async function build() {
    if (building) return;
    building = true;
    $("rebuildBtn").disabled = true;
    progressEl.style.display = "block";
    setProgress(0.02, "Composing SDF booleans…");
    await new Promise((r) => setTimeout(r, 30)); // let the overlay paint

    try {
      const t0 = performance.now();
      world = SYSTEM.createWorld(readLandscapeOpts());
      const cell = +$("resolutionSelect").value;
      const margin = 2.4;
      const grid = makeGrid(
        [DOMAIN.min[0] - margin, DOMAIN.min[1] - margin, DOMAIN.min[2] - margin],
        [DOMAIN.max[0] + margin, DOMAIN.max[1] + margin, DOMAIN.max[2] + margin],
        cell
      );
      const [nx, ny, nz] = grid.dims;

      const sampled = await sampleFieldAsync(world.field, grid, (f) => setProgress(0.04 + f * 0.52, "Sampling SDF field…"));
      setProgress(0.58, "Meshing surface nets…");
      await new Promise((r) => setTimeout(r, 10));
      const tMesh = performance.now();
      rockMeshData = meshSurfaceNets(sampled.data, grid);
      const meshMs = performance.now() - tMesh;

      setProgress(0.68, "Painting strata + baking AO…");
      await new Promise((r) => setTimeout(r, 10));
      colorize(rockMeshData, sampled.data, grid, world.paint);

      if (rockMesh) { scene.remove(rockMesh); rockMesh.geometry.dispose(); }
      rockMesh = new THREE.Mesh(toThreeGeometry(rockMeshData), rockMat);
      rockMesh.castShadow = rockMesh.receiveShadow = true;
      scene.add(rockMesh);

      // ice as its own field/mesh/material
      if (iceMesh) { scene.remove(iceMesh); iceMesh.geometry.dispose(); iceMesh = null; iceMeshData = null; }
      if (world.meta.hasIce) {
        setProgress(0.8, "Growing icicles & frozen falls…");
        await new Promise((r) => setTimeout(r, 10));
        // ice is thin (icicles) — bake it on a finer grid cropped to the ice bounds
        const ib = world.meta.iceBox;
        const iceGrid = ib
          ? makeGrid([ib.min[0] - 1, ib.min[1] - 1, ib.min[2] - 1], [ib.max[0] + 1, ib.max[1] + 1, ib.max[2] + 1], Math.max(0.45, cell * 0.55))
          : grid;
        const iceSampled = await sampleFieldAsync(world.iceField, iceGrid, (f) => setProgress(0.8 + f * 0.08, "Sampling ice field…"));
        iceMeshData = meshSurfaceNets(iceSampled.data, iceGrid);
        if (iceMeshData.vertexCount > 0) {
          colorize(iceMeshData, iceSampled.data, iceGrid, (x, y, z, nx2, ny2, nz2, ao, out) => {
            const t = clamp((y + 4) / 30, 0, 1);
            out[0] = lerp(0.45, 0.85, t); out[1] = lerp(0.68, 0.94, t); out[2] = lerp(0.85, 1.0, t);
          });
          iceMesh = new THREE.Mesh(toThreeGeometry(iceMeshData), iceMat);
          iceMesh.castShadow = iceMesh.receiveShadow = true;
          scene.add(iceMesh);
        } else iceMeshData = null;
      }

      if (riverMesh) { scene.remove(riverMesh); riverMesh.geometry.dispose(); }
      if (world.meta.river && world.meta.river.length > 1) {
        riverMesh = makeRiver(world.meta.river, world.opts.climate);
        riverMesh.visible = $("riverCheck").checked;
        scene.add(riverMesh);
      }

      if (dust) { scene.remove(dust); dust.geometry.dispose(); dust = null; }
      if (world.meta.river && world.meta.river.length > 1) {
        dust = makeDust(world.meta.river);
        dust.visible = $("dustCheck").checked;
        scene.add(dust);
      }

      if (world.opts.cave && world.meta.chamberA) {
        caveLampA.position.set(...world.meta.chamberA);
        caveLampB.position.set(...world.meta.chamberB);
        caveLampA.intensity = 34; caveLampB.intensity = 52;
      } else { caveLampA.intensity = 0; caveLampB.intensity = 0; }

      makeBackdrop(world.opts.climate);
      buildLabels();

      const totalMs = Math.round(performance.now() - t0);
      $("stats").innerHTML =
        `<b>${SYSTEM.label}</b><br>` +
        `Field grid ${nx}×${ny}×${nz} (${(nx * ny * nz / 1e6).toFixed(2)}M samples, ${Math.round(sampled.ms)} ms)<br>` +
        `Rock mesh ${rockMeshData.triangleCount.toLocaleString()} tris · ` +
        `${iceMesh ? iceMeshData.triangleCount.toLocaleString() + " ice tris" : "no ice"} · meshed ${Math.round(meshMs)} ms<br>` +
        `Arrays merged: ${world.stats.ellipsoids} rocks/slabs, ${world.stats.speleothemCount ?? world.stats.speleo} speleothems` +
        `${world.meta.hasIce ? `, ${world.stats.iceItems} ice pieces` : ""}<br>Total build ${totalMs} ms`;
      $("exportIceBtn").disabled = !iceMeshData;

      flyToView(SYSTEM.defaultView || "hero", true);
    } catch (err) {
      console.error(err);
      progressText.textContent = "Build failed: " + err.message;
      setProgress(1);
      await new Promise((r) => setTimeout(r, 2500));
    } finally {
      building = false;
      $("rebuildBtn").disabled = false;
      progressEl.style.display = "none";
    }
  }

  // ---------------------------------------------------------------- labels
  const labelsEl = $("labels");
  let labelItems = [];
  function buildLabels() {
    labelsEl.innerHTML = "";
    labelItems = [];
    if (!world) return;
    for (const lm of Object.values(world.landmarks)) {
      if (!lm.p || lm.p.some((v) => !isFinite(v))) continue;
      const div = document.createElement("div");
      div.className = "lbl";
      div.textContent = lm.label;
      labelsEl.appendChild(div);
      labelItems.push({ div, p: new THREE.Vector3(...lm.p) });
    }
  }
  const projV = new THREE.Vector3(), camFwd = new THREE.Vector3(), toPt = new THREE.Vector3();
  function updateLabels() {
    const show = $("labelsCheck").checked;
    if (!show) { labelsEl.style.display = "none"; return; }
    labelsEl.style.display = "";
    camera.getWorldDirection(camFwd);
    for (const it of labelItems) {
      toPt.copy(it.p).sub(camera.position);
      const facing = toPt.dot(camFwd) > 0;
      const dist = toPt.length();
      projV.copy(it.p).project(camera);
      if (!facing || projV.z > 1 || dist > 320) { it.div.style.display = "none"; continue; }
      it.div.style.display = "";
      it.div.style.left = `${(projV.x * 0.5 + 0.5) * innerWidth}px`;
      it.div.style.top = `${(-projV.y * 0.5 + 0.5) * innerHeight}px`;
      it.div.style.opacity = dist > 200 ? "0.35" : "1";
    }
  }

  // ---------------------------------------------------------------- camera tours
  let flyAnim = null;
  function flyTo(pos, tgt, dur = 1700) {
    flyAnim = {
      t0: performance.now(), dur,
      p0: camera.position.clone(), p1: new THREE.Vector3(...pos),
      t0v: controls.target.clone(), t1v: new THREE.Vector3(...tgt),
    };
  }
  controls.addEventListener("start", () => { flyAnim = null; });

  function viewPoints(name) {
    const v = SYSTEM.views.find((x) => x.id === name) || SYSTEM.views[0];
    return v.point(world);
  }
  function flyToView(name, instant = false) {
    if (!world) return;
    if (fly.mode === "fly") setCamMode("orbit"); // camera tours are orbit moves
    const v = viewPoints(name);
    document.querySelectorAll("#tours button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
    if (instant) {
      camera.position.set(...v.pos);
      controls.target.set(...v.tgt);
      flyAnim = null;
    } else flyTo(v.pos, v.tgt);
  }
  document.querySelectorAll("#tours button").forEach((b) =>
    b.addEventListener("click", () => flyToView(b.dataset.view)));

  // ---------------------------------------------------------------- UI wiring

  function syncOutputs() {
    $("seedOut").textContent = $("seedInput").value;
    $("erosionOut").textContent = (+$("erosionRange").value).toFixed(2);
    $("strataOut").textContent = (+$("strataRange").value).toFixed(2) + "×";
    $("widthOut").textContent = (+$("widthRange").value).toFixed(2) + "×";
    $("caveOut").textContent = (+$("caveRange").value).toFixed(2) + "×";
    $("snowOut").textContent = $("snowRange").value + " m";
    updateSun();
    const on = $("sliceCheck").checked;
    $("sliceOut").textContent = on ? `${(+$("sliceRange").value).toFixed(1)} m` : "off";
  }
  for (const id of ["erosionRange", "strataRange", "widthRange", "caveRange", "snowRange", "seedInput"])
    $(id).addEventListener("input", syncOutputs);
  $("sunAzRange").addEventListener("input", updateSun);
  $("sunElRange").addEventListener("input", updateSun);

  function applySlice() {
    const on = $("sliceCheck").checked;
    slicePlane.constant = on ? +$("sliceRange").value : 999;
    $("sliceOut").textContent = on ? `${(+$("sliceRange").value).toFixed(1)} m` : "off";
  }
  $("sliceRange").addEventListener("input", applySlice);
  $("sliceCheck").addEventListener("change", applySlice);

  $("riverCheck").addEventListener("change", () => { if (riverMesh) riverMesh.visible = $("riverCheck").checked; });
  $("dustCheck").addEventListener("change", () => { if (dust) dust.visible = $("dustCheck").checked; });
  $("orbitCheck").addEventListener("change", () => { controls.autoRotate = $("orbitCheck").checked; });
  $("wireCheck").addEventListener("change", () => { rockMat.wireframe = $("wireCheck").checked; });
  $("rebuildBtn").addEventListener("click", build);

  function download(filename, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  $("exportBtn").addEventListener("click", () => {
    if (rockMeshData) download(`sdf-rock-${SYSTEM.id}-seed${$("seedInput").value}.obj`, meshToOBJ(rockMeshData, "sdf_rock"));
  });
  $("exportIceBtn").addEventListener("click", () => {
    if (iceMeshData) download(`sdf-ice-${SYSTEM.id}-seed${$("seedInput").value}.obj`, meshToOBJ(iceMeshData, "sdf_ice"));
  });

  // ---------------------------------------------------------------- loop
  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    if (fly.mode === "fly") {
      updateFly(dt);
    } else {
      if (flyAnim) {
        const k = clamp((performance.now() - flyAnim.t0) / flyAnim.dur, 0, 1);
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        camera.position.lerpVectors(flyAnim.p0, flyAnim.p1, e);
        controls.target.lerpVectors(flyAnim.t0v, flyAnim.t1v, e);
        if (k >= 1) flyAnim = null;
      }
      controls.update();
    }

    // scroll river flow (frozen in the ice preset)
    if (world && world.opts.climate !== "ice") flowTex.offset.y -= dt * 0.32;

    if (dust && dust.visible) {
      const attr = dust.geometry.attributes.position;
      const base = dust.userData.base;
      for (let i = 0; i < base.length; i++) {
        const b = base[i];
        attr.setXYZ(i,
          b[0] + Math.sin(t * 0.22 + b[3]) * 1.3,
          b[1] + Math.sin(t * 0.4 + b[3] * 2.1) * 0.8,
          b[2] + Math.cos(t * 0.18 + b[3]) * 1.3);
      }
      attr.needsUpdate = true;
    }

    updateLabels();
    renderer.render(scene, camera);
  }

  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  syncOutputs();
  applySlice();
  build();
  animate();
}
