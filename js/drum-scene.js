/* Drawing the game. Everything here needs a GPU; nothing here decides
 * anything. The rules are in drum-game.js, which stays importable by a test.
 *
 * Three is imported by path rather than through an import map. An import map
 * needs Safari 16.4, and a phone one release older does not fail loudly: it
 * ignores the map, cannot resolve the bare specifier 'three', and refuses to
 * run the module at all. Nothing throws, nothing logs, the page simply sits
 * on "Loading the song list" for ever. A path resolves in every browser that
 * has modules at all, and costs nothing.
 */
import * as THREE from '/vendor/three/three.module.js';
import { LANES, LOOKAHEAD, SPEED, HIT_Z } from '/js/drum-game.js';

// The camera has to keep all three lanes on screen. On a laptop that is free;
// in portrait on a phone the viewport is taller than it is wide, and a fixed
// vertical field of view shows a slice narrow enough to slice the outer lanes
// off the edges. These are what resize() works back from.
const PAD_CENTRE = new THREE.Vector3(0, 0.06, 0);
const HALF_WIDTH = 3.7;   // world units either side of centre that must be visible
const BASE_FOV = 58;
const MAX_FOV = 74;

// Two framings, blended by how wide the window is. The low one is the good
// view on a laptop. It is the wrong view on a phone held upright: the
// vanishing point lands a third of the way up and the two thirds above it are
// empty sky, so the runway gets a strip of a screen the player is holding all
// of. Tilting down as the window narrows spends the whole screen on the game.
const WIDE_POS  = new THREE.Vector3(0, 3.4, 7.2);
const WIDE_LOOK = new THREE.Vector3(0, -0.75, -4);
const TALL_POS  = new THREE.Vector3(0, 5.8, 6.2);
const TALL_LOOK = new THREE.Vector3(0, -0.2, -6.5);
const pos = new THREE.Vector3(), look = new THREE.Vector3(), back = new THREE.Vector3();

// How far back the world is drawn. The runway ends where the fog does; the
// background carries on past it so there is somewhere for the song to happen.
const FOG_NEAR = 14, FOG_FAR = 44;
const GRID_STEP = 3.0;        // metres between floor lines
const GRID_BACK = 60;         // how far the floor grid reaches

/* The vertical stack at the hit line. Nothing here may overlap anything else,
 * which is not a style preference -- two solid cylinders sharing a range of y
 * interpenetrate, and what that looks like is one disc emerging from inside
 * another with a seam across it.
 *
 *   runway  -0.02        rails  -0.015
 *   pad      0.00 .. 0.06
 *   ring     0.07
 *   notes    0.10 .. 0.24   (NOTE_Y +/- NOTE_H/2)
 *
 * The judgement line sits at NOTE_Y exactly, and draws with depth testing
 * off. Both of those matter. At the note's own height there is no parallax:
 * the camera looks down at about 25 degrees, so a line even 0.1 below the
 * notes would make them appear to cross it 0.2 units early -- 23 ms at this
 * speed, half a Perfect window, for a player reading the screen. And with
 * depth testing off it is drawn over the notes rather than through them, so
 * being level with them costs nothing. */
export const NOTE_Y = 0.17;

// How long a struck pad takes to go dark, and a missed one to stop glowing
// red. Seconds.
const FLASH_FADE = 0.16;
const MISS_FADE = 0.28;
const NOTE_H = 0.14;

/* A vertical gradient for the sky, drawn once into a 2-pixel-wide canvas.
 * Cheaper than a shader, cheaper than an image, and it is the difference
 * between a game in a room and a game in a void. */
function makeSky() {
  const c = document.createElement('canvas');
  c.width = 2; c.height = 256;
  const g = c.getContext('2d').createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.00, '#05060a');
  g.addColorStop(0.55, '#0d0f15');
  g.addColorStop(0.82, '#12131a');
  g.addColorStop(1.00, '#0a0b0f');
  const ctx = c.getContext('2d');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 2, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* A texture drawn in code: nothing to download, and sharp at the one size it
 * is ever seen at. */
function drawn(w, h, fn) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  fn(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const disc = (g, r, fill) => { g.beginPath(); g.arc(128, 128, r, 0, 7); g.fillStyle = fill; g.fill(); };
const hoop = (g, r, w, col) => { g.beginPath(); g.arc(128, 128, r, 0, 7); g.lineWidth = w; g.strokeStyle = col; g.stroke(); };

/* What you are hitting, seen from the stool: a cymbal with its grooves and
 * bell, a snare head in a chrome hoop with its lugs, a kick head. */
const HEADS = {
  hat: () => drawn(256, 256, (g) => {
    const m = g.createRadialGradient(100, 90, 10, 128, 128, 126);
    m.addColorStop(0, '#fff3c4'); m.addColorStop(.45, '#c9a24a'); m.addColorStop(1, '#7a5a1e');
    disc(g, 126, m);
    for (let r = 44; r < 124; r += 5) hoop(g, r, 1, 'rgba(60,40,8,.45)');
    disc(g, 34, '#e9c977'); hoop(g, 34, 3, 'rgba(70,45,8,.7)'); disc(g, 7, '#3a2a0c');
  }),
  snare: () => drawn(256, 256, (g) => {
    disc(g, 126, '#c9ced6'); hoop(g, 120, 3, '#7a828c');
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2; g.fillStyle = '#4c535c';
      g.fillRect(128 + Math.cos(a) * 118 - 6, 128 + Math.sin(a) * 118 - 6, 12, 12);
    }
    disc(g, 106, '#f4f2ea'); hoop(g, 106, 3, '#8d929a'); disc(g, 40, 'rgba(120,110,90,.18)');
  }),
  kick: () => drawn(256, 256, (g) => {
    disc(g, 126, '#c05a26'); hoop(g, 118, 5, '#5e2508'); disc(g, 106, '#1a1b1f'); hoop(g, 106, 4, '#cfd3d9');
    g.fillStyle = '#f2ede4'; g.font = '900 62px "Arial Black",Arial,sans-serif'; g.textAlign = 'center';
    g.textBaseline = 'middle'; g.fillText('MIKI', 128, 132);
  })
};
/* The notes, in grey so the lane colour tints them. Each drum gets its own
 * shape on top, so colour is not the only thing telling them apart. */
const FACES = {
  hat: () => drawn(256, 256, (g) => { disc(g, 128, '#8b8b8b'); hoop(g, 119, 16, '#fff'); for (const r of [46, 66, 86]) hoop(g, r, 5, '#c9c9c9'); disc(g, 24, '#fff'); }),
  snare: () => drawn(256, 256, (g) => { disc(g, 128, '#a2a2a2'); hoop(g, 119, 16, '#fff'); g.fillStyle = '#fff'; g.fillRect(56, 114, 144, 28); }),
  kick: () => drawn(256, 256, (g) => { disc(g, 128, '#8f8f8f'); hoop(g, 119, 16, '#fff'); disc(g, 58, '#fff'); disc(g, 38, '#8f8f8f'); })
};
const soft = () => drawn(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, '#fff'); r.addColorStop(.35, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
});
const beamTex = () => drawn(64, 256, (g, w, h) => {
  const d = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = y / h, half = .06 + t * .44, k = Math.max(0, 1 - Math.abs(x / w - .5) / half);
    const i = (y * w + x) * 4; d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
    d.data[i + 3] = 255 * k * k * (1 - t) * (1 - t);
  }
  g.putImageData(d, 0, 0);
});
/* One person in the crowd: two sheets, arms down and arms up. */
const person = (up) => drawn(128, 192, (g) => {
  g.fillStyle = g.strokeStyle = '#fff'; g.lineCap = 'round';
  g.beginPath(); g.arc(64, 74, 19, 0, 7); g.fill();
  g.beginPath(); g.moveTo(26, 192); g.quadraticCurveTo(24, 104, 64, 100); g.quadraticCurveTo(104, 104, 102, 192); g.fill();
  g.lineWidth = 13;
  if (up) {
    g.beginPath(); g.moveTo(34, 122); g.lineTo(20, 74); g.lineTo(30, 24); g.stroke();
    g.beginPath(); g.moveTo(94, 122); g.lineTo(110, 78); g.lineTo(98, 20); g.stroke();
  }
});

export function buildScene(canvas) {
  // Antialiasing costs a phone GPU more than it gives it, and a small screen
  // hides the jaggies anyway.
  const small = Math.min(innerWidth, innerHeight) < 700;
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: !small, alpha: false, powerPreference: 'high-performance'
  });

  const scene = new THREE.Scene();
  scene.background = makeSky();
  scene.fog = new THREE.Fog(0x0b0c0e, FOG_NEAR, FOG_FAR);

  const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.1, 100);
  camera.position.copy(WIDE_POS);
  camera.lookAt(WIDE_LOOK);

  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 0.9);
  key.position.set(3, 8, 6);
  scene.add(key);

  // The runway. One plane per lane, dark, with the lane colour bled in at the
  // near end so you can tell which is which without reading the labels.
  // The runway runs all the way back to where the fog swallows it. It used to
  // stop at the lookahead distance, which was fine when the fog closed in at
  // 26 and the end was never visible -- once the background opened the view
  // up, the lanes ended in a hard horizontal seam across the middle of the
  // screen with the floor grid showing through beyond it.
  const RUN = GRID_BACK;
  const laneGlow = drawn(4, 128, (g) => {
    const l = g.createLinearGradient(0, 0, 0, 128);
    l.addColorStop(0, 'rgba(255,255,255,0)'); l.addColorStop(1, '#fff');
    g.fillStyle = l; g.fillRect(0, 0, 4, 128);
  });
  const lanes = LANES.map((lane) => {
    const g = new THREE.PlaneGeometry(1.9, RUN);
    const m = new THREE.MeshBasicMaterial({ color: 0x14161a, fog: true });
    const mesh = new THREE.Mesh(g, m);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(lane.x, -0.02, HIT_Z - RUN / 2 + 3);
    scene.add(mesh);

    // A lit edge down each side, in the lane's colour, so which lane is which
    // reads from the far end of the runway instead of only at the pads.
    const rail = new THREE.Mesh(
      new THREE.PlaneGeometry(0.06, RUN),
      new THREE.MeshBasicMaterial({ color: lane.colour, transparent: true,
                                    opacity: 0.30, fog: true })
    );
    rail.rotation.x = -Math.PI / 2;
    rail.position.set(lane.x - 0.97, -0.015, mesh.position.z);
    scene.add(rail);
    const rail2 = rail.clone();
    rail2.position.x = lane.x + 0.97;
    scene.add(rail2);

    // The pad: a low disc set into the runway, lit from inside when struck.
    //
    // It used to be a squat cylinder 0.22 tall centred at y=0.06, so it
    // occupied y from -0.05 to +0.17 while the notes occupied 0.06 to 0.22 --
    // the two solids INTERPENETRATED by 0.11 for the whole 1.48 units either
    // side of the line, which at this speed is 164 ms before and after. What
    // you saw was a smaller disc emerging from inside a larger one with a hard
    // intersection seam across it. Everything at the hit line now stacks
    // without touching: pad 0.00-0.06, ring 0.07, notes 0.10-0.24.
    // Dark at rest, lane-coloured only when struck. A pad painted the same
    // bright colour as the notes means the moment a note arrives you have two
    // same-coloured discs stacked on each other and no way to tell the thing
    // that moves from the thing that does not.
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.78, 0.82, 0.06, 40),
      new THREE.MeshStandardMaterial({
        color: 0x191c20, emissive: lane.colour,
        emissiveIntensity: 0.22, roughness: 0.6, metalness: 0.1
      })
    );
    pad.position.set(lane.x, 0.03, HIT_Z);
    scene.add(pad);

    // The drum itself, on top of the pad. Dim until it is struck, for the
    // same reason the pad is: the bright thing has to be the note.
    const head = new THREE.Mesh(
      new THREE.CircleGeometry(0.8, 40),
      new THREE.MeshBasicMaterial({ map: HEADS[lane.id](), transparent: true })
    );
    head.rotation.x = -Math.PI / 2;
    head.position.set(lane.x, 0.064, HIT_Z);
    scene.add(head);

    // A strip of light that runs up the lane when you hit it.
    const beam = new THREE.Mesh(
      new THREE.PlaneGeometry(1.86, 15),
      new THREE.MeshBasicMaterial({ color: lane.colour, map: laneGlow, transparent: true, opacity: 0,
                                    blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(lane.x, -0.01, HIT_Z - 7.5);
    beam.visible = false;
    scene.add(beam);

    // A ring that flares on a hit, so the feedback reads even when the pad is
    // covered by the note that just landed on it.
    //
    // (The moment itself is marked by the judgement line below, which runs
    // across all three lanes. Without it there is nothing on screen that says
    // "now" -- the pads are round, the notes land on top of them and cover
    // them, and the eye has no edge to line anything up against. A rhythm
    // game that does not draw its own hit line is asking the player to
    // estimate where it is.)
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1.15, 48),
      new THREE.MeshBasicMaterial({ color: lane.colour, transparent: true, opacity: 0 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(lane.x, 0.07, HIT_Z);
    scene.add(ring);

    return { ...lane, mesh, pad, head, beam, ring, rails: [rail, rail2], flash: 0, miss: 0 };
  });

  /* ---- the world the runway sits in --------------------------------- */
  /* All of this is three draw calls and no per-frame allocation, because it
   * has to survive a five-year-old phone that is already doing the actual
   * game. Everything moves toward the camera at the same rate the notes do,
   * which is what sells the runway as motion rather than as a dark rectangle
   * with dots sliding down it. */

  // A floor grid, receding into the fog. Lines along the run and across it.
  const gridPts = [];
  for (let x = -30; x <= 30; x += GRID_STEP) {
    gridPts.push(x, -1.2, 6, x, -1.2, -GRID_BACK);
  }
  for (let z = 6; z >= -GRID_BACK; z -= GRID_STEP) {
    gridPts.push(-30, -1.2, z, 30, -1.2, z);
  }
  const grid = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute(
      'position', new THREE.Float32BufferAttribute(gridPts, 3)),
    new THREE.LineBasicMaterial({ color: 0x2a3138, transparent: true, opacity: 0.55, fog: true })
  );
  scene.add(grid);

  // Sparks drifting up out of the floor. One Points object, one draw call.
  const STARS = small ? 240 : 650;
  const sp = new Float32Array(STARS * 3);
  const drift = new Float32Array(STARS);
  for (let i = 0; i < STARS; i++) {
    sp[i * 3]     = (Math.random() - 0.5) * 56;
    sp[i * 3 + 1] = Math.random() * 16 - 1;
    sp[i * 3 + 2] = 6 - Math.random() * GRID_BACK;
    drift[i] = 0.25 + Math.random() * 0.9;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xe8672a, size: small ? 0.13 : 0.1, transparent: true,
    opacity: 0.5, sizeAttenuation: true, fog: true, depthWrite: false
  }));
  scene.add(stars);

  // THE JUDGEMENT LINE. Where "now" is. Bright, hard-edged and across all
  // three lanes, so a note arriving is a note crossing something rather than
  // a note being vaguely near a circle.
  const hitLine = new THREE.Mesh(
    new THREE.PlaneGeometry(7.4, 0.11),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85,
                                  fog: false, depthWrite: false, depthTest: false })
  );
  hitLine.rotation.x = -Math.PI / 2;
  hitLine.position.set(0, NOTE_Y, HIT_Z);
  hitLine.renderOrder = 10;
  scene.add(hitLine);

  // A soft glow under it, so it reads on a bright phone screen outdoors. This
  // one keeps its depth test -- it belongs to the floor, and notes passing
  // over it should be in front of it.
  const hitGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(7.4, 1.5),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true,
                                  opacity: 0.07, fog: false, depthWrite: false })
  );
  hitGlow.rotation.x = -Math.PI / 2;
  hitGlow.position.set(0, 0.008, HIT_Z);
  scene.add(hitGlow);

  // A bar across the far end that flares on every beat of the song. The
  // charts carry the beats the tracker found, so this is in time with the
  // record rather than with a guess at its tempo.
  // Narrow, and it takes the fog like everything else. At full width with
  // fog switched off it was not a glow at the far end of the runway, it was a
  // solid orange wall hanging across the sky with the floor grid visible
  // through it -- which is what a 64-unit plane at constant brightness sitting
  // in front of a fog layer actually is.
  const horizon = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 0.7),
    new THREE.MeshBasicMaterial({ color: 0xe8672a, transparent: true, opacity: 0.12,
                                  fog: true, depthWrite: false })
  );
  horizon.position.set(0, 0.5, -GRID_BACK * 0.42);
  scene.add(horizon);

  // The song itself, across the far end.
  //
  // The horizon bar above only knew where the beats were, so the back of the
  // room did the same thing on every beat of every song. These bars are fed
  // from an analyser on the audio element, so what is back there is the
  // record: the kick moves the left end, cymbals move the right, and a
  // breakdown empties it. Instanced, because 56 separate meshes across the
  // sky is 56 draw calls for decoration.
  const SPEC_BARS = small ? 40 : 56;
  const SPEC_W = 26;
  const specGeo = new THREE.PlaneGeometry(SPEC_W / SPEC_BARS * 0.62, 1);
  specGeo.translate(0, 0.5, 0);                 // grow upward, not from the middle
  const spectrum = new THREE.InstancedMesh(
    specGeo,
    new THREE.MeshBasicMaterial({ color: 0xe8672a, transparent: true, opacity: 0.5,
                                  fog: true, depthWrite: false }),
    SPEC_BARS
  );
  spectrum.frustumCulled = false;
  spectrum.position.set(0, 0.16, -GRID_BACK * 0.43);
  scene.add(spectrum);

  const specM = new THREE.Object3D();
  const specH = new Float32Array(SPEC_BARS);    // smoothed, so it does not strobe
  for (let i = 0; i < SPEC_BARS; i++) {
    specM.position.set((i / (SPEC_BARS - 1) - 0.5) * SPEC_W, 0, 0);
    specM.scale.set(1, 0.01, 1);
    specM.updateMatrix();
    spectrum.setMatrixAt(i, specM.matrix);
  }
  spectrum.instanceMatrix.needsUpdate = true;

  /* ---- the show ----------------------------------------------------------
   * You are on the drum stool, so what is in front of you is the crowd. They
   * barely move when you are losing them and go off when you are on it, which
   * makes them the biggest piece of feedback on the screen. Everything here
   * is instanced or a single plane: about a dozen draw calls in all. */
  let lowRes = false;
  const calm = !!(window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches);
  const theme = new THREE.Color(0xe8672a), white = new THREE.Color(0xffffff), tint = new THREE.Color();
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false };

  const glowTex = soft();
  const backGlow = new THREE.Mesh(new THREE.PlaneGeometry(70, 26),
    new THREE.MeshBasicMaterial({ ...add, map: glowTex, opacity: 0.3 }));
  backGlow.position.set(0, 3, -GRID_BACK * 0.62);
  scene.add(backGlow);

  const lights = [], lightTex = beamTex();
  for (let i = 0; i < 6; i++) {
    const g = new THREE.PlaneGeometry(9, 24);
    g.translate(0, -12, 0);                    // swing from the lamp, not the middle
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ ...add, map: lightTex, opacity: 0.2, side: THREE.DoubleSide }));
    m.position.set((i - 2.5) * 6.4, 15, -23 - (i % 2) * 3);
    scene.add(m);
    lights.push(m);
  }

  const CROWD = small ? 90 : 170;
  const people = [false, true].map((up) => {
    const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.7, 2.55),
      new THREE.MeshBasicMaterial({ map: person(up), alphaTest: 0.5, fog: false }), CROWD);
    m.frustumCulled = false;
    scene.add(m);
    return m;
  });
  const fans = [];
  for (let i = 0; i < CROWD; i++) {
    const z = -3 - Math.pow(Math.random(), 0.7) * 21, side = i % 2 ? 1 : -1;
    fans.push({ x: side * (4.6 + Math.random() * (5 + -z * 0.5)), z, s: 0.85 + Math.random() * 0.35,
                late: Math.random() * 0.9, keen: Math.random(), shade: 0.55 + Math.random() * 0.45 });
  }
  fans.sort((a, b) => a.z - b.z);
  fans.forEach((f, i) => { const c = new THREE.Color().setScalar(f.shade); for (const m of people) m.setColorAt(i, c); });
  const who = new THREE.Object3D();
  let jump = 0, energy = 0.35;

  // Sparks off a hit: one Points object shared by every pad.
  const SPARKS = small ? 160 : 320;
  const kp = new Float32Array(SPARKS * 3).fill(-99), kc = new Float32Array(SPARKS * 3);
  const kv = new Float32Array(SPARKS * 3), kl = new Float32Array(SPARKS), kb = new Float32Array(SPARKS * 3);
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(kp, 3));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(kc, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
    ...add, map: glowTex, vertexColors: true, size: 0.34, sizeAttenuation: true }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  let spark = 0;
  const col = new THREE.Color();

  /* good is 0..1: how well it was played, which is how much flies off it. */
  function burst(id, good) {
    const lane = lanes.find((l) => l.id === id);
    if (!lane) return;
    lane.lit = 0.35 + good * 0.65;
    const n = Math.round((calm ? 4 : 8) + good * (calm ? 4 : 16));
    for (let i = 0; i < n; i++) {
      const k = spark; spark = (spark + 1) % SPARKS;
      const a = Math.random() * 6.283, v = 1.2 + Math.random() * 3.2;
      kp.set([lane.x + Math.cos(a) * 0.5, 0.25, HIT_Z + Math.sin(a) * 0.5], k * 3);
      kv.set([Math.cos(a) * v, 2.4 + Math.random() * 4.5 * (0.5 + good), Math.sin(a) * v * 0.6], k * 3);
      col.setHex(lane.colour).lerp(white, Math.random() * 0.6 * good);
      kb.set([col.r, col.g, col.b], k * 3);
      kl[k] = 1;
    }
  }
  function setTheme(hex) {
    theme.setHex(hex);
    for (const o of [horizon, spectrum, stars]) o.material.color.copy(theme);
  }

  /* A phone that cannot keep up loses decoration, never timing: first the
   * extra pixels, then the lights, then half the crowd. */
  let slow = 0, cut = 0;
  function keepUp(d) {
    slow += (d > 0.024 ? d : -d * 0.5);
    slow = Math.max(0, slow);
    if (slow < 2 || cut >= 3) return;
    slow = 0; cut++;
    if (cut === 1) { lowRes = true; resize(); }
    else if (cut === 2) lights.forEach((m, i) => { m.visible = i % 3 === 1; });
    else for (const m of people) m.count = CROWD >> 1;
  }

  function show(d, p, mood) {
    keepUp(d);
    energy += ((mood && mood.energy != null ? mood.energy : 0.35) - energy) * Math.min(1, d * 2.5);
    const hot = mood && mood.fever ? 1 : 0;
    jump += d;
    backGlow.material.color.copy(theme);
    backGlow.material.opacity = 0.16 + energy * 0.2 + p * 0.14 + hot * 0.12;
    lights.forEach((m, i) => {
      m.rotation.z = Math.sin(jump * (0.35 + energy * 0.5) * (calm ? 0.3 : 1) + i * 1.3) * (0.22 + energy * 0.25);
      m.material.color.copy(theme).lerp(white, i % 2 ? 0.55 : 0.1);
      m.material.opacity = 0.05 + energy * 0.2 + p * 0.1 + hot * 0.12;
    });
    // Each person lands a moment after the beat, by their own amount.
    tint.copy(theme).multiplyScalar(0.035 + energy * 0.06 + p * 0.07 + hot * 0.05);
    tint.r += 0.012; tint.g += 0.014; tint.b += 0.022;
    for (const m of people) m.material.color.copy(tint);
    const high = calm ? 0.12 : 0.15 + energy * 0.75 + hot * 0.35;
    for (let i = 0; i < CROWD; i++) {
      const f = fans[i];
      const y = high * (0.4 + f.keen * 0.6) * Math.max(0, p - f.late * 0.25);
      f.y = (f.y || 0) + (y - (f.y || 0)) * Math.min(1, d * 16);
      const up = f.keen < energy * 0.9 - 0.12 + hot * 0.3;
      for (let k = 0; k < 2; k++) {
        const on = (k === 1) === up;
        who.position.set(f.x, on ? 0.05 + f.y : -60, f.z);
        who.scale.setScalar(f.s);
        who.updateMatrix();
        people[k].setMatrixAt(i, who.matrix);
      }
    }
    for (const m of people) m.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < SPARKS; i++) {
      if (kl[i] <= 0) continue;
      kl[i] = Math.max(0, kl[i] - d * 2.1);
      kv[i * 3 + 1] -= 13 * d;
      for (let j = 0; j < 3; j++) {
        kp[i * 3 + j] += kv[i * 3 + j] * d;
        kc[i * 3 + j] = kb[i * 3 + j] * kl[i];
      }
      if (kl[i] === 0) kp[i * 3 + 1] = -99;
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
  }

  // Notes are pooled. A three minute song is a couple of thousand notes and
  // thirty of them are on screen; allocating a mesh per note would spend the
  // whole frame budget in the garbage collector.
  const pool = { hat: [], snare: [], kick: [] };
  const noteGeo = new THREE.CylinderGeometry(0.62, 0.66, NOTE_H, small ? 22 : 32);
  const faces = {};
  for (const l of LANES) faces[l.id] = FACES[l.id]();
  function takeNote(colour, id) {
    const n = pool[id].pop() || new THREE.Mesh(noteGeo, [
      new THREE.MeshBasicMaterial({ transparent: true }),
      new THREE.MeshBasicMaterial({ transparent: true, map: faces[id] }),
      new THREE.MeshBasicMaterial({ visible: false })
    ]);
    n.userData.lane = id;
    n.material[0].color.setHex(colour).multiplyScalar(0.5);
    n.material[1].color.setHex(colour);
    n.material[0].opacity = n.material[1].opacity = 1;
    n.scale.set(1, 1, 1);          // pooled: whatever the last note faded to
    n.visible = true;
    scene.add(n);
    return n;
  }
  const fade = (mesh, k) => { mesh.material[0].opacity = mesh.material[1].opacity = k; };

  /* How a note looks given how far it is from the line, in seconds.
   *
   * Past the line it shrinks away fast instead of sailing on toward the
   * camera. A note that carries on past the pads grows with perspective until
   * it is the biggest thing on screen and sitting directly in front of the
   * target you are trying to read -- so the moment you most need to see the
   * pad is the moment a missed note is covering it. */
  function styleNote(mesh, dt, v) {
    // How hard it was hit, from the chart. A backbeat and a ghost note used
    // to be the same object, so the chart read flat however dynamic the part
    // was. Scaled gently -- this is a reading aid, not a size puzzle.
    const vel = v == null ? 0.8 : v;
    const g = 0.78 + vel * 0.42;
    if (dt >= 0) {
      if (mesh.material[1].opacity !== 1) fade(mesh, 1);
      mesh.scale.set(g, 1, g);
      return;
    }
    const k = Math.max(0, 1 + dt / 0.16);      // 1 at the line, 0 just past it
    fade(mesh, k);
    const s = (0.45 + k * 0.55) * g;
    mesh.scale.set(s, 1, s);
  }
  function freeNote(mesh) {
    scene.remove(mesh);
    mesh.visible = false;
    pool[mesh.userData.lane].push(mesh);
  }

  /* Move the world. dt is seconds since the last frame, pulse is 0..1 and
   * decays from 1 on each beat of the song.
   *
   * Driven by real elapsed time rather than by frame count, so it runs at the
   * same speed on a 60 Hz phone and a 120 Hz one -- and, unlike the notes,
   * nothing here is judged, so the frame clock is the right clock for it. */
  const starPos = starGeo.attributes.position;
  function update(dt, pulse, spec, mood) {
    if (!(dt > 0)) return;
    const d = Math.min(dt, 0.1);            // a tab coming back from sleep

    grid.position.z = (grid.position.z + d * SPEED * 0.55) % GRID_STEP;

    const a = starPos.array;
    for (let i = 0; i < STARS; i++) {
      const k = i * 3;
      a[k + 2] += d * SPEED * drift[i];
      a[k + 1] += d * 0.35;
      if (a[k + 2] > 8) {                   // wrap round the back
        a[k + 2] -= GRID_BACK + 8;
        a[k + 1] = Math.random() * 6 - 1;
        a[k]     = (Math.random() - 0.5) * 56;
      }
      if (a[k + 1] > 15) a[k + 1] = -1;
    }
    starPos.needsUpdate = true;

    // What a hit looks like.
    //
    // The pad and the ring were both built to do this -- "lit from inside
    // when struck", "a ring that flares on a hit" -- and neither was ever
    // connected to anything. game.html has always set lane.flash = 1 on every
    // strike and nothing read it or brought it back down, so the pads sat at
    // their resting glow and the ring sat at opacity 0 for the whole song.
    // The only feedback a hit produced was a line of small text.
    //
    // The ring GROWS as it fades, which is what makes it read as something
    // leaving the pad rather than a light turning off. Decay is 160 ms:
    // shorter and it is gone before the eye finds it, longer and at eight
    // notes a second the three lanes never go dark.
    //
    // There is deliberately no screen shake. At these note densities a kick
    // on every hit is four or five jolts a second, which stops being impact
    // and becomes nausea -- and it would shake the runway the player is
    // trying to read the next bar off.
    for (const lane of lanes) {
      if (lane.flash > 0) lane.flash = Math.max(0, lane.flash - d / FLASH_FADE);
      if (lane.miss > 0) lane.miss = Math.max(0, lane.miss - d / MISS_FADE);
      const f = lane.flash, m = lane.miss;
      lane.pad.material.emissiveIntensity = 0.22 + f * 1.9;
      lane.head.material.color.setScalar(0.34 + f * 0.66);
      lane.head.position.y = 0.064 - f * 0.03;
      lane.lit = Math.max(0, (lane.lit || 0) - d * 4.5);
      lane.beam.visible = lane.lit > 0.01;
      lane.beam.material.opacity = lane.lit * 0.5;
      lane.ring.material.opacity = f * 0.9 + m * 0.5;
      lane.ring.scale.setScalar(1 + (1 - f) * 0.5 * (f > 0 ? 1 : 0) + m * 0.12);
      lane.ring.material.color.setHex(m > f ? 0xff4d4d : lane.colour);
      for (const r of lane.rails) r.material.opacity = 0.30 + f * 0.55;
    }

    const p = pulse || 0;
    show(d, p, mood);
    // The judgement line breathes on the beat too, so the moment the eye is
    // watching is the moment the music is marking.
    hitLine.material.opacity = 0.72 + p * 0.28;
    hitGlow.material.opacity = 0.06 + p * 0.14;
    horizon.material.opacity = 0.10 + p * 0.30;
    horizon.scale.y = 1 + p * 1.6;

    // Spectrum. Falls back to the beat pulse when there is no analyser --
    // Safari can refuse an AudioContext, and a dead flat line across the back
    // looks broken, whereas something moving on the beat looks intended.
    for (let i = 0; i < SPEC_BARS; i++) {
      let want;
      if (spec && spec.length) {
        // Low bins hold most of the energy in a mix, so walk the array with a
        // curve rather than linearly or the right-hand half never moves.
        const f = i / (SPEC_BARS - 1);
        const bin = Math.min(spec.length - 1, Math.floor(Math.pow(f, 1.7) * spec.length * 0.72));
        want = (spec[bin] / 255) * (0.55 + f * 0.9);
      } else {
        want = p * (0.35 + 0.5 * Math.abs(Math.sin(i * 0.7)));
      }
      // Fast up, slow down: a meter that decays slowly reads as level, one
      // that decays as fast as it rises reads as noise.
      specH[i] += (want - specH[i]) * (want > specH[i] ? 0.55 : 0.10);
      specM.position.set((i / (SPEC_BARS - 1) - 0.5) * SPEC_W, 0, 0);
      specM.scale.set(1, Math.max(0.01, specH[i] * 5.2), 1);
      specM.updateMatrix();
      spectrum.setMatrixAt(i, specM.matrix);
    }
    spectrum.instanceMatrix.needsUpdate = true;
    spectrum.material.opacity = 0.34 + p * 0.22;
    stars.material.opacity = 0.42 + p * 0.3;
    grid.material.opacity = 0.45 + p * 0.35;
  }

  function resize() {
    const w = canvas.clientWidth || 960;
    const h = canvas.clientHeight || 540;
    const aspect = w / h;

    // Retina on a phone means drawing four times the pixels for a frame the
    // player cannot see the difference in, and a frame rate they can.
    const cap = w < 700 ? 1.5 : 2;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, lowRes ? 1 : cap));
    renderer.setSize(w, h, false);

    // 0 on a laptop, 1 on a phone held upright.
    const tall = Math.min(1, Math.max(0, (1.35 - aspect) / 0.6));
    pos.copy(WIDE_POS).lerp(TALL_POS, tall);
    look.copy(WIDE_LOOK).lerp(TALL_LOOK, tall);

    // Widen the lens until the outer lanes fit, and if the lens runs out of
    // room -- a very tall, very narrow window -- step the camera back instead.
    const fov = aspect < 1.35 ? Math.min(MAX_FOV, BASE_FOV * (1.35 / aspect)) : BASE_FOV;
    const reach = HALF_WIDTH / (Math.tan(fov * Math.PI / 360) * aspect);
    camera.fov = fov;
    camera.position.copy(pos);
    const have = pos.distanceTo(PAD_CENTRE);
    if (reach > have) {
      back.copy(pos).sub(look).normalize();
      camera.position.addScaledVector(back, reach - have);
    }
    camera.lookAt(look);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }

  // So a leak is measurable. Notes are pooled, so the scene's child count
  // must come back down when a song ends -- if it climbs every time you skip
  // to the next song, meshes are being dropped rather than returned, and the
  // previous song's notes are still sitting on the runway.
  window.__drumScene = () => ({ children: scene.children.length, pooled: pool.hat.length + pool.snare.length + pool.kick.length });

  return { renderer, scene, camera, lanes, burst, setTheme, takeNote, freeNote, styleNote, resize, update,
           SPEED, LOOKAHEAD, HIT_Z, NOTE_Y };
}
