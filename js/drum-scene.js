/* Drawing the game. Everything here needs a GPU; nothing here decides
 * anything. The rules are in drum-game.js, which stays importable by a test,
 * and the clock is in drum-audio.js.
 *
 * Two pictures, one over the other. Behind: the room, drawn flat to the
 * screen -- a real crowd under real lights (images/drum-game/crowd.jpg, CC0,
 * see images/crowd-credits.json) with rows of people in front of it who jump
 * to the song. In front: the runway in 3D, with the drums at the bottom of
 * the screen, where your thumbs are. The notes land on the thing you tap.
 *
 * Three is imported by path rather than through an import map. An import map
 * needs Safari 16.4, and a phone one release older does not fail loudly: it
 * ignores the map, cannot resolve 'three', and sits on "Loading" for ever. */
import * as THREE from '/vendor/three/three.module.js';
import { LANES, LOOKAHEAD, SPEED, HIT_Z } from '/js/drum-game.js?v=3';

const LANE_W = 2.3, HALF = LANE_W * 1.5;     // the runway: three lanes and no gaps
const FAR = LOOKAHEAD * SPEED;               // where notes appear
const HIT_Y = -0.6;                          // how far down the screen the drums sit, -1 is the bottom
const FAR_Y = 0.34;                          // and where the runway ends
export const NOTE_Y = 0.12;
const FLASH_FADE = 0.18, MISS_FADE = 0.3;

function drawn(w, h, fn, colour = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  fn(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const css = (n) => '#' + n.toString(16).padStart(6, '0');
const disc = (g, r, fill) => { g.beginPath(); g.arc(128, 128, r, 0, 7); g.fillStyle = fill; g.fill(); };
const hoop = (g, r, w, col) => { g.beginPath(); g.arc(128, 128, r, 0, 7); g.lineWidth = w; g.strokeStyle = col; g.stroke(); };
const shade = (n, k) => css(new THREE.Color(n).multiplyScalar(k).getHex());

/* The three drums, seen from the stool, dark until struck. */
const HEADS = {
  hat: (col) => (g) => {
    const m = g.createRadialGradient(96, 84, 8, 128, 128, 126);
    m.addColorStop(0, '#fff0bd'); m.addColorStop(.4, '#b98f3c'); m.addColorStop(1, '#5d4212');
    disc(g, 112, m);
    for (let r = 40; r < 110; r += 4) hoop(g, r, 1, 'rgba(50,32,6,.5)');
    disc(g, 30, '#d9b765'); hoop(g, 30, 3, 'rgba(60,38,6,.8)'); disc(g, 7, '#241906');
    hoop(g, 119, 9, css(col));
  },
  snare: (col) => (g) => {
    disc(g, 114, '#8c939c');
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2; g.fillStyle = '#23272c';
      g.fillRect(128 + Math.cos(a) * 107 - 5, 128 + Math.sin(a) * 107 - 5, 10, 10);
    }
    const m = g.createRadialGradient(110, 100, 10, 128, 128, 100);
    m.addColorStop(0, '#fffdf4'); m.addColorStop(1, '#c9c5b6');
    disc(g, 99, m); hoop(g, 99, 3, '#5a5f66'); disc(g, 34, 'rgba(90,82,62,.22)');
    hoop(g, 119, 9, css(col));
  },
  kick: (col) => (g) => {
    disc(g, 114, '#2a2c31'); hoop(g, 106, 10, '#0c0d0f');
    const m = g.createRadialGradient(108, 96, 10, 128, 128, 100);
    m.addColorStop(0, '#2d3036'); m.addColorStop(1, '#111215');
    disc(g, 99, m); hoop(g, 99, 3, '#b9bec6');
    g.fillStyle = '#f2ede4'; g.font = '56px "Kiln Sans","Arial Black",Impact,sans-serif'; g.textAlign = 'center';
    g.textBaseline = 'middle'; g.fillText('MIKI', 128, 131);
    hoop(g, 119, 9, css(col));
  }
};
/* The notes. A bright disc in the lane's colour with its own mark, the way
 * drum music is written: a cross for a cymbal, a solid head for a snare, a
 * ring for the kick. So colour is never the only thing telling them apart. */
const FACES = (lane) => (g) => {
  const c = lane.colour;
  disc(g, 127, '#0a0b0d');
  const m = g.createRadialGradient(104, 88, 12, 128, 128, 118);
  m.addColorStop(0, css(new THREE.Color(c).lerp(new THREE.Color(0xffffff), .45).getHex()));
  m.addColorStop(.55, css(c)); m.addColorStop(1, shade(c, .55));
  disc(g, 114, m); hoop(g, 114, 7, 'rgba(255,255,255,.95)');
  g.strokeStyle = g.fillStyle = '#fff'; g.lineCap = 'round';
  if (lane.id === 'hat') {
    g.lineWidth = 24; g.beginPath(); g.moveTo(90, 90); g.lineTo(166, 166); g.moveTo(166, 90); g.lineTo(90, 166); g.stroke();
  } else if (lane.id === 'snare') disc(g, 50, '#fff');
  else { hoop(g, 46, 24, '#fff'); }
};
const soft = () => drawn(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, '#fff'); r.addColorStop(.3, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
});

/* ---- the people ---------------------------------------------------------
 * Eight different people, each with their hands down and up, painted once
 * into a sheet. The red channel is the light catching their top edge, green
 * is a phone screen, and the shader colours both. */
const COLS = 8, CELL_W = 160, CELL_H = 256;
function peopleSheet() {
  const c = document.createElement('canvas');
  c.width = COLS * CELL_W; c.height = CELL_H * 2;
  const out = c.getContext('2d');
  for (let row = 0; row < 2; row++) for (let i = 0; i < COLS; i++) {
    const one = document.createElement('canvas'); one.width = CELL_W; one.height = CELL_H;
    const g = one.getContext('2d');
    g.fillStyle = g.strokeStyle = '#000'; g.lineCap = g.lineJoin = 'round';
    body(g, i, row === 1);
    // Light from the stage: the same shape in red, with itself slid down and
    // in on top, which leaves a thin bright edge along the head and arms.
    const lit = document.createElement('canvas'); lit.width = CELL_W; lit.height = CELL_H;
    const l = lit.getContext('2d');
    l.drawImage(one, 0, 0); l.globalCompositeOperation = 'source-in';
    const fall = l.createLinearGradient(0, 20, 0, 215);
    fall.addColorStop(0, '#f00'); fall.addColorStop(.55, '#900'); fall.addColorStop(1, '#000');
    l.fillStyle = fall; l.fillRect(0, 0, CELL_W, CELL_H);
    const inner = document.createElement('canvas'); inner.width = CELL_W; inner.height = CELL_H;
    const n = inner.getContext('2d');
    n.filter = 'blur(1.2px)'; n.drawImage(one, (i % 2 ? -1 : 1) * 2.2, 5);
    l.globalCompositeOperation = 'source-atop'; l.drawImage(inner, 0, 0);
    if (row === 1 && i === 3) { l.globalCompositeOperation = 'source-over'; l.fillStyle = '#0f0'; l.save(); l.translate(113, 27); l.rotate(.12); l.fillStyle = '#000'; l.fillRect(-13, -9, 26, 17); l.fillStyle = '#080'; l.fillRect(-11, -7, 22, 13); l.restore(); }
    out.drawImage(lit, i * CELL_W, row * CELL_H);
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 2;
  return t;
}
function body(g, i, up) {
  const x = 80, lean = [0, 5, -4, 2, -6, 4, 0, -3][i], hy = 92 + [0, 4, -4, 3, 0, 6, -2, 2][i], wide = [40, 44, 36, 42, 46, 38, 41, 37][i];
  const hx = x + lean;
  // shoulders and chest
  g.beginPath(); g.moveTo(x - wide - 4, 256);
  g.bezierCurveTo(x - wide - 5, 190, x - wide - 2, 150, x - 24, 137);
  g.quadraticCurveTo(x - 11, 133, hx - 10, 118); g.lineTo(hx + 10, 118);
  g.quadraticCurveTo(x + 11, 133, x + 24, 137);
  g.bezierCurveTo(x + wide + 2, 150, x + wide + 5, 190, x + wide + 4, 256); g.fill();
  // head, jaw, ears
  g.beginPath(); g.ellipse(hx, hy - 3, 18, 21, lean / 60, 0, 7); g.fill();
  g.beginPath(); g.ellipse(hx, hy + 8, 14, 16, lean / 60, 0, 7); g.fill();
  const dot = (a, b, r) => { g.beginPath(); g.arc(a, b, r, 0, 7); g.fill(); };
  dot(hx - 18, hy, 4.5); dot(hx + 18, hy, 4.5);
  // hair, hats
  if (i === 0) { g.beginPath(); g.ellipse(hx, hy - 9, 21, 19, 0, Math.PI, 0); g.fill(); }
  if (i === 1) { g.beginPath(); g.moveTo(hx - 21, hy - 8); g.quadraticCurveTo(hx, hy - 44, hx + 21, hy - 8); g.quadraticCurveTo(hx + 30, hy + 30, hx + 25, hy + 52); g.lineTo(hx - 25, hy + 52); g.quadraticCurveTo(hx - 30, hy + 30, hx - 21, hy - 8); g.fill(); }
  if (i === 2) for (let k = -3; k <= 3; k++) { g.beginPath(); g.moveTo(hx + k * 4 - 5, hy - 18); g.lineTo(hx + k * 7, hy - 47 + Math.abs(k) * 5); g.lineTo(hx + k * 4 + 5, hy - 18); g.fill(); }
  if (i === 3) { g.beginPath(); g.ellipse(hx, hy - 8, 20, 18, 0, Math.PI, 0); g.fill(); g.fillRect(hx - 2, hy - 13, 32, 6); }
  if (i === 4) { g.beginPath(); g.ellipse(hx, hy - 10, 21, 22, 0, Math.PI, 0); g.fill(); g.fillRect(hx - 21, hy - 13, 42, 8); dot(hx, hy - 33, 5); }
  if (i === 5) { g.beginPath(); g.ellipse(hx, hy - 6, 22, 22, 0, Math.PI, 0); g.fill(); g.lineWidth = 11; g.beginPath(); g.moveTo(hx + 14, hy - 20); g.quadraticCurveTo(hx + 36, hy - 14, hx + 30, hy + 20); g.stroke(); }
  if (i === 6) for (let k = 0; k < 11; k++) { const a = Math.PI + k / 10 * Math.PI; dot(hx + Math.cos(a) * 19, hy - 8 + Math.sin(a) * 18, 9); }
  if (i === 7) { g.beginPath(); g.moveTo(hx - 5, hy - 14); g.lineTo(hx - 8, hy - 42); g.lineTo(hx, hy - 34); g.lineTo(hx + 3, hy - 47); g.lineTo(hx + 8, hy - 34); g.lineTo(hx + 14, hy - 38); g.lineTo(hx + 10, hy - 14); g.fill(); }
  if (!up) return;
  const arm = (pts, w = 17) => { g.lineWidth = w; g.beginPath(); g.moveTo(pts[0], pts[1]); g.quadraticCurveTo(pts[2], pts[3], pts[4], pts[5]); g.stroke(); };
  const limb = (sx, ex, ey, px, py) => { arm([sx, 152, ex, ey + 14, ex, ey], 18); g.lineWidth = 13; g.beginPath(); g.moveTo(ex, ey); g.lineTo(px, py); g.stroke(); };
  const fist = (a, b) => { g.beginPath(); g.ellipse(a, b, 10, 11, 0, 0, 7); g.fill(); };
  const palm = (a, b, t) => { g.save(); g.translate(a, b); g.rotate(t); g.beginPath(); g.ellipse(0, 0, 8, 10, 0, 0, 7); g.fill(); g.lineWidth = 4.6; for (let k = -2; k <= 2; k++) { g.beginPath(); g.moveTo(k * 3, -4); g.lineTo(k * 5.5, -20 + Math.abs(k) * 3); g.stroke(); } g.restore(); };
  const horns = (a, b, t) => { g.save(); g.translate(a, b); g.rotate(t); fist(0, 0); g.lineWidth = 5; g.beginPath(); g.moveTo(-7, -4); g.lineTo(-9, -24); g.moveTo(7, -4); g.lineTo(9, -24); g.stroke(); g.restore(); };
  const L = x - wide + 4, R = x + wide - 4;
  if (i === 0) { limb(L, 24, 104, 30, 50); fist(31, 42); }
  if (i === 1) { limb(R, 136, 104, 126, 54); horns(125, 44, .1); }
  if (i === 2) { limb(L, 22, 108, 36, 56); palm(38, 44, .15); limb(R, 140, 108, 124, 54); palm(122, 42, -.15); }
  if (i === 3) { limb(R, 134, 100, 116, 48); fist(114, 40); }
  if (i === 4) { limb(L, 26, 100, 22, 44); horns(22, 34, -.12); limb(R, 134, 102, 140, 50); horns(140, 40, .12); }
  if (i === 5) { limb(L, 28, 104, 62, 52); limb(R, 136, 104, 78, 50); palm(70, 42, 0); }
  if (i === 6) { limb(R, 136, 98, 138, 42); fist(138, 33); }
  if (i === 7) { limb(L, 22, 104, 16, 52); palm(16, 40, -.2); }
}

export function buildScene(canvas) {
  const small = Math.min(innerWidth, innerHeight) < 700;
  const calm = !!(window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !small, alpha: false, powerPreference: 'high-performance' });
  renderer.autoClear = false;
  renderer.setClearColor(0x050507, 1);
  const theme = new THREE.Color(0xe8672a), white = new THREE.Color(0xffffff);
  const glowTex = soft();

  /* ==== the room ======================================================== */
  const room = new THREE.Scene();
  const roomCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  const U = { tint: { value: theme }, energy: { value: .35 }, pulse: { value: 0 }, hot: { value: 0 }, beat: { value: 0 },
              farY: { value: FAR_Y }, time: { value: 0 }, calm: { value: calm ? .25 : 1 } };

  const photo = new THREE.TextureLoader().load('/images/drum-game/crowd.jpg', () => { if (api.onpicture) api.onpicture(); });
  photo.wrapS = THREE.MirroredRepeatWrapping;      // a wide window sees more room than the photo has
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { map: { value: photo }, wide: { value: 1 }, ...U },
    vertexShader: 'varying vec2 v; varying float y; void main(){ v=uv; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.); y=p.y; gl_Position=p; }',
    fragmentShader: `uniform sampler2D map; uniform vec3 tint; uniform float energy,pulse,hot,wide; varying vec2 v; varying float y;
      void main(){ float l=texture2D(map,(v-.5)*vec2(wide,1.)*(1.-pulse*.012)+.5).r;
        vec3 deep=tint*.55+vec3(.02,.02,.05);
        vec3 c=mix(vec3(.012,.012,.02),deep,smoothstep(.02,.55,l)); c=mix(c,tint*1.1+.12,smoothstep(.45,.8,l)); c=mix(c,vec3(1.),smoothstep(.78,1.,l)*clamp(energy*1.3-.1+pulse*.3,0.,1.));
        c*=.42+energy*.5+pulse*(.16+hot*.25)+hot*.18;
        c*=smoothstep(.02,.34,y)*(1.-.35*smoothstep(.75,1.,y));
        float side=abs(v.x-.5)*2.; c*=1.-.6*smoothstep(1./wide,1.35/wide+.25,side)*step(1.05,wide);
        gl_FragColor=vec4(c,1.); }`
  }));
  room.add(backdrop);

  const beamTex = drawn(64, 256, (g, w, h) => {
    const d = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = y / h, half = .05 + t * .45, k = Math.max(0, 1 - Math.abs(x / w - .5) / half), i = (y * w + x) * 4;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; d.data[i + 3] = 255 * k * k * Math.pow(1 - t, 1.6);
    }
    g.putImageData(d, 0, 0);
  });
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false };
  const lights = [];
  for (let i = 0; i < 6; i++) {
    const geo = new THREE.PlaneGeometry(.75, 1.5); geo.translate(0, -.75, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ ...add, map: beamTex, opacity: .2 }));
    m.renderOrder = 1; room.add(m); lights.push(m);
  }
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ ...add, map: glowTex, opacity: .2 }));
  haze.renderOrder = 2; room.add(haze);

  // The front rows. One draw call; the shader does all the moving.
  const MAXP = 320;
  const pg = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1); quad.translate(0, .5, 0);
  pg.index = quad.index; pg.setAttribute('position', quad.attributes.position); pg.setAttribute('uv', quad.attributes.uv);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);     // x, y, height, depth 0 back .. 1 front
  const aWho = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);     // which person, how keen, how late, flipped
  pg.setAttribute('at', aPos); pg.setAttribute('who', aWho); pg.instanceCount = 0;
  const people = new THREE.Mesh(pg, new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { map: { value: peopleSheet() }, ...U },
    vertexShader: `attribute vec4 at,who; uniform float energy,beat,hot,time,calm; varying vec2 v; varying float d,h;
      void main(){ float up=step(who.y,.16+energy*.95+hot*.3);
        vec2 c=vec2(mix(uv.x,1.-uv.x,who.w),uv.y); v=vec2((who.x+c.x)/${COLS}.,(1.-up+c.y)*.5);
        float ph=fract(beat+1.-who.z*.16);                                   // lands on the beat, give or take a person
        float hop=sin(3.14159*ph)*(.02+energy*.11+hot*.07)*(.35+who.y*0.+(1.-who.y)*.9)*calm;
        float sway=sin(time*1.7+who.z*20.)*.02*calm;
        vec2 p=at.xy+vec2((position.x*${(CELL_W / CELL_H).toFixed(4)}+sway*position.y)*at.z,(position.y+hop)*at.z);
        d=at.w; h=uv.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,0.,1.); }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 tint; uniform float energy,pulse,hot; varying vec2 v; varying float d,h;
      void main(){ vec4 t=texture2D(map,v); if(t.a<.02) discard; t.rgb/=max(t.a,.001);
        vec3 c=mix(tint*.10+vec3(.008,.008,.018),vec3(.004,.004,.008),d);
        c+=(tint*.75+.25)*t.r*(.22+energy*.6+pulse*.5+hot*.3)*(1.-d*.72);
        c=mix(c,tint*.3+vec3(.62,.7,.8),t.g);
        gl_FragColor=vec4(c,t.a*smoothstep(0.,.12,h)); }`
  }));
  people.renderOrder = 3; people.frustumCulled = false; room.add(people);

  // A shade over the bottom so the floor either side of the runway stays quiet.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    transparent: true, depthTest: false, depthWrite: false, map: drawn(2, 128, (g) => {
      const l = g.createLinearGradient(0, 0, 0, 128);
      l.addColorStop(0, 'rgba(5,5,7,0)'); l.addColorStop(.6, 'rgba(5,5,7,.72)'); l.addColorStop(1, 'rgba(5,5,7,1)');
      g.fillStyle = l; g.fillRect(0, 0, 2, 128);
    }) }));
  floor.renderOrder = 4; room.add(floor);

  /* ==== the runway ====================================================== */
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, .1, 120);
  const RUN = FAR + 9;
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, RUN), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...U, c0: { value: new THREE.Color(LANES[0].colour) }, c1: { value: new THREE.Color(LANES[1].colour) },
                c2: { value: new THREE.Color(LANES[2].colour) }, lit: { value: new THREE.Vector3() }, bad: { value: new THREE.Vector3() } },
    vertexShader: 'varying vec2 v; varying float z; void main(){ v=uv; z=(modelMatrix*vec4(position,1.)).z; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform vec3 c0,c1,c2,lit,bad,tint; uniform float pulse,hot; varying vec2 v; varying float z;
      void main(){ float x=v.x*3.; float i=floor(x), f=fract(x);
        vec3 lane=i<.5?c0:(i<1.5?c1:c2); float L=i<.5?lit.x:(i<1.5?lit.y:lit.z), B=i<.5?bad.x:(i<1.5?bad.y:bad.z);
        float near=smoothstep(-11.,.5,z), edge=min(f,1.-f), fw=fwidth(x);
        vec3 c=vec3(.022,.023,.03)*(1.+.35*(1.-abs(f-.5)*2.));
        c+=lane*(.02+.085*near*near);
        c+=lane*L*(.14+.5*smoothstep(-15.,0.,z))*(1.-abs(f-.5)*1.1);
        c+=vec3(1.,.12,.1)*B*.3*smoothstep(-6.,0.,z);
        c+=vec3(.16)*(1.-smoothstep(fw*.6,fw*1.8,edge))*step(.02,v.x)*step(v.x,.98);
        float rim=1.-smoothstep(.0,.055,min(v.x,1.-v.x)*3.);
        c=mix(c,mix(tint,vec3(1.,.85,.5),hot*.5)*(1.1+pulse*.7+hot*.5),rim);
        float a=.95*smoothstep(${(-FAR - .5).toFixed(1)},${(-FAR + 5).toFixed(1)},z);
        gl_FragColor=vec4(c,a); }`,
    extensions: { derivatives: true }
  }));
  deck.rotation.x = -Math.PI / 2; deck.position.z = HIT_Z - RUN / 2 + 9; scene.add(deck);

  // A line for every beat, coming down with the notes. They arrive when the
  // song's beat does, so your eye has a pulse to hold on to between notes.
  const beatGeo = new THREE.PlaneGeometry(HALF * 2 - .1, 1);
  const beatPool = [];
  for (let i = 0; i < 20; i++) {
    const m = new THREE.Mesh(beatGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = .004; m.visible = false; m.renderOrder = 1; scene.add(m); beatPool.push(m);
  }
  function setBeats(list) {                     // [{ in: seconds until it lands, bar }]
    for (let i = 0; i < beatPool.length; i++) {
      const m = beatPool[i], b = list[i];
      m.visible = !!b;
      if (!b) continue;
      m.position.z = HIT_Z - b.in * SPEED;
      m.scale.y = b.bar ? .11 : .045;
      m.material.opacity = (b.bar ? .5 : .2) * Math.min(1, (FAR - b.in * SPEED) / 5) * (b.in < 0 ? Math.max(0, 1 + b.in * 6) : 1);
    }
  }

  const flat = (geo, mat, x, y, order) => {
    const m = new THREE.Mesh(geo, mat); m.rotation.x = -Math.PI / 2; m.position.set(x, y, HIT_Z); m.renderOrder = order; scene.add(m); return m;
  };
  const line = flat(new THREE.PlaneGeometry(HALF * 2, .13), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9, depthWrite: false, depthTest: false }), 0, .02, 2);
  const lineGlow = flat(new THREE.PlaneGeometry(HALF * 2, 1.7), new THREE.MeshBasicMaterial({ ...add, map: drawn(4, 64, (g) => {
    const l = g.createLinearGradient(0, 0, 0, 64); l.addColorStop(0, 'rgba(255,255,255,0)'); l.addColorStop(.5, '#fff'); l.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = l; g.fillRect(0, 0, 4, 64); }), opacity: .2 }), 0, .015, 2);
  const headGeo = new THREE.CircleGeometry(1.02, 48), ringGeo = new THREE.RingGeometry(.94, 1.08, 56), glowGeo = new THREE.PlaneGeometry(4.2, 4.2);
  const paintHeads = () => { for (const l of lanes) { const t = drawn(256, 256, HEADS[l.id](l.colour)); if (l.head.material.map) l.head.material.map.dispose(); l.head.material.map = t; l.head.material.needsUpdate = true; } };
  const lanes = LANES.map((lane, i) => ({
    ...lane, i, flash: 0, miss: 0, near: 0,
    glow: flat(glowGeo, new THREE.MeshBasicMaterial({ ...add, map: glowTex, color: lane.colour, opacity: 0 }), lane.x, .03, 3),
    head: flat(headGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false }), lane.x, .04, 4),
    ring: flat(ringGeo, new THREE.MeshBasicMaterial({ ...add, color: lane.colour, opacity: 0 }), lane.x, .05, 9),
    wave: flat(ringGeo, new THREE.MeshBasicMaterial({ ...add, color: 0xffffff, opacity: 0 }), lane.x, .06, 9)
  }));
  paintHeads();
  // The kick has the site's own lettering on it, which may arrive after we do.
  if (document.fonts && document.fonts.load) document.fonts.load('56px "Kiln Sans"').then(paintHeads, () => {});

  /* ---- sparks ---------------------------------------------------------- */
  const SPARKS = small ? 140 : 260;
  const kp = new Float32Array(SPARKS * 3).fill(-99), kc = new Float32Array(SPARKS * 3), kv = new Float32Array(SPARKS * 3),
        kl = new Float32Array(SPARKS), kb = new Float32Array(SPARKS * 3);
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(kp, 3)); sparkGeo.setAttribute('color', new THREE.BufferAttribute(kc, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ ...add, map: glowTex, vertexColors: true, size: .3, sizeAttenuation: true }));
  sparks.frustumCulled = false; sparks.renderOrder = 10; scene.add(sparks);
  let spark = 0;
  const col = new THREE.Color();
  /* good is 0..1: how well it was played, which is how much flies off it. */
  function burst(id, good) {
    const lane = lanes.find((l) => l.id === id);
    if (!lane) return;
    lane.flash = 1; lane.good = good; lane.miss = 0; lane.boom = 1;
    const n = Math.round((calm ? 3 : 5) + good * (calm ? 3 : 13));
    for (let i = 0; i < n; i++) {
      const k = spark; spark = (spark + 1) % SPARKS;
      const a = Math.random() * 6.283, v = 2.2 + Math.random() * 3.4;
      kp.set([lane.x + Math.cos(a) * .9, .2, HIT_Z + Math.sin(a) * .9], k * 3);
      kv.set([Math.cos(a) * v, 3 + Math.random() * 5 * (.4 + good), Math.sin(a) * v], k * 3);
      col.setHex(lane.colour).lerp(white, .25 + Math.random() * .6 * good);
      kb.set([col.r, col.g, col.b], k * 3); kl[k] = 1;
    }
  }
  function setTheme(hex) { theme.setHex(hex); }

  /* ---- notes ----------------------------------------------------------- */
  // Pooled: a song is a couple of thousand notes and thirty are on screen.
  const pool = { hat: [], snare: [], kick: [] }, faces = {};
  for (const l of LANES) faces[l.id] = drawn(256, 256, FACES(l));
  const noteGeo = new THREE.CircleGeometry(.96, small ? 32 : 48);
  const sideGeo = new THREE.CylinderGeometry(.96, 1, .26, small ? 24 : 36, 1, true);
  let out = 0;
  function takeNote(colour, id) {
    let n = pool[id].pop();
    if (!n) {
      n = new THREE.Group();
      const side = new THREE.Mesh(sideGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(.32), transparent: true }));
      const top = new THREE.Mesh(noteGeo, new THREE.MeshBasicMaterial({ map: faces[id], transparent: true }));
      top.rotation.x = -Math.PI / 2; top.position.y = .131;
      side.renderOrder = 5; top.renderOrder = 6;
      n.add(side, top); n.userData = { lane: id, parts: [side.material, top.material] };
    }
    for (const m of n.userData.parts) m.opacity = 1;
    n.scale.setScalar(1); n.visible = true; scene.add(n); out++;
    return n;
  }
  /* dt is seconds to the line. In at the far end, full size all the way down
   * so the spacing reads as time, and gone quickly once it is past. */
  function styleNote(n, dt, v) {
    const g = .84 + (v == null ? .8 : v) * .16;
    let k = 1, s = g;
    if (dt < 0) { k = Math.max(0, 1 + dt / .15); s = g * (.7 + k * .3); }
    else { const far = (LOOKAHEAD - dt) / .28; if (far < 1) k = Math.max(0, far); }
    const p = n.userData.parts;
    if (p[0].opacity !== k) { p[0].opacity = k; p[1].opacity = k; }
    n.scale.set(s, 1, s);
  }
  function freeNote(n) { scene.remove(n); n.visible = false; pool[n.userData.lane].push(n); out--; }

  /* ---- keeping up ------------------------------------------------------- */
  // A phone that cannot keep up loses decoration, never timing.
  let lowRes = false, slow = 0, cut = 0;
  function keepUp(d) {
    if (window.__drumFull) return;               // a test on a machine with no graphics card
    slow = Math.max(0, slow + (d > .024 ? d : -d * .5));
    if (slow < 2 || cut >= 3) return;
    slow = 0; cut++;
    if (cut === 1) { lowRes = true; resize(); }
    else if (cut === 2) lights.forEach((m, i) => { m.visible = i % 2 === 1; });
    else resize();
  }

  /* Move the room. dt is seconds since the last frame, pulse 1..0 after each
   * beat, mood { energy, fever, beat: 0..1 from one beat to the next }. */
  let t = 0, energy = .35;
  function update(dt, pulse, spec, mood) {
    if (!(dt > 0)) return;
    const d = Math.min(dt, .1), p = pulse || 0, hot = mood && mood.fever ? 1 : 0;
    keepUp(dt < .5 ? dt : 0);
    t += d;
    energy += ((mood && mood.energy != null ? mood.energy : .35) - energy) * Math.min(1, d * 2.5);
    U.energy.value = energy; U.pulse.value = p; U.time.value = t;
    U.hot.value += (hot - U.hot.value) * Math.min(1, d * 6);
    U.beat.value = mood && mood.beat != null ? mood.beat : (t * 2) % 1;
    lights.forEach((m, i) => {
      m.rotation.z = Math.sin(t * (.3 + energy * .55) * (calm ? .3 : 1) + i * 1.3) * (.2 + energy * .3) + (i - 2.5) * -.09;
      m.material.color.copy(theme).lerp(white, i % 2 ? .5 : .08);
      m.material.opacity = .06 + energy * .17 + p * .13 + hot * .12;
    });
    haze.material.color.copy(theme); haze.material.opacity = .1 + energy * .12 + p * .12 + hot * .1;

    const lit = deck.material.uniforms.lit.value, bad = deck.material.uniforms.bad.value;
    for (const l of lanes) {
      l.flash = Math.max(0, l.flash - d / FLASH_FADE);
      l.boom = Math.max(0, (l.boom || 0) - d / .32);
      l.miss = Math.max(0, l.miss - d / MISS_FADE);
      const f = l.flash, b = l.boom;
      l.head.material.color.setScalar(.5 + l.near * .22 + f * .9);
      l.head.scale.setScalar(1 - f * .07);
      l.glow.material.opacity = f * .55 + l.near * .16;
      l.glow.material.color.setHex(l.miss > f ? 0xff3322 : l.colour);
      l.ring.material.opacity = Math.max(l.miss * .9, l.near * .8);
      l.ring.material.color.setHex(l.miss > .05 ? 0xff4030 : l.colour);
      l.wave.material.opacity = b * b * .95 * (.4 + .6 * (l.good || 0)); l.wave.scale.setScalar(1 + (1 - b) * .75);
      lit.setComponent(l.i, f * (.5 + .5 * (l.good || 0))); bad.setComponent(l.i, l.miss);
    }
    line.material.opacity = .8 + p * .2; lineGlow.material.opacity = .14 + p * .3;
    lineGlow.material.color.copy(white).lerp(theme, .4);

    for (let i = 0; i < SPARKS; i++) {
      if (kl[i] <= 0) continue;
      kl[i] = Math.max(0, kl[i] - d * 2.6); kv[i * 3 + 1] -= 16 * d;
      for (let j = 0; j < 3; j++) { kp[i * 3 + j] += kv[i * 3 + j] * d; kc[i * 3 + j] = kb[i * 3 + j] * kl[i]; }
      if (kl[i] === 0) kp[i * 3 + 1] = -99;
    }
    sparkGeo.attributes.position.needsUpdate = true; sparkGeo.attributes.color.needsUpdate = true;
  }

  /* ---- fitting the screen ---------------------------------------------- */
  // Seats: rows across the end of the runway, then down both sides of it,
  // bigger as they come towards you. Laid out for the shape of the screen.
  function seat(aspect, edgeAt) {
    let n = 0;
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const wide = aspect > 1, ROWS = wide ? 8 : 7, top = FAR_Y + .07, low = wide ? -.62 : -.2, big = wide ? 1.35 : 1;
    for (let r = 0; r < ROWS; r++) {
      const k = r / (ROWS - 1), y = top + (low - top) * Math.pow(k, 1.25), h = (.24 + k * (wide ? .5 : .34)) * big, step = h * .31;
      const clear = y > FAR_Y - .02 ? 0 : edgeAt(y);
      for (let x = -aspect - .1 + rnd() * step; x < aspect + .1 && n < MAXP; x += step * (.8 + rnd() * .4)) {
        if (Math.abs(x) < clear - h * .16) continue;           // behind the runway: nobody would see them
        aPos.setXYZW(n, x, y - h * .56 + (rnd() - .5) * h * .14, h * (.88 + rnd() * .26), k);
        aWho.setXYZW(n, Math.floor(rnd() * COLS), rnd(), rnd(), rnd() < .5 ? 1 : 0); n++;
      }
    }
    pg.instanceCount = n;
    aPos.needsUpdate = aWho.needsUpdate = true;
  }

  const v3 = new THREE.Vector3();
  const spot = { hitY: .8, left: 0, right: 1 };      // where the drums are, for the page to put its labels under
  function resize() {
    const w = canvas.clientWidth || 960, h = canvas.clientHeight || 540, aspect = w / h;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, cut >= 3 ? .75 : lowRes ? 1 : w < 700 ? 1.75 : 2));
    renderer.setSize(w, h, false);

    // Put the drums at HIT_Y and the end of the runway at FAR_Y whatever the
    // shape of the window, and stand back until all three lanes fit across.
    const fov = 52, tv = Math.tan(fov * Math.PI / 360);
    const dist = Math.max((HALF + .28) / (tv * aspect), 10.4);
    const down = Math.atan(-HIT_Y * tv), upA = Math.atan(FAR_Y * tv), want = down + upA;
    let lo = .12, hi = 1.45;
    for (let i = 0; i < 40; i++) {
      const a = (lo + hi) / 2, y = dist * Math.sin(a), z = dist * Math.cos(a);
      if (a - Math.atan2(y, z + FAR) < want) lo = a; else hi = a;
    }
    const a = (lo + hi) / 2, tilt = a - down;
    camera.fov = fov; camera.aspect = aspect;
    camera.position.set(0, dist * Math.sin(a), HIT_Z + dist * Math.cos(a));
    camera.rotation.set(-tilt, 0, 0); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);

    const px = (x, z) => v3.set(x, 0, z).project(camera).clone();
    spot.hitY = (1 - px(0, HIT_Z).y) / 2; spot.left = (px(-HALF, HIT_Z).x + 1) / 2; spot.right = (px(HALF, HIT_Z).x + 1) / 2;

    roomCam.left = -aspect; roomCam.right = aspect; roomCam.updateProjectionMatrix();
    // The photo is three by two. Its own crowd line goes behind ours, its
    // lights stay on the screen, and a wide window mirrors it at the sides.
    const bh = Math.min(1.85, Math.max(1.06, aspect * 2 / 1.5)), bw = Math.max(aspect * 2, bh * 1.5) * 1.03;
    backdrop.material.uniforms.wide.value = bw / (bh * 1.5);
    backdrop.scale.set(bw, bh, 1); backdrop.position.y = Math.max(1.01 - bh / 2, FAR_Y + .14 * bh);
    const edgeAt = (y) => {                                    // half the runway's width at a height on the screen
      let z0 = -FAR, z1 = 3;
      for (let i = 0; i < 24; i++) { const m = (z0 + z1) / 2; if (px(0, m).y > y) z0 = m; else z1 = m; }
      return px(HALF, z0).x * aspect;
    };
    seat(aspect, edgeAt);
    lights.forEach((m, i) => { m.position.set((i - 2.5) / 2.5 * Math.max(aspect * .92, .6), 1.08, 0); const s = Math.min(1.25, .75 + aspect * .3); m.scale.set(s, s, 1); });
    haze.scale.set(aspect * 2.6, 1.1, 1); haze.position.set(0, FAR_Y + .02, 0);
    floor.scale.set(aspect * 2, 1.15, 1); floor.position.set(0, -1 + .575, 0);
    if (api.onresize) api.onresize(spot);
  }

  function draw() {
    renderer.clear();
    renderer.render(room, roomCam);
    renderer.clearDepth();
    renderer.render(scene, camera);
  }

  // So a leak is measurable: notes on screen must come back to zero.
  window.__drumScene = () => ({ notes: out, pooled: pool.hat.length + pool.snare.length + pool.kick.length });

  const api = { renderer, scene, camera, lanes, burst, setTheme, setBeats, takeNote, freeNote, styleNote, resize, update, draw, spot,
                onresize: null, onpicture: null, SPEED, LOOKAHEAD, HIT_Z, NOTE_Y };
  return api;
}
