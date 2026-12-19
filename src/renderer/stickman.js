// Stickmen: two little pixel fighters who live in the window and never stop
// fighting each other across the labels.
//
// Each one has two bodies. Up and about he is posed procedurally in profile
// (runs, jumps, hangs off ledges and pulls up, flies on wings, aims and shoots).
// Grabbed, thrown, shot, blown up or dropped by a page change he becomes a
// verlet ragdoll: 11 points and 10 bones that collide with everything VISIBLE
// on screen: each line of text, icons, and controls that actually paint a
// background or border. Invisible button hit areas are not walls.
//
// Weapons pop into their hands at random. Bullets, arrows, rockets and grenades
// hit the same walls, so labels are cover. Nobody dies: a fighter at zero health
// is knocked out for two seconds, then gets up where he fell.
//
// Everything is drawn on a 2px pixel grid. The canvas never takes pointer
// events; a press is claimed only when it lands on a fighter.
(() => {
  'use strict';
  const HEAD = 0, NECK = 1, HIP = 2, EL = 3, HL = 4, ER = 5, HR = 6, KL = 7, FL = 8, KR = 9, FR = 10, N = 11;
  const HEAD_R = 7, L_NECK = 9, L_TORSO = 20, L_UA = 10, L_FA = 10, L_TH = 12, L_SH = 12, LEG = L_TH + L_SH;
  const RAD = [HEAD_R, 2, 2.5, 2, 2, 2, 2, 2, 2, 2, 2];
  const IM = [0.8, 0.7, 0.6, 1.3, 1.7, 1.3, 1.7, 1.1, 1.5, 1.1, 1.5]; // inverse mass: heavy core, light hands and feet
  const STICKS = [[HEAD, NECK, L_NECK], [NECK, HIP, L_TORSO], [NECK, EL, L_UA], [EL, HL, L_FA], [NECK, ER, L_UA], [ER, HR, L_FA], [HIP, KL, L_TH], [KL, FL, L_SH], [HIP, KR, L_TH], [KR, FR, L_SH]];
  const SUB = 3, GRAV = 0.19 / (SUB * SUB), DRAG = 0.9968, VMAX = 14, TOP = 38, C = 2; // C: css px per drawn pixel
  const OFF_KEY = 'ui.noStick2', MODE_KEY = 'ui.stickMode', MODES = ['fight', 'both', 'chill'];
  // what they do with their time: only fight, fight with a smoke break now and then, or never fight and just smoke
  let stickMode = MODES.includes(localStorage.getItem(MODE_KEY)) ? localStorage.getItem(MODE_KEY) : 'fight', breakIn = stickMode === 'chill' ? 3000 : 30000;
  const peace = () => stickMode === 'chill' && !sesh;   // between sessions in chill mode: nobody fights, they just wander about geeked
  const WPN = {
    pistol: { cool: 400, dmg: 17, sp: 12, spread: 0.05, ammo: 9, n: 1, len: 8, knock: 2.4, rag: 0.35, two: false },
    smg: { cool: 90, dmg: 7, sp: 13, spread: 0.12, ammo: 30, n: 1, len: 11, knock: 1.3, rag: 0.12, two: true },
    ak: { cool: 120, dmg: 9, sp: 14, spread: 0.07, ammo: 24, n: 1, len: 15, knock: 1.5, rag: 0.15, two: true },
    shotgun: { cool: 850, dmg: 10, sp: 11, spread: 0.2, ammo: 5, n: 6, len: 15, knock: 3.6, rag: 1, two: true },
    portal: { ammo: 3, len: 9, two: false },
    rocket: { cool: 1400, sp: 5, spread: 0.03, ammo: 3, n: 1, len: 15, two: true },
    bow: { cool: 820, dmg: 24, sp: 10.5, spread: 0.035, ammo: 6, n: 1, len: 4, knock: 2.6, rag: 0.5, two: false },
    katana: { ammo: 7 },
    grenade: { ammo: 3 },
  };
  const SPR = {
    pistol: ['######', '###...', '##....'],
    smg: ['#######.', '########', '##.#....', '##.#....'],
    shotgun: ['##########', '####......', '##........'],
    ak: ['..#########', 'bb######...', 'b...#.b....', '....#......'],
    grenade: ['.y..', '.oo.', 'oooo', 'oooo', '.oo.'],
    rocket: ['........rr..', 'bbgggggrrrr.', 'bbgggggrrrr.', '..b.b...rr..'],
    portal: ['.wwwwwp.', 'wwwwwwpp', '.##.....', '.#......'],
    bow: ['.bb..', '...b.', '....b', '....b', '...b.', '.bb..'],
    katana: ['.......ww', '.....ww..', '...ww....', '#.w......', '.#.......'],
  };
  const SPR_COL = { '#': '#9aa4b6', o: '#6c9a3f', y: '#f2c94c', g: '#7d8a6a', r: '#ff4d5e', b: '#c08a55', w: '#eef2fa', p: '#b57bff', c: '#4d8bff', h: '#3ddc8a', f: '#ffb347', G: '#fdb91e', k: '#ff2f55' };
  // Skills: each fighter carries one at a time, swapped at random. Original pixel versions of classic arena abilities.
  const SKILLS = ['blink', 'hook', 'bolt', 'shield', 'heal', 'stomp', 'beam', 'beam', 'flurry', 'flurry'];
  const SK_ICON = {
    blink: ['.ppp.', 'p...p', 'p.p.p', 'p..pp', '.ppp.'], hook: ['..##.', '.#..#', '.#...', '.#...', '##...'], bolt: ['...y.', '..yy.', '.yyy.', '.yy..', '.y...'],
    shield: ['ccccc', 'ccccc', 'ccccc', '.ccc.', '..c..'], heal: ['..h..', '..h..', 'hhhhh', '..h..', '..h..'], stomp: ['f.f.f', '.fff.', 'fffff', '.fff.', 'f.f.f'],
    beam: ['.....', 'ccccc', 'wwwww', 'ccccc', '.....'], flurry: ['f.f.f', '.f.f.', 'f.f.f', '.f.f.', 'f.f.f'],
  };
  // The lodge: each side throws glowing pixel sigils and plants its banner, which hums over a ritual circle.
  const SIGIL = {
    eye: ['...G...', '..GGG..', '..GwG..', '.GwcwG.', '.GGwGG.', 'GGGGGGG'],
    compass: ['...w...', '..w.w..', 'G.w.w.G', '.Gw.wG.', '.wG.Gw.', 'w..G..w'],
    star: ['...p...', '..p.p..', 'ppppppp', '.p.w.p.', '.pp.pp.', 'p.....p'],
    rune: ['..k..', '.kkk.', 'k.k.k', '..k..', '.k.k.', 'k...k'],
    moon: ['..ww.', '.ww..', 'ww...', 'ww...', '.ww..', '..ww.'],
  };
  const SIGIL_COL = { eye: '253,185,30', compass: '253,185,30', star: '181,123,255', rune: '255,47,85', moon: '220,235,255' };
  const SIGILS = Object.keys(SIGIL);
  const DROPS = ['pistol', 'pistol', 'pistol', 'ak', 'ak', 'ak', 'smg', 'shotgun', 'grenade', 'rocket', 'rocket', 'rocket', 'portal', 'portal', 'portal', 'bow', 'bow', 'katana', 'katana'];

  let cv = null, ctx = null, W = 0, H = 0, dpr = 1, raf = 0, on = false, last = 0;
  let rects = [], scanAt = 0, floor = { l: 0, r: 0, t: 0, b: 0, key: 'floor', ki: 0 };
  let mx = -999, my = -999, mvx = 0, mvy = 0, mAt = 0, press = null, held = null, eatClick = 0;
  let guys = [], blood = [], bullets = [], nades = [], picks = [], fxp = [], stuck = [], ghosts = [], builds = [], sigils = [], flags = [], rites = [], sesh = null, fog = 0, fogX = 0, fogY = 0, typed = '', seshArmed = false, buildId = 1, freeze = 0, nextPick = 900, nextEvent = 14000, shake = 0, lastBlood = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const pick = (a) => a[(Math.random() * a.length) | 0];
  const foe = (g) => guys[1 - g.id];

  function makeGuy(id) {
    const A = () => new Float32Array(N);
    return {
      id, band: id ? '#4d8bff' : '#ff4d5e', rgb: id ? '77,139,255' : '255,77,94', dash: null, beam: null, flN: 0, pass: [], cape: null, aura: 0, lastGhost: 0, X: A(), Y: A(), PX: A(), PY: A(), TX: A(), TY: A(), SX: A(), SY: A(),
      mode: 'rag', act: 'idle', actT: 0, think: 800, bx: 0, by: 0, dir: id ? -1 : 1, plat: null, walkTo: 0, walkPh: 0, walkAfter: null, route: null,
      jump: null, hang: null, wallc: null, portal: null, hidden: 0, flyTo: null, fvx: 0, fvy: 0, wing: 0, wingWant: 0, grab: -1,
      hp: 100, editCd: Infinity, buildCd: Infinity, buildT: 0, armor: 0, armHit: 0, sip: null, sipCd: rnd(2500, 6000), burstN: 0, dead: 0, weapon: null, armT: 0, nadeCd: rnd(2500, 5000), sigCd: rnd(2200, 5000), flagCd: rnd(4000, 9000), castCd: rnd(5000, 9000), castT: 0, castKind: null, outT: 0, swingT: 0, rush: false, blade: 'steel', skill: null, skillT: 0, skCd: 2500, skShow: 0, shield: 0, cool: 0, aim: 0, aimOn: false, flash: 0, punchT: 0, throwT: 0, hpShow: 0, kills: 0,
      nextBlink: 1500, blinkT: 0, hurt: 0, dizzy: 0, happy: 0, bubble: null, restN: 0, ragT: 0, noRect: 0, upT: 0, afterFall: false,
    };
  }

  // ---------------------------------------------------------------- world
  function resize() {
    if (!cv) return;
    dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    floor = { l: 0, r: W, t: H - 4, b: H + 60, key: 'floor', ki: 0 };
    for (const g of guys) if (g.mode !== 'rag' && g.plat && g.plat.key === 'floor') { g.plat = floor; g.by = floor.t; }
  }
  const alphaOf = (c) => { if (!c || c === 'transparent') return 0; const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 1; const p = m[1].split(/[,/]/); return p.length > 3 ? parseFloat(p[3]) : 1; };
  function painted(el) {
    const cs = getComputedStyle(el);
    if (alphaOf(cs.backgroundColor) > 0.07 || cs.backgroundImage !== 'none') return true;
    return parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && alphaOf(cs.borderTopColor) > 0.1;
  }
  // Solid = what you can actually see: every line of text, icons, and controls that
  // paint a background or an outline. A transparent button is just its label.
  function scan() {
    const root = document.querySelector('#wModal .w-modal') || document.body;
    const out = [], solid = new WeakSet();
    const vis = (el) => (el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : el.offsetParent !== null);
    const inSolid = (el) => { for (let p = el; p && p !== root; p = p.parentElement) if (solid.has(p)) return true; return false; };
    const add = (r, key, ki) => {
      if (out.length > 360 || r.width < 8 || r.height < 5 || r.width > W * 0.85 || r.height > 110) return;
      if (r.bottom < TOP || r.top > H || r.right < 0 || r.left > W) return;
      out.push({ l: r.left, t: r.top, r: r.right, b: r.bottom, key, ki: ki || 0 });
    };
    root.querySelectorAll('button, input, select, textarea, .toggle, .pill, .btn, .fs-btn, .t-badge, .toast').forEach((el) => {
      if (el.closest('.titlebar') || inSolid(el.parentElement) || !vis(el)) return;
      if (el.classList.contains('toggle') || painted(el)) { solid.add(el); add(el.getBoundingClientRect(), el); }
    });
    root.querySelectorAll('svg, img, .coin').forEach((el) => {
      if (el.closest('.titlebar') || inSolid(el) || (el.parentElement && el.parentElement.closest('svg, .coin')) || !vis(el)) return;
      solid.add(el); add(el.getBoundingClientRect(), el);
    });
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), rg = document.createRange();
    let nd;
    while ((nd = tw.nextNode())) {
      if (out.length > 360) break;
      if (nd.nodeValue.trim().length < 2) continue;
      const pe = nd.parentElement;
      if (!pe || pe.closest('script, style, .titlebar, option') || inSolid(pe) || !vis(pe)) continue;
      rg.selectNodeContents(nd);
      const rs = rg.getClientRects();
      for (let i = 0; i < rs.length && i < 6; i++) add(rs[i], nd, i);
    }
    for (const b of builds) if (b.solid && !b.noCol) out.push(b); // what the fighters have built stays solid between scans
    const refind = (q) => (q.key === 'floor' ? floor : out.find((r) => r.key === q.key && r.ki === q.ki));
    for (const g of guys) {                            // carry fighters along when their label scrolls, drop them when it goes
      if (g.plat && g.plat.key !== 'floor') {
        const now = refind(g.plat);
        if (now) {
          const dx = now.l - g.plat.l, dy = now.t - g.plat.t;
          if ((dx || dy) && g.mode !== 'rag') { g.bx += dx; g.by += dy; g.walkTo += dx; if (g.hang) { g.hang.x += dx; g.hang.top += dy; g.hang.ex += dx; } if (g.jump) { g.jump.x0 += dx; g.jump.x1 += dx; g.jump.y0 += dy; g.jump.y1 += dy; } }
          g.plat = now;
        } else if (g.mode !== 'rag' && g.act !== 'fly') { say(g, pick(['!', 'whoa', 'hey!'])); toRag(g, rnd(-1, 1), -1.5); }
        else g.plat = null;
      }
      if (g.flyTo) { const q = refind(g.flyTo.q); if (q) { g.flyTo.x += q.l - g.flyTo.q.l; g.flyTo.q = q; } else g.flyTo.q = null; }
    }
    for (const p of picks) if (p.rest && p.plat) { const q = refind(p.plat); if (q) { p.x += q.l - p.plat.l; p.y += q.t - p.plat.t; p.plat = q; } else { p.rest = false; p.plat = null; } }
    rects = out;
  }
  const platforms = () => rects.filter((r) => r.r - r.l >= 24 && r.t > TOP + 72 && r.t < H - 30).concat([floor]);
  function blocked(x0, y0, x1, y1) {                  // does the segment cross anything solid?
    const dx = x1 - x0, dy = y1 - y0;
    for (let k = 0; k < rects.length; k++) {
      const r = rects[k];
      let t0 = 0, t1 = 1, ok = true;
      const p = [-dx, dx, -dy, dy], q = [x0 - r.l, r.r - x0, y0 - r.t, r.b - y0];
      for (let i = 0; i < 4; i++) {
        if (p[i] === 0) { if (q[i] < 0) { ok = false; break; } }
        else { const t = q[i] / p[i]; if (p[i] < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; } else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; } }
      }
      if (ok && t0 <= t1) return true;
    }
    return false;
  }
  const insideRect = (x, y) => { for (let k = 0; k < rects.length; k++) { const r = rects[k]; if (x > r.l && x < r.r && y > r.t && y < r.b) return r; } return null; };

  // ---------------------------------------------------------------- pose (profile, facing o.dir)
  function ik(ax, ay, tx, ty, l1, l2, bend) {
    let dx = tx - ax, dy = ty - ay, d = Math.hypot(dx, dy) || 0.001;
    const m = l1 + l2 - 0.01;
    if (d > m) { dx *= m / d; dy *= m / d; d = m; }
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const ux = dx / d, uy = dy / d;
    return [ax + ux * a - uy * h * bend, ay + uy * a + ux * h * bend, ax + dx, ay + dy];
  }
  function arm(g, e, h, nx, ny, d, a, b, hand) {
    if (hand) { const j = ik(nx, ny, hand[0], hand[1], L_UA, L_FA, hand[0] >= nx ? 1 : -1); g.TX[e] = j[0]; g.TY[e] = j[1]; g.TX[h] = j[2]; g.TY[h] = j[3]; return; }
    const ex = nx + d * Math.sin(a) * L_UA, ey = ny + Math.cos(a) * L_UA;
    g.TX[e] = ex; g.TY[e] = ey; g.TX[h] = ex + d * Math.sin(a + b) * L_FA; g.TY[h] = ey + Math.cos(a + b) * L_FA;
  }
  // Arm angles: 0 hangs down, PI/2 points forward, PI straight up. lean/torso/tilt are signed screen angles.
  function pose(g, o) {
    const d = o.dir || g.dir, fx = o.fx, fy = o.fy, cr = o.crouch || 0, T = g.TX, U = g.TY;
    const hipX = fx + (o.lean || 0) * 8, hipY = (o.hipY != null ? o.hipY : fy - LEG * (1 - 0.4 * cr) + 1) + (o.bob || 0);
    const fl = o.footL || [fx + (o.offL != null ? o.offL : -5 * d), fy - (o.liftL || 0)], fr = o.footR || [fx + (o.offR != null ? o.offR : 5 * d), fy - (o.liftR || 0)];
    const kl = ik(hipX, hipY, fl[0], fl[1], L_TH, L_SH, -d), kr = ik(hipX, hipY, fr[0], fr[1], L_TH, L_SH, -d);
    const ta = (o.lean || 0) * 0.6 + (o.torso || 0), nx = hipX + Math.sin(ta) * L_TORSO, ny = hipY - Math.cos(ta) * L_TORSO, ha = ta + (o.tilt || 0) + d * 0.06;
    T[HEAD] = nx + Math.sin(ha) * L_NECK; U[HEAD] = ny - Math.cos(ha) * L_NECK; T[NECK] = nx; U[NECK] = ny; T[HIP] = hipX; U[HIP] = hipY;
    T[KL] = kl[0]; U[KL] = kl[1]; T[FL] = kl[2]; U[FL] = kl[3]; T[KR] = kr[0]; U[KR] = kr[1]; T[FR] = kr[2]; U[FR] = kr[3];
    arm(g, EL, HL, nx, ny, d, o.aL != null ? o.aL : -0.12, o.bL != null ? o.bL : 0.2, o.handL);
    arm(g, ER, HR, nx, ny, d, o.aR != null ? o.aR : 0.12, o.bR != null ? o.bR : 0.2, o.handR);
  }

  // ---------------------------------------------------------------- little things
  function say() {}                                  // they fight in silence now
  function setAct(g, a) { g.act = a; g.actT = 0; }
  function toRag(g, ivx, ivy) {
    if (g.sip) { spill(g.X[HR], g.Y[HR] - 6, g.sip.col, 16); g.sip = null; g.sipCd = rnd(1500, 3500); }   // knocked mid-sip: it goes everywhere
    g.mode = 'rag'; g.plat = null; g.jump = null; g.hang = null; g.wallc = null; g.portal = null; g.hidden = 0; g.dash = null; g.beam = null; g.flyTo = null; g.wingWant = 0; g.restN = 0; g.ragT = 0; g.aimOn = false; g.walkAfter = null; g.route = null;
    for (let i = 0; i < N; i++) { g.PX[i] = g.X[i] - (ivx + rnd(-0.3, 0.3)) / SUB; g.PY[i] = g.Y[i] - (ivy + rnd(-0.3, 0.3)) / SUB; }
  }
  function bleed(x, y, power, nx, ny) {
    const n = Math.min(18, 3 + power * 1.6) | 0;
    for (let k = 0; k < n && blood.length < 320; k++) blood.push({ x, y, vx: nx * rnd(0.5, 3) + rnd(-2, 2), vy: ny * rnd(0.5, 3) + rnd(-3, 0.6), s: Math.random() < 0.3 ? 2 : 1, stuck: false, life: 0, max: 0, drip: Math.random() < 0.3 ? rnd(0.05, 0.2) : 0 });
  }
  function spark(x, y, n, cols, sp, life) {
    for (let k = 0; k < n && fxp.length < 560; k++) { const a = Math.random() * 6.283, v = rnd(0.3, 1) * sp; fxp.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - sp * 0.2, age: 0, life: life * rnd(0.6, 1.2), col: pick(cols), s: Math.random() < 0.35 ? 2 : 1, g: 0.12 }); }
  }
  function dmgText(x, y, t, col) { return;   /* nothing floats above heads any more */ fxp.push({ text: typeof t === 'number' ? '-' + Math.max(1, Math.round(t)) : t, x, y, vx: rnd(-0.4, 0.4), vy: -1.3, g: 0, age: 0, life: 750, col: col || '#ff6b78' }); }
  function puff(x, y, n, sp, r) { for (let k = 0; k < n && fxp.length < 560; k++) { const a = Math.random() * 6.283, v = Math.random() * sp; fxp.push({ puff: true, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.3, g: -0.012, age: 0, life: rnd(500, 1100), r: r * rnd(0.6, 1.3) }); } }
  function spill(x, y, col, n) { for (let k = 0; k < n && fxp.length < 560; k++) fxp.push({ x: x + rnd(-3, 3), y, vx: rnd(-1.6, 1.6), vy: -rnd(0.2, 2.2), age: 0, life: rnd(500, 950), col, s: Math.random() < 0.4 ? 2 : 1, g: 0.14 }); }
  const SIPS = {                                      // big and small shield bottles, and a cup that heals
    big: { col: '58,160,255', ms: 1500, armor: 50, cap: 100 },
    small: { col: '110,200,255', ms: 650, armor: 25, cap: 50 },
    drank: { col: '176,87,255', ms: 1100, hp: 40 },
  };
  function startSip(g) {
    const kind = g.hp < 60 && Math.random() < 0.65 ? 'drank' : g.armor < 50 ? (Math.random() < 0.6 ? 'small' : 'big') : g.armor < 100 ? 'big' : g.hp < 100 ? 'drank' : null;
    if (!kind) { g.sipCd = 1500; return false; }
    g.sip = { kind, col: SIPS[kind].col, ms: SIPS[kind].ms, spill: Math.random() < 0.22, spilled: false };
    if (false) buildBox(g);   // box up before the long ones
    setAct(g, 'sip'); return true;
  }
  // Building: walls, roofs and stairs in wood, brick or metal. Planks fly in and snap together; bullets and blasts chew them down.
  const G = 60, WT = 10, FT = 8;                       // one grid for everything: walls, floors and ramps all share the 60px cell
  const MATS = {
    wood: { hp: 60, rgb: '216,161,92', hi: '#f6d79c', a: '#dba55f', a2: '#c58c47', b: '#8c5728', ol: '#2e1a0c' },
    brick: { hp: 95, rgb: '186,104,78', hi: '#e6dccb', a: '#ba684e', a2: '#a25641', b: '#6a3a2c', ol: '#26110b' },
    metal: { hp: 130, rgb: '116,133,154', hi: '#e3ebf5', a: '#7b8ca2', a2: '#64748a', b: '#3d4959', ol: '#131a24' },
  };
  const pickMat = () => { const r = Math.random(); return r < 0.5 ? 'wood' : r < 0.8 ? 'brick' : 'metal'; };
  function place(g, l, t, r, b, delay, mat, kind) {
    return null;                                      // building removed
    if (builds.length >= 44 || t < TOP + 40 || l < 2 || r > W - 2 || b > floor.t + 1) return null;
    if (kind !== 'step') for (const q of builds) if (q.kind === kind && Math.abs(q.l - l) < 4 && Math.abs(q.t - t) < 4) return null;   // that slot is taken
    const pc = { l, t, r, b, key: 'build', ki: buildId++, kind, mat, hp: MATS[mat].hp * 0.5, max: MATS[mat].hp, age: 0, delay: delay || 0, solid: false, life: rnd(9000, 15000), flash: 0, own: g, seed: Math.random() * 100 };
    builds.push(pc); return pc;
  }
  const cellL = (g) => Math.floor(g.bx / G) * G;       // left edge of the grid cell he stands in
  function buildWall(g, dir, mat, delay) { const x = cellL(g) + (dir > 0 ? G : 0); return place(g, x - WT / 2, g.by - G, x + WT / 2, g.by, delay, mat, 'wall'); }
  function buildRoof(g, mat, delay) { const x = cellL(g); return place(g, x - WT / 2, g.by - G - FT, x + G + WT / 2, g.by - G, delay, mat, 'floor'); }
  function buildBox(g) { const m = pickMat(); buildWall(g, 1, m, 0); buildWall(g, -1, m, 90); buildRoof(g, m, 180); g.buildCd = rnd(1400, 2600); g.buildT = 380; g.editCd = 520; }
  function buildRamp(g, x0, y0, dir, mat, delay) {      // one diagonal across a cell; three hidden treads carry the weight
    const pr = place(g, dir > 0 ? x0 : x0 - G, y0 - G, dir > 0 ? x0 + G : x0, y0, delay, mat, 'ramp');
    if (!pr) return null;
    pr.noCol = true; pr.dir = dir; pr.kids = [];
    for (let j = 0; j < 3; j++) { const l = dir > 0 ? x0 + j * 20 + 6 : x0 - j * 20 - 32, t = y0 - (j + 1) * 20, k = place(g, l, t, l + 26, t + 8, delay + 120 + j * 100, mat, 'step'); if (k) { k.ghost = true; k.parent = pr; k.life = 1e12; pr.kids.push(k); } }
    return pr;
  }
  function buildStairs(g, dir) {
    const m = pickMat(), x0 = cellL(g) + (dir > 0 ? G : 0);
    buildRamp(g, x0, g.by, dir, m, 0); buildRamp(g, x0 + dir * G, g.by - G, dir, m, 340);
    g.buildCd = rnd(1600, 3000); g.buildT = 500; g.dir = dir;
  }
  function breakBuild(pc) {
    const gone = [pc].concat(pc.kids || []);
    builds = builds.filter((x) => !gone.includes(x)); rects = rects.filter((x) => !gone.includes(x));
    const m = MATS[pc.mat], cx = (pc.l + pc.r) / 2, cy = (pc.t + pc.b) / 2;
    for (let k = 0; k < 18 && fxp.length < 560; k++) fxp.push({ x: rnd(pc.l, pc.r), y: rnd(pc.t, pc.b), vx: rnd(-3, 3), vy: -rnd(0.5, 4), age: 0, life: rnd(500, 1000), col: Math.random() < 0.7 ? m.rgb : '40,30,24', s: 2, g: 0.16 });
    puff(cx, cy, 4, 1.4, 2); fxp.push({ ring: true, small: true, col: m.rgb, x: cx, y: cy, age: 0, life: 220, R: 30 });
  }
  function damageBuild(pc, amt) {
    if (pc.noCol) return;                             // a ramp is only hurt through its treads
    const tg = pc.parent || pc; if (!tg.solid) return;
    tg.hp -= amt; tg.flash = 90;
    if (tg.hp <= 0) breakBuild(tg); else if (fxp.length < 540) spark((pc.l + pc.r) / 2, (pc.t + pc.b) / 2, 2, [MATS[tg.mat].rgb], 1.8, 260);
  }
  // Edits: the piece goes blue with a grid, the chosen tiles are picked out one by one, then they vanish - a window, a door, a hatch.
  function applyEdit(pc) {
    const ed = pc.edit; pc.edit = null; pc.edited = true; pc.flash = 150;
    if (ed.axis === 'y') { if (ed.b < pc.b - 3) { const q = Object.assign({}, pc, { t: ed.b, ki: buildId++ }); builds.push(q); rects.push(q); } pc.b = ed.a; spark((pc.l + pc.r) / 2, (ed.a + ed.b) / 2, 12, ['60,145,255', '190,225,255', '255,255,255'], 2.6, 300); }
    else { if (ed.b < pc.r - 3) { const q = Object.assign({}, pc, { l: ed.b, ki: buildId++ }); builds.push(q); rects.push(q); } pc.r = ed.a; spark((ed.a + ed.b) / 2, (pc.t + pc.b) / 2, 12, ['60,145,255', '190,225,255', '255,255,255'], 2.6, 300); }
  }
  function tryEdit(g, e, dx, dy) {
    const de = dx >= 0 ? 1 : -1;
    for (const pc of builds) {
      if (pc.own !== g || !pc.solid || pc.age < 460 || pc.edit || pc.edited || pc.ghost || pc.noCol) continue;
      const cx = (pc.l + pc.r) / 2;
      if (pc.kind === 'wall' && (cx - g.bx) * de > 6 && Math.abs(cx - g.bx) < 90 && Math.abs(pc.b - g.by) < 40) { pc.edit = { t: 0, axis: 'y', a: pc.t + 10, b: Math.random() < 0.3 ? pc.b : pc.b - 24 }; g.dir = de; return true; }   // window, or a door
      if (pc.kind === 'floor' && dy < -40 && Math.abs(cx - g.bx) < 50 && pc.t < g.by - 40 && pc.t > g.by - 110) { pc.edit = { t: 0, axis: 'x', a: cx - 14, b: cx + 14 }; return true; }                                  // hatch in the roof
    }
    return false;
  }
  function updateBuilds(dt) {
    for (const pc of builds.slice()) {
      if (!pc.solid) { if ((pc.delay -= dt) <= 0) { pc.solid = true; if (!pc.noCol) rects.push(pc); } continue; }
      if (pc.ghost) continue;
      const was = pc.age; pc.age += dt; pc.flash = Math.max(0, pc.flash - dt);
      if (pc.edit && (pc.edit.t += dt) >= 400) applyEdit(pc);
      if (was < 420 && pc.age >= 420) { spark((pc.l + pc.r) / 2, (pc.t + pc.b) / 2, 9, [MATS[pc.mat].rgb, '255,255,255'], 2.4, 280); shake = Math.max(shake, 1.5); }
      if (pc.age < 700) pc.hp = Math.min(pc.max, pc.hp + pc.max * 0.5 * dt / 700);
      if ((pc.life -= dt) <= 0) breakBuild(pc);
    }
  }
  // What one pixel of a piece looks like. L runs along the piece, S across it (0..SN-1).
  function matCol(m, mat, L, S, SN, LN, face) {
    const edge = S === 0 || S === SN - 1, end = L < 2 || L >= LN - 2;
    if (mat === 'wood') {                             // pale planks in a dark timber frame, a cross-beam halfway
      if (edge || end || Math.abs(L - (LN >> 1)) < 1) return m.b;
      if (L % 6 === 5) return m.a2;
      return face ? (S % 2 ? m.a : m.hi) : (L % 6 === 2 && S === (SN >> 1) ? m.hi : m.a);
    }
    if (mat === 'brick') {                            // courses of brick, pale mortar, every other course shifted
      const row = (L / 3) | 0;
      if (L % 3 === 2) return m.hi;
      if ((S + (row % 2 ? 2 : 0)) % 4 === 3) return m.hi;
      return (row + ((S / 4) | 0)) % 3 ? m.a : m.a2;
    }
    if (edge || end) return m.b;                      // steel plate: dark frame, panel seams, rivets, a sheen
    if (L % 10 === 9) return m.b;
    if (L % 10 === 1 && (S === 1 || S === SN - 2)) return m.hi;
    return S === 1 + (face ? 1 : 0) ? m.hi : (S % 2 ? m.a : m.a2);
  }
  const BLUE = (a) => `rgba(60,145,255,${a})`;
  function drawRamp(pc, now) {
    const m = MATS[pc.mat], n = Math.round(G / C), d = pc.dir, xb = cell(d > 0 ? pc.l : pc.r) - (d > 0 ? 0 : 1), yb = cell(pc.b), k = pc.solid ? Math.min(1, pc.age / 420) : 0, rev = Math.round(n * k);
    const X = (i) => xb + d * i, Y = (i) => yb - i - 4;
    if (pc.solid) for (const i of [n - 2, (n * 2 / 3) | 0, (n / 3) | 0]) if (i < rev) {     // timber posts and a tie-beam under the slope
      const x = X(i), y0 = Y(i) + 4, h = yb - y0; if (h < 1) continue;
      ctx.fillStyle = m.ol; pbox(x - 1, y0, 4, h); ctx.fillStyle = m.b; pbox(x, y0, 2, h); ctx.fillStyle = m.a2; pbox(x, y0, 1, h);
    }
    if (pc.solid && rev > 4) { const w = Math.min(rev, n) - ((n / 3) | 0); if (w > 0) { const x = d > 0 ? X((n / 3) | 0) : X(Math.min(rev, n) - 1), y = yb - ((n / 3) | 0) + 3; ctx.fillStyle = m.ol; pbox(x, y - 1, w, 4); ctx.fillStyle = m.b; pbox(x, y, w, 2); } }
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
      const x = X(i), y = Y(i), on = i < rev, edge = pc.solid && k < 1 && i === rev - 1;
      if (pass === 0) { ctx.fillStyle = on ? m.ol : 'rgba(20,60,140,.9)'; pbox(x - (i === 0 ? 1 : 0), y - 1, 1 + (i === 0 || i === n - 1 ? 1 : 0), 7); continue; }
      if (!on) { ctx.fillStyle = BLUE(pc.solid ? 0.82 : 0.3 + Math.sin(now * 0.03) * 0.08); pbox(x, y, 1, 5); ctx.fillStyle = 'rgba(170,215,255,.9)'; pbox(x, y, 1, 1); continue; }
      if (edge) { ctx.fillStyle = '#d9f1ff'; pbox(x, y - 1, 1, 6); continue; }
      const seam = i % 6 === 5;
      ctx.fillStyle = seam ? m.a2 : m.hi; pbox(x, y, 1, 1);                // lit tread
      ctx.fillStyle = seam ? m.b : (pc.mat === 'brick' && i % 3 === 1 ? m.a2 : m.a); pbox(x, y + 1, 1, 2);
      ctx.fillStyle = m.a2; pbox(x, y + 3, 1, 1); ctx.fillStyle = m.b; pbox(x, y + 4, 1, 1);
      if (pc.mat === 'metal' && i % 6 === 2) { ctx.fillStyle = m.hi; pbox(x, y + 2, 1, 1); }
      if (pc.flash > 0 || (pc.age >= 420 && pc.age < 490)) { ctx.fillStyle = 'rgba(255,255,255,.7)'; pbox(x, y, 1, 5); }
    }
  }
  function drawBuild(pc, now) {
    if (pc.ghost) return;
    if (pc.kind === 'ramp') { drawRamp(pc, now); return; }
    const m = MATS[pc.mat], x0 = cell(pc.l), y0 = cell(pc.t), wc = Math.max(1, Math.round((pc.r - pc.l) / C)), hc = Math.max(1, Math.round((pc.b - pc.t) / C)), D = 5;
    const vert = pc.kind === 'wall', LN = vert ? hc : wc, SN = vert ? wc : hc;
    if (!pc.solid) { ctx.fillStyle = BLUE(0.2 + Math.sin(now * 0.03) * 0.08); for (let d = 0; d <= D; d++) pbox(x0 + d, y0 - d, wc, hc); ctx.fillStyle = 'rgba(170,215,255,.85)'; pbox(x0, y0, wc, 1); pbox(x0, y0 + hc - 1, wc, 1); pbox(x0, y0, 1, hc); pbox(x0 + wc - 1, y0, 1, hc); return; }
    const k = Math.min(1, pc.age / 420), rev = Math.round(LN * k), isRev = (L) => (vert ? L >= LN - rev : L < rev), front = (L) => (vert ? L === LN - rev : L === rev - 1);
    // the broad face, seen at an angle: a wall shows its side, a floor its top
    ctx.fillStyle = k < 1 ? 'rgba(20,60,140,.9)' : m.ol; for (let d = 0; d <= D; d++) pbox(x0 + d - 1, y0 - d - 1, wc + 2, hc + 2);
    for (let d = D; d >= 1; d--) {
      if (k < 1) { ctx.fillStyle = BLUE(0.55); pbox(x0 + d, y0 - d, wc, hc); continue; }
      if (vert) { for (let L = 0; L < LN; L++) { ctx.fillStyle = matCol(m, pc.mat, L, d - 1, D, LN, true); pbox(x0 + wc - 1 + d, y0 - d + L, 1, 1); } ctx.fillStyle = m.hi; pbox(x0 + d, y0 - d, wc, 1); }
      else { for (let L = 0; L < LN; L++) { ctx.fillStyle = matCol(m, pc.mat, L, d - 1, D, LN, true); pbox(x0 + d + L, y0 - d, 1, 1); } ctx.fillStyle = m.b; pbox(x0 + wc - 1 + d, y0 - d + 1, 1, hc - 1); }
    }
    for (let L = 0; L < LN; L++) {                    // front edge, filling from blue to material
      const cx = x0 + (vert ? 0 : L), cy = y0 + (vert ? L : 0), cw = vert ? wc : 1, ch = vert ? 1 : hc;
      if (!isRev(L)) { ctx.fillStyle = BLUE(0.85); pbox(cx, cy, cw, ch); continue; }
      if (k < 1 && front(L)) { ctx.fillStyle = '#d9f1ff'; pbox(cx - (vert ? 1 : 0), cy - (vert ? 0 : 1), cw + (vert ? 2 : 0), ch + (vert ? 0 : 2)); if (fxp.length < 540 && Math.random() < 0.3) fxp.push({ x: (cx + Math.random() * cw) * C, y: cy * C, vx: rnd(-0.8, 0.8), vy: -rnd(0.4, 1.6), age: 0, life: 260, col: Math.random() < 0.5 ? '60,145,255' : '217,241,255', s: 1, g: 0.03 }); continue; }
      for (let S = 0; S < SN; S++) { ctx.fillStyle = matCol(m, pc.mat, L, S, SN, LN, false); pbox(x0 + (vert ? S : L), y0 + (vert ? L : S), 1, 1); }
    }
    if (pc.hp < pc.max * 0.5 && k >= 1) { ctx.fillStyle = m.ol; for (let q = 0; q < 5; q++) { const h1 = Math.sin(pc.seed + q * 12.9898) * 43758.5453, rr = h1 - Math.floor(h1), L = 2 + ((rr * (LN - 5)) | 0), S = q % SN; pbox(x0 + (vert ? S : L), y0 + (vert ? L : S), 1, 1); pbox(x0 + (vert ? (S + 1) % SN : L + 1), y0 + (vert ? L + 1 : (S + 1) % SN), 1, 1); } } // cracked
    if (pc.edit) {                                    // edit mode: blue, gridded, tiles picked out one after another
      const ed = pc.edit, tl = 5, nt = Math.ceil(LN / tl); let si = 0;
      ctx.fillStyle = BLUE(0.92); pbox(x0, y0, wc, hc); for (let d = 1; d <= D; d++) { ctx.fillStyle = BLUE(0.6); if (vert) pbox(x0 + wc - 1 + d, y0 - d, 1, hc); else pbox(x0 + d, y0 - d, wc, 1); }
      for (let j = 0; j < nt; j++) {
        const a0 = j * tl, sz = Math.min(tl, LN - a0), mid = (vert ? pc.t : pc.l) + (a0 + sz / 2) * C, sel = mid > ed.a && mid < ed.b;
        const tx = x0 + (vert ? 0 : a0), ty = y0 + (vert ? a0 : 0), tw = vert ? wc : sz, th = vert ? sz : hc;
        if (sel && ed.t > 60 + si++ * 55) { ctx.fillStyle = 'rgba(6,16,44,.92)'; pbox(tx, ty, tw, th); ctx.fillStyle = '#fff'; pbox(tx, ty, 1, 1); pbox(tx + tw - 1, ty + th - 1, 1, 1); }
        ctx.fillStyle = 'rgba(190,225,255,.95)'; if (vert) pbox(tx, ty, tw, 1); else pbox(tx, ty, 1, th);
      }
      ctx.fillStyle = 'rgba(190,225,255,.95)'; pbox(x0, y0, wc, 1); pbox(x0, y0 + hc - 1, wc, 1); pbox(x0, y0, 1, hc); pbox(x0 + wc - 1, y0, 1, hc);
    }
    if (pc.flash > 0 || (pc.age >= 420 && pc.age < 490)) { ctx.fillStyle = 'rgba(255,255,255,.7)'; pbox(x0, y0, wc, hc); }
  }
  function burst(x, y, col, big) { fxp.push({ burst: true, x, y, col: col || '255,255,255', big: !!big, seed: Math.random() * 6, age: 0, life: big ? 240 : 170 }); }
  function hurtGuy(g, amt, by) {                       // hp only; callers add the shove. true when this kills him
    if (g.hp <= 0) return false;
    if (g.shield > 0) { amt *= 0.2; spark(g.X[HIP], g.Y[HIP] - 10, 5, ['120,170,255', '220,235,255'], 2.2, 220); } // barrier soaks most of it
    if (g.armor > 0) {                                // potion shield takes it before his health does
      const a = Math.min(g.armor, amt); g.armor -= a; amt -= a; g.armHit = 220;
      if (a > 1.5 || Math.random() < 0.3) spark(g.X[NECK], g.Y[NECK] + 6, 4, ['90,170,255', '200,230,255'], 2.4, 240);
      if (g.armor <= 0.01) { g.armor = 0; burst(g.X[NECK], g.Y[NECK] + 8, '90,170,255', true); spark(g.X[NECK], g.Y[NECK] + 8, 22, ['90,170,255', '200,230,255', '255,255,255'], 4.5, 460); fxp.push({ ring: true, small: true, col: '90,170,255', x: g.X[NECK], y: g.Y[NECK] + 8, age: 0, life: 280, R: 46 }); shake = Math.max(shake, 4); } // shield cracks
      if (amt <= 0) { g.hurt = Math.max(g.hurt, 120); return false; }
    }
    g.hp -= amt; g.hurt = 500; g.hpShow = 2600;
    if (g.hp > 0) return false;
    g.hp = 0; g.dead = 2000; g.dizzy = 2800; g.armor = 0;   // knocked out for 2 seconds, never gone
    bleed(g.X[NECK], g.Y[NECK], 12, 0, -1); bleed(g.X[HIP], g.Y[HIP], 10, 0, -1);
    dmgText(g.X[HEAD], g.Y[HEAD] - 16, 'K.O.', '#ffffff'); shake = Math.max(shake, 6); freeze = Math.max(freeze, 150); burst(g.X[NECK], g.Y[NECK], '255,255,255', true);
    g.weapon = null;
    if (by && by !== g && by.hp > 0) { by.kills++; by.happy = 1800; by.aura = 4500; say(by, pick(['gg', 'ez', 'lol', 'got em', 'sit down', by.kills + ' - ' + g.kills]), 1500); }
    return true;
  }
  // A random weapon pops into his hand: when he has none, and now and then even when he does.
  function giveWeapon(g, swap) {
    let type = pick(DROPS);
    if (g.weapon && type === g.weapon.type) type = pick(DROPS);
    g.weapon = { type, ammo: WPN[type].ammo }; g.cool = 380; g.aim = g.dir > 0 ? 0 : Math.PI; g.armT = rnd(5500, 10000);
    const x = g.X[HR], y = g.Y[HR];
    spark(x, y, 14, ['255,255,255', '160,200,255', '255,236,150'], 2.6, 320); fxp.push({ ring: true, small: true, x, y, age: 0, life: 220, R: 22 });
    if (Math.random() < (swap ? 0.7 : 0.4)) say(g, pick({ pistol: ['pew pew', 'mine'], smg: ['brrrt', 'oh yes'], ak: ['rat-a-tat', 'ak time'], shotgun: ['boomstick', 'say hello'], grenade: ['uh oh', 'boom time'], rocket: ['RPG!', 'oh YES', 'big boom'], portal: ['now you see me', 'thinking with holes'], bow: ['robin hood', 'thwip'], katana: ['slice time', 'en garde'] }[type]), 900);
    g.think = Math.min(g.think, 200);
  }
  function wake(g) {                                 // comes round where he fell, back to full health
    g.hp = 100; g.dead = 0; g.weapon = null; g.sipCd = rnd(400, 1800); g.armT = rnd(300, 900); g.cool = 400; g.hpShow = 1200; g.aura = 3500;
    spark(g.X[HEAD], g.Y[HEAD] - 6, 16, ['255,255,255', '160,200,255'], 2.4, 380);
    say(g, pick(['ugh', 'round two', 'what hit me', "i'm up"]), 1100);
    getUp(g);
  }

  // ---------------------------------------------------------------- ragdoll
  function hit(g, i, sx, sy, v, now) {
    if (v < 4.2 || now - lastBlood < 140 || i === g.grab) return;
    lastBlood = now; g.hurt = 700;
    bleed(g.X[i], g.Y[i], v, sx, sy);
    if (v > 6.5) { g.dizzy = Math.max(g.dizzy, 2400); if (g.hp > 0 && Math.random() < 0.5) say(g, pick(['ow!', 'oof', 'ouch', 'ack!'])); hurtGuy(g, (v - 5) * 3, null); }
  }
  function collide(g, i, now, solid) {
    const rad = RAD[i], X = g.X, Y = g.Y, PX = g.PX, PY = g.PY;
    let x = X[i], y = Y[i];
    if (solid) for (let k = 0; k < rects.length; k++) {
      const r = rects[k];
      if (r.skip === g.id + 1) continue;
      const l = r.l - rad, t = r.t - rad, rr = r.r + rad, b = r.b + rad;
      if (x <= l || x >= rr || y <= t || y >= b) continue;
      const px = PX[i], py = PY[i], vx = x - px, vy = y - py;
      if (py <= t + 0.5) { hit(g, i, 0, -1, vy, now); y = t; PY[i] = y + vy * 0.2; PX[i] = x - vx * 0.5; }
      else if (py >= b - 0.5) { hit(g, i, 0, 1, -vy, now); y = b; PY[i] = y + vy * 0.2; }
      else if (px <= l + 0.5) { hit(g, i, -1, 0, vx, now); x = l; PX[i] = x + vx * 0.2; }
      else if (px >= rr - 0.5) { hit(g, i, 1, 0, -vx, now); x = rr; PX[i] = x + vx * 0.2; }
      else { letThrough(g, r, now); continue; }       // wedged inside it: it stops being solid for him and he drops through
      if (false) {
        const dl = x - l, dr = rr - x, dt = y - t, db = b - y, m = Math.min(dl, dr, dt, db), p = Math.min(m, 1.5);
        const ox = x, oy = y;
        if (m === dt) y -= p; else if (m === db) y += p; else if (m === dl) x -= p; else x += p;
        PX[i] += x - ox; PY[i] += y - oy;
      }
    }
    const vx = x - PX[i], vy = y - PY[i];
    if (y > floor.t - rad) { hit(g, i, 0, -1, vy, now); y = floor.t - rad; PY[i] = y + vy * 0.22; PX[i] = x - vx * 0.5; }
    if (y < TOP + rad) { y = TOP + rad; PY[i] = y + vy * 0.25; }
    if (x < rad + 2) { hit(g, i, 1, 0, -vx, now); x = rad + 2; PX[i] = x + vx * 0.3; }
    if (x > W - rad - 2) { hit(g, i, -1, 0, vx, now); x = W - rad - 2; PX[i] = x + vx * 0.3; }
    X[i] = x; Y[i] = y;
  }
  function letThrough(g, r, now) {
    r.skip = g.id + 1;
    if (!g.pass.some((p) => p.key === r.key && p.ki === r.ki)) g.pass.push({ key: r.key, ki: r.ki, until: now + 1400 });
    else for (const p of g.pass) if (p.key === r.key && p.ki === r.ki) p.until = now + 1400;
  }
  function soft(g, a, b, min, k) {
    const X = g.X, Y = g.Y, dx = X[b] - X[a], dy = Y[b] - Y[a], d = Math.hypot(dx, dy) || 0.001;
    if (d >= min) return;
    const df = (d - min) / d * k * 0.5;
    if (a !== g.grab) { X[a] += dx * df; Y[a] += dy * df; } if (b !== g.grab) { X[b] -= dx * df; Y[b] -= dy * df; }
  }
  function ragStep(g, now) {
    const X = g.X, Y = g.Y, PX = g.PX, PY = g.PY, gr = g.grab, solid = now > g.noRect;
    if (g.pass.length) {                              // labels he is currently falling through
      g.pass = g.pass.filter((p) => p.until > now);
      for (let k = 0; k < rects.length; k++) { const r = rects[k]; r.skip = 0; for (const p of g.pass) if (p.key === r.key && p.ki === r.ki) { r.skip = g.id + 1; break; } }
    } else for (let k = 0; k < rects.length; k++) rects[k].skip = 0;
    for (let i = 0; i < N; i++) {
      if (i === gr) continue;
      let vx = (X[i] - PX[i]) * DRAG, vy = (Y[i] - PY[i]) * DRAG;
      const sp = Math.hypot(vx, vy); if (sp > VMAX) { vx *= VMAX / sp; vy *= VMAX / sp; }
      PX[i] = X[i]; PY[i] = Y[i]; X[i] += vx; Y[i] += vy + GRAV;
    }
    if (gr >= 0) { PX[gr] = X[gr]; PY[gr] = Y[gr]; X[gr] += (mx - X[gr]) * 0.55; Y[gr] += (my - Y[gr]) * 0.55; } // held point follows the cursor
    for (let it = 0; it < 7; it++) {
      for (let s = 0; s < STICKS.length; s++) {
        const a = STICKS[s][0], b = STICKS[s][1], len = STICKS[s][2];
        const dx = X[b] - X[a], dy = Y[b] - Y[a], d = Math.hypot(dx, dy) || 0.001, df = (d - len) / d;
        const wa = a === gr ? 0 : b === gr ? 1 : IM[a] / (IM[a] + IM[b]), wb = 1 - wa;
        X[a] += dx * df * wa; Y[a] += dy * df * wa; X[b] -= dx * df * wb; Y[b] -= dy * df * wb;
      }
      // keep him from folding flat or bending joints backwards through himself
      soft(g, HEAD, HIP, 24, 0.6); soft(g, KL, KR, 5, 0.3); soft(g, HEAD, KL, 15, 0.3); soft(g, HEAD, KR, 15, 0.3);
      soft(g, NECK, HL, 7, 0.4); soft(g, NECK, HR, 7, 0.4); soft(g, HIP, FL, 9, 0.4); soft(g, HIP, FR, 9, 0.4);
      if (it % 2 === 1) for (let i = 0; i < N; i++) if (i !== gr) collide(g, i, now, solid);
    }
    if (solid) for (let s = 0; s < STICKS.length; s++) { // bone middles too, so a thin label can't slip between two joints
      const a = STICKS[s][0], b = STICKS[s][1], mxp = (X[a] + X[b]) / 2, myp = (Y[a] + Y[b]) / 2;
      const r = insideRect(mxp, myp);
      if (r && r.skip !== g.id + 1 && a !== gr && b !== gr) letThrough(g, r, now); // a bone straddles it, one end each side: let him through
    }
  }
  function nearestUnder(x, y, slack) {
    let best = floor;
    for (const r of rects) if (r.r - r.l >= 14 && x > r.l - 5 && x < r.r + 5 && r.t >= y - slack && r.t < best.t && r.t > TOP + 66) best = r;
    return best;
  }
  function getUp(g) {
    const best = nearestUnder(g.X[HIP], g.Y[HIP], 12);
    g.plat = best; g.bx = clamp(g.X[HIP], best.l + 4, best.r - 4); g.by = best.t;
    for (let i = 0; i < N; i++) { g.SX[i] = g.X[i]; g.SY[i] = g.Y[i]; }
    g.mode = 'up'; g.upT = 0;
  }

  // ---------------------------------------------------------------- moving around
  function startJump(g, x1, y1, then, high) {
    const dist = Math.hypot(x1 - g.bx, y1 - g.by);
    g.jump = { x0: g.bx, y0: g.by, x1, y1, T: high ? 900 : 290 + dist * 1.3, peak: Math.min(g.by, y1) - (high || 34 + dist * 0.22), then: then || null, high: !!high };
    if (Math.abs(x1 - g.bx) > 2) g.dir = x1 >= g.bx ? 1 : -1;
    setAct(g, 'crouch');
  }
  function startFly(g, q, x) {
    const ps = platforms();
    q = q || pick(ps.filter((p) => p !== g.plat && p.key !== 'floor' && p.t < H * 0.62).concat(ps.filter((p) => p !== g.plat))) || floor;
    g.flyTo = { q, x: clamp(x != null ? x : rnd(q.l + 8, q.r - 8), 10, W - 10) };
    g.wingWant = 1; g.fvx = 0; g.fvy = 0; setAct(g, 'fly');
  }
  const REACH_X = 430, REACH_UP = 340, REACH_DOWN = 620;   // how far one jump carries him
  const inReach = (x, y, q) => Math.abs(clamp(x, q.l + 6, q.r - 6) - x) <= REACH_X && q.t - y >= -REACH_UP && q.t - y <= REACH_DOWN;
  const sameP = (a, b) => !!a && !!b && a.key === b.key && a.ki === b.ki;
  function goTo(g, q, wantX, hops) {                   // jump, climb, hop across the labels, or as a last resort fly
    const gx = clamp(wantX != null ? wantX : g.bx, q.l + 6, q.r - 6), tx = clamp(g.bx, q.l + 6, q.r - 6), dy = q.t - g.by;
    g.walkAfter = wantX != null ? gx : null; g.route = null;
    if (!inReach(g.bx, g.by, q)) {
      // too far for one jump: find a stepping stone that gets him closer and carry on from there
      const here = Math.hypot(tx - g.bx, dy);
      let best = null, bd = here - 50;
      if ((hops || 0) < 6) for (const p of platforms()) {
        if (sameP(p, g.plat) || sameP(p, q) || !inReach(g.bx, g.by, p)) continue;
        const px = clamp(gx, p.l + 6, p.r - 6), d = Math.hypot(clamp(px, q.l + 6, q.r - 6) - px, q.t - p.t) + Math.random() * 40;
        if (d < bd) { bd = d; best = p; }
      }
      if (!best) return startFly(g, q, gx);
      g.route = { key: q.key, ki: q.ki, x: gx, hops: (hops || 0) + 1 };
      q = best; return hopTo(g, q, clamp(gx, q.l + 6, q.r - 6));
    }
    hopTo(g, q, gx);
  }
  function hopTo(g, q, gx) {
    const tx = clamp(g.bx, q.l + 6, q.r - 6), dy = q.t - g.by;
    if (dy < -170) {                                  // too high to land on: jump for the edge, hang, pull up
      const left = Math.abs(g.bx - q.l) < Math.abs(g.bx - q.r), ex = left ? q.l : q.r, side = left ? -1 : 1;
      if (ex + side * 6 < 8 || ex + side * 6 > W - 8) return startFly(g, q, gx);
      return startJump(g, ex + side * 5, q.t + 53, { ledge: q, ex, side });
    }
    const lx = Math.abs(gx - g.bx) < REACH_X ? gx : tx; // land where he wants to be when it is in reach
    startJump(g, lx, q.t, { land: q });
  }
  function decide(g) {
    if (sesh) return seshDecide(g);
    if (peace()) return chillDecide(g);
    const e = foe(g), ps = platforms();
    if (!g.plat) g.plat = nearestUnder(g.bx, g.by, 8);
    if (g.buildCd <= 0 && g.plat && e.hp > 0) {         // crank stairs up at him, or box up
      const r = Math.random();
      const de = e.X[HIP] >= g.bx ? 1 : -1;
      if (e.Y[HIP] < g.by - 70 && r < 0.75) { buildStairs(g, de); g.think = 420; return; }
      if (r < 0.3) { buildBox(g); g.think = 900; return; }
      if (r < 0.55) { const m = pickMat(); buildWall(g, de, m, 0); buildRoof(g, m, 90); g.buildT = 300; g.buildCd = rnd(700, 1400); g.editCd = 500; g.think = 800; return; }   // quick cover
      if (r < 0.7) { buildStairs(g, de); buildWall(g, -de, pickMat(), 300); g.think = 420; return; }                                                          // ramp rush
      g.buildCd = 300;
    }
    let q = null, x = null;
    g.rush = false;
    if (e.hp > 0 && e.plat && e.mode === 'alive' && Math.random() < (g.weapon ? 0.2 : 0.7)) { g.rush = true; q = e.plat; x = e.bx + (g.bx < e.bx ? -1 : 1) * rnd(14, 26); } // charge in, blade out
    if (g.rush && Math.random() < 0.65 && Math.hypot(x - g.bx, q.t - g.by) < 620) {   // flash step: a straight blur to his side
      g.dash = { x: clamp(x, q.l + 5, q.r - 5), y: q.t, key: q.key, ki: q.ki }; g.plat = null; g.route = null; g.walkAfter = null; setAct(g, 'dash');
      spark(g.bx, g.by - 4, 8, ['200,205,215', '255,255,255'], 2.4, 260); return;
    }
    if (!g.weapon) {                                  // unarmed: run for the nearest weapon
      let bd = 1e9, bp = null;
      for (const p of picks) if (p.rest && p.plat) { const d = Math.hypot(p.x - g.bx, p.y - g.by); if (d < bd) { bd = d; bp = p; } }
      if (bp) { q = bp.plat; x = bp.x; }
      else if (e.hp > 0 && e.plat && e.mode === 'alive' && Math.random() < 0.6) { q = e.plat; x = e.bx + rnd(-14, 14); } // nothing to grab: go punch him
    }
    if (!q && g.weapon && g.weapon.type === 'katana' && e.hp > 0 && e.plat && e.mode === 'alive') { q = e.plat; x = e.bx + rnd(-10, 10); } // blade: close the distance
    if (!q && g.plat && Math.random() < 0.2) {         // run up the side of the window, then wall-jump off it
      const side = g.bx < W / 2 ? (Math.random() < 0.75 ? -1 : 1) : (Math.random() < 0.75 ? 1 : -1), wx = side < 0 ? 3 : W - 3;
      if (Math.abs(wx - g.bx) < REACH_X && g.by > TOP + 190) { startJump(g, wx - side * 7, clamp(g.by - rnd(20, 150), TOP + 150, floor.t - 10), { wall: { x: wx, side, left: rnd(90, 320) } }); return; }
    }
    if (!q && g.weapon && g.plat && e.hp > 0 && !blocked(g.X[NECK], g.Y[NECK], e.X[NECK], e.Y[NECK])) {   // has the shot: keep moving while he takes it
      const r = Math.random();
      if (r < 0.4) { const tx = clamp(g.bx + (Math.random() < 0.5 ? -1 : 1) * rnd(28, 80), g.plat.l + 5, g.plat.r - 5); if (Math.abs(tx - g.bx) > 12) { g.walkTo = tx; g.dir = tx > g.bx ? 1 : -1; setAct(g, 'walk'); return; } } // strafe, firing
      else if (r < 0.62) { startJump(g, clamp(g.bx + rnd(-90, 90), g.plat.l + 5, g.plat.r - 5), g.by, { land: g.plat }, rnd(120, 230)); return; }                                                    // jump shot
    }
    if (!q && g.weapon && g.plat && Math.random() < 0.14) { startJump(g, clamp(g.bx + rnd(-60, 60), g.plat.l + 5, g.plat.r - 5), g.by, { land: g.plat }, rnd(110, 210)); return; } // evasive leap
    if (!q) {                                         // armed (or nothing better): keep moving, favour spots with a clear shot
      let bs = -1e9;
      for (let k = 0; k < 7; k++) {
        const c = pick(ps), cx = rnd(c.l + 6, c.r - 6);
        let s = Math.random() * 60;
        if (c.key === (g.plat && g.plat.key) && c.ki === g.plat.ki) s -= 50;
        if (c.key === 'floor') s -= 25;
        if (inReach(g.bx, g.by, c)) s += 35;         // a single jump away beats a long trip
        if (e.hp > 0) { const d = Math.hypot(cx - e.X[NECK], c.t - 40 - e.Y[NECK]); s -= Math.abs(d - 230) * 0.25; if (!blocked(cx, c.t - 42, e.X[NECK], e.Y[NECK])) s += 70; }
        if (s > bs) { bs = s; q = c; x = cx; }
      }
    }
    if (!q) { g.think = 400; return; }
    if (g.plat && q.key === g.plat.key && q.ki === g.plat.ki) { g.walkTo = clamp(x, q.l + 5, q.r - 5); if (Math.abs(g.walkTo - g.bx) > 4) { g.dir = g.walkTo > g.bx ? 1 : -1; setAct(g, 'walk'); } else g.think = rnd(200, 600); }
    else goTo(g, q, x);
  }
  function arrive(g) {
    if (g.route && g.plat) { const rt = g.route; g.route = null; const q = rt.key === 'floor' ? floor : rects.find((r) => r.key === rt.key && r.ki === rt.ki); if (q && !sameP(q, g.plat)) { goTo(g, q, rt.x, rt.hops); return; } }
    if (g.walkAfter != null && g.plat) { const x = clamp(g.walkAfter, g.plat.l + 5, g.plat.r - 5); g.walkAfter = null; if (Math.abs(x - g.bx) > 6) { g.walkTo = x; g.dir = x > g.bx ? 1 : -1; setAct(g, 'walk'); return; } }
    setAct(g, 'idle');
    const e = foe(g), los = e.hp > 0 && !blocked(g.X[NECK], g.Y[NECK], e.X[NECK], e.Y[NECK]);
    g.think = g.rush ? 30 : g.weapon && los ? rnd(120, 420) : rnd(20, 90);   // hold a good firing spot, leave a bad one at once
  }

  // ---------------------------------------------------------------- fighting
  function fire(g, w, now) {
    const sp = WPN[w.type], c = Math.cos(g.aim), s = Math.sin(g.aim), hx = g.X[HR] + c * sp.len, hy = g.Y[HR] + s * sp.len;
    for (let k = 0; k < sp.n; k++) {
      const a = g.aim + rnd(-sp.spread, sp.spread), b = { x: hx, y: hy, ox: hx, oy: hy, vx: Math.cos(a) * sp.sp, vy: Math.sin(a) * sp.sp, own: g, dmg: sp.dmg, knock: sp.knock, rag: sp.rag, life: 900, kind: 'bullet' };
      if (w.type === 'rocket') { b.kind = 'rocket'; b.life = 3200; }
      if (w.type === 'bow') { b.kind = 'arrow'; b.life = 2600; }
      bullets.push(b);
    }
    w.ammo--; g.cool = sp.cool * rnd(0.6, 0.9);
    if (w.type === 'pistol' || w.type === 'smg' || w.type === 'ak') {   // fires in bursts: a rattle, a beat, another rattle
      if (g.burstN > 0) { g.burstN--; g.cool = sp.cool * 0.42; } else { g.burstN = 2 + (Math.random() * 5 | 0); g.cool = sp.cool * rnd(1.8, 3); }
      fxp.push({ x: hx, y: hy, vx: c * 9, vy: s * 9, age: 0, life: 90, col: '255,240,170', s: 1, g: 0, streak: true });
    }
    g.flash = w.type === 'bow' ? 0 : 70; g.aim -= g.dir * (w.type === 'rocket' ? 0.3 : 0.12);
    if (w.type === 'rocket') { puff(g.X[HR] - c * 12, g.Y[HR] - s * 12, 6, 1.6, 2); shake = Math.max(shake, 3); }
    else if (w.type !== 'bow') {
      spark(hx, hy, 3, ['255,240,170', '255,190,70'], 1.6, 160);
      fxp.push({ x: g.X[HR], y: g.Y[HR], vx: -g.dir * rnd(0.6, 1.6), vy: -rnd(1.2, 2.4), age: 0, life: 520, col: '242,201,76', s: 1, g: 0.16 }); // spent shell
    }
    if ((w.type === 'shotgun' || w.type === 'rocket') && g.mode === 'alive' && g.plat) g.bx = clamp(g.bx - g.dir * 4, g.plat.l + 4, g.plat.r - 4);
  }
  function lob(g, e) {
    const x = g.X[HR], y = g.Y[HR] - 4, dx = e.X[HIP] - x, dy = e.Y[HIP] - y, t = clamp(Math.hypot(dx, dy) / 5.5, 36, 76);
    nades.push({ x, y, vx: dx / t + rnd(-0.3, 0.3), vy: dy / t - 0.5 * 0.14 * t, fuse: 1500 + rnd(-150, 250), rot: 0, own: g });
  }
  function throwSigil(g, e) {
    const x = g.X[HR], y = g.Y[HR] - 6, dx = e.X[NECK] - x, dy = e.Y[NECK] - y, d = Math.hypot(dx, dy) || 1, kind = pick(SIGILS);
    sigils.push({ x, y, vx: dx / d * 4.2, vy: dy / d * 4.2 - 1.2, own: g, kind, col: SIGIL_COL[kind], age: 0, life: 2600 });
    fxp.push({ ring: true, small: true, col: SIGIL_COL[kind], x, y, age: 0, life: 260, R: 20 });
    spark(x, y, 6, [SIGIL_COL[kind], '255,255,255'], 2, 260);
  }
  function plantFlag(g) {
    for (let i = flags.length - 1; i >= 0; i--) if (flags[i].own === g) flags[i].life = Math.min(flags[i].life, 400);   // one banner each: the old one folds
    flags.push({ own: g, key: g.plat.key, ki: g.plat.ki, dx: g.bx - g.plat.l, dir: g.bx + g.dir * 26 > W - 4 ? -1 : g.bx + g.dir * 26 < 4 ? 1 : g.dir, glyph: g.id ? 'compass' : 'eye', cloth: g.id ? '#1d3f8a' : '#8a1626', age: 0, life: 12000, pulse: 1200 });
    spark(g.bx, g.by, 10, ['253,185,30', '255,255,255'], 2.4, 380); g.buildT = Math.max(g.buildT, 260);
  }
  const flagRect = (fl) => (fl.key === 'floor' ? floor : rects.find((r) => r.key === fl.key && r.ki === fl.ki));
  function castSpell(g) {
    const e = foe(g), ex = e.X[HIP], top = e.Y[HEAD];
    spark(g.X[HEAD], g.Y[HEAD] - 16, 14, [g.rgb, '253,185,30', '255,255,255'], 3, 420); shake = Math.max(shake, 2);
    if (g.castKind === 'rain') {                        // sigils fall out of the air over him
      for (let k = 0; k < 4; k++) { const kind = pick(SIGILS); sigils.push({ x: clamp(ex + rnd(-46, 46), 8, W - 8), y: Math.max(TOP + 6, top - rnd(150, 210)), vx: 0, vy: 2.4, own: g, kind, col: SIGIL_COL[kind], age: 0, life: 2400, delay: k * 170 }); }
    } else if (g.castKind === 'orbs') {                 // three leave his hands in a fan and hunt
      for (let k = -1; k <= 1; k++) { const kind = pick(SIGILS), a = Math.atan2(e.Y[NECK] - g.Y[NECK], e.X[NECK] - g.X[NECK]) + k * 0.75; sigils.push({ x: g.X[HEAD], y: g.Y[HEAD] - 14, vx: Math.cos(a) * 4, vy: Math.sin(a) * 4 - 1, own: g, kind, col: SIGIL_COL[kind], age: 0, life: 2800 }); }
    } else {                                            // a circle opens under him, then a pillar of light comes down on it
      const q = e.plat || nearestUnder(ex, e.Y[HIP], 12);
      rites.push({ own: g, x: ex, y: q ? q.t : e.Y[FL], t: 0, at: 620, col: g.rgb });
    }
  }
  function updateCult(dt, f) {
    for (const g of guys) if (g.castT > 0) {
      g.castT -= dt;
      if (g.mode !== 'alive' || g.hp <= 0) { g.castT = 0; continue; }       // knocked out of it: the spell is lost
      if (fxp.length < 540 && Math.random() < 0.5) { const a = Math.random() * 6.283; fxp.push({ x: g.bx + Math.cos(a) * 20, y: g.by - 2 + Math.sin(a) * 3, vx: -Math.cos(a) * 0.5, vy: -rnd(0.8, 1.8), age: 0, life: rnd(260, 520), col: Math.random() < 0.4 ? '253,185,30' : g.rgb, s: 1, g: -0.02 }); }
      if (g.castT <= 0) castSpell(g);
    }
    for (let i = rites.length - 1; i >= 0; i--) {
      const rt = rites[i]; const was = rt.t; rt.t += dt;
      if (was < rt.at && rt.t >= rt.at) {
        const e = foe(rt.own);
        fxp.push({ beam: true, x: rt.x, y: rt.y, age: 0, life: 360 }); fxp.push({ ring: true, small: true, col: rt.col, x: rt.x, y: rt.y - 6, age: 0, life: 320, R: 44 });
        spark(rt.x, rt.y - 4, 18, [rt.col, '253,185,30', '255,255,255'], 4, 460); shake = Math.max(shake, 5);
        if (e.hp > 0 && e.hidden <= 0 && Math.abs(e.X[HIP] - rt.x) < 24 && e.Y[HIP] < rt.y + 12 && e.Y[HIP] > rt.y - 90) { const died = hurtGuy(e, 20, rt.own); if (e.mode !== 'rag' && (died || Math.random() < 0.7)) toRag(e, rnd(-2, 2), -4.5); }
      }
      if (rt.t > rt.at + 380) rites.splice(i, 1);
    }
    for (let i = sigils.length - 1; i >= 0; i--) {
      const sg = sigils[i], e = foe(sg.own);
      if (sg.delay > 0) { sg.delay -= dt; continue; }
      sg.age += dt; sg.life -= dt;
      const tx = e.X[NECK], ty = (e.Y[NECK] + e.Y[HIP]) / 2, dx = tx - sg.x, dy = ty - sg.y, d = Math.hypot(dx, dy) || 1;
      if (e.hp > 0 && e.hidden <= 0) { sg.vx += dx / d * 0.16 * f; sg.vy += dy / d * 0.16 * f; }            // it bends toward him
      const v = Math.hypot(sg.vx, sg.vy) || 1, cap = 5.2; if (v > cap) { sg.vx *= cap / v; sg.vy *= cap / v; }
      sg.x += sg.vx * f; sg.y += sg.vy * f;
      if (fxp.length < 540 && Math.random() < 0.6) fxp.push({ x: sg.x + rnd(-3, 3), y: sg.y + rnd(-3, 3), vx: rnd(-0.3, 0.3), vy: rnd(-0.3, 0.3), age: 0, life: rnd(200, 420), col: Math.random() < 0.3 ? '255,255,255' : sg.col, s: 1, g: 0 });
      let gone = sg.life <= 0 || sg.x < -30 || sg.x > W + 30 || sg.y < -30 || sg.y > H + 30;
      if (!gone && e.hp > 0 && e.hidden <= 0 && d < 13) {
        const ux = sg.vx / v, uy = sg.vy / v, died = hurtGuy(e, 13, sg.own);
        burst(sg.x, sg.y, sg.col, true); fxp.push({ ring: true, small: true, col: sg.col, x: sg.x, y: sg.y, age: 0, life: 300, R: 34 }); shake = Math.max(shake, 2);
        if (e.mode !== 'rag' && (died || Math.random() < 0.45)) toRag(e, ux * 4, uy * 4 - 1.4);
        gone = true;
      }
      if (gone) { spark(sg.x, sg.y, 12, [sg.col, '255,255,255'], 3, 380); sigils.splice(i, 1); }
    }
    for (let i = flags.length - 1; i >= 0; i--) {
      const fl = flags[i], r = flagRect(fl);
      fl.age += dt; fl.life -= dt;
      if (!r || fl.life <= 0) { flags.splice(i, 1); continue; }
      fl.x = clamp(r.l + fl.dx, r.l + 2, r.r - 2); fl.y = r.t;
      if (fxp.length < 540 && Math.random() < 0.12) fxp.push({ x: fl.x + rnd(-20, 20), y: fl.y - 1, vx: 0, vy: -rnd(0.3, 0.9), age: 0, life: rnd(500, 900), col: Math.random() < 0.25 ? '255,255,255' : '253,185,30', s: 1, g: -0.004 });
      fl.pulse -= dt;
      if (fl.pulse <= 0) {                               // the circle hums: the other side is stung if he stands in it
        fl.pulse = 2200;
        fxp.push({ ring: true, small: true, col: '253,185,30', x: fl.x, y: fl.y - 6, age: 0, life: 320, R: 46 });
        const e = foe(fl.own);
        if (e.hp > 0 && e.hidden <= 0 && Math.hypot(e.X[HIP] - fl.x, e.Y[HIP] - (fl.y - 14)) < 50) { hurtGuy(e, 5, fl.own); spark(e.X[NECK], e.Y[NECK], 8, ['253,185,30', '255,255,255'], 2.6, 300); }
      }
    }
  }
  function drawFlag(fl, now) {
    if (fl.x == null) return;
    const cx = cell(fl.x), cy = cell(fl.y), k = Math.min(1, fl.age / 280), hgt = Math.round(19 * k), glyph = SIGIL[fl.glyph];
    ctx.globalAlpha = fl.life < 400 ? Math.max(0, fl.life / 400) : 1;
    for (let q = 0; q < 20; q++) {                      // ritual circle on the ground, turning
      const a = q * 0.314 + now * 0.0016; ctx.fillStyle = q % 5 ? 'rgba(253,185,30,.6)' : '#fff';
      pbox(cx + Math.round(Math.cos(a) * 12), cy + Math.round(Math.sin(a) * 2), 1, 1);
    }
    for (let q = 0; q < 3; q++) { const a = q * 2.094 - now * 0.0022; ctx.fillStyle = 'rgba(181,123,255,.8)'; pbox(cx + Math.round(Math.cos(a) * 7), cy + Math.round(Math.sin(a) * 1), 1, 1); }
    ctx.fillStyle = '#000'; pbox(cx - 1, cy - hgt - 1, 3, hgt + 1);
    ctx.fillStyle = '#c8d0dc'; pbox(cx, cy - hgt, 1, hgt);
    ctx.fillStyle = '#fdb91e'; pbox(cx - 1, cy - hgt - 2, 3, 2);
    if (k >= 1) {
      const col = (i) => cx + fl.dir * (2 + i), top = (i) => cy - hgt + 1 + Math.round(Math.sin(now * 0.006 + i * 0.7) * (i / 8) * 1.5), tall = (i) => (i === 3 || i === 5 ? 9 : i === 4 ? 8 : 10);   // swallow-tail hem
      ctx.fillStyle = '#000'; for (let i = 0; i < 9; i++) pbox(col(i) - 1, top(i) - 1, 3, tall(i) + 2);
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle = fl.cloth; pbox(col(i), top(i), 1, tall(i));
        ctx.fillStyle = '#fdb91e'; pbox(col(i), top(i), 1, 1); pbox(col(i), top(i) + tall(i) - 1, 1, 1);
        if (i >= 1 && i <= 7) for (let j = 0; j < glyph.length; j++) { const ch = glyph[j][fl.dir > 0 ? i - 1 : 7 - i]; if (ch && ch !== '.') { ctx.fillStyle = SPR_COL[ch]; pbox(col(i), top(i) + 2 + j, 1, 1); } }
      }
    }
    ctx.globalAlpha = 1;
  }
  function drawCast(g, now) {                           // the circle he stands in while casting, and the sign over his head
    const cx = cell(g.bx), cy = cell(g.by), k = 1 - g.castT / 850;
    for (let q = 0; q < 16; q++) { const a = q * 0.3927 + now * 0.006; ctx.fillStyle = q % 4 ? `rgba(${g.rgb},.85)` : '#fff'; pbox(cx + Math.round(Math.cos(a) * 11), cy + Math.round(Math.sin(a) * 2), 1, 1); }
    for (let q = 0; q < 8; q++) { const a = q * 0.785 - now * 0.008; ctx.fillStyle = 'rgba(253,185,30,.9)'; pbox(cx + Math.round(Math.cos(a) * 6), cy + Math.round(Math.sin(a) * 1), 1, 1); }
    const kind = g.castKind === 'pillar' ? 'eye' : g.castKind === 'rain' ? 'star' : 'compass', rows = SIGIL[kind], y = g.Y[HEAD] - 16 - k * 8;
    ctx.fillStyle = `rgba(${SIGIL_COL[kind]},${0.2 + 0.25 * k})`; pdisc(g.X[HEAD], y - 6, 5 + Math.round(k * 3));
    sprite(rows, g.X[HEAD], y, false);
  }
  function drawRite(rt, now) {                          // where the pillar will land: a circle that tightens
    if (rt.t >= rt.at) return;
    const cx = cell(rt.x), cy = cell(rt.y), k = rt.t / rt.at, R = 14 - k * 6;
    for (let q = 0; q < 18; q++) { const a = q * 0.349 + now * 0.01; ctx.fillStyle = q % 3 ? `rgba(${rt.col},.9)` : '#fff'; pbox(cx + Math.round(Math.cos(a) * R), cy + Math.round(Math.sin(a) * R * 0.2), 1, 1); }
    if (((now / 70) | 0) % 2) { ctx.fillStyle = 'rgba(253,185,30,.8)'; pbox(cx, cy - 2 - Math.round(k * 30), 1, Math.round(k * 30)); }
  }
  function drawSigil(sg, now) {
    if (sg.delay > 0) return;
    const rows = SIGIL[sg.kind], bob = Math.sin(sg.age * 0.02) * 1.5, fl = ((sg.age / 130) | 0) % 2;
    ctx.fillStyle = `rgba(${sg.col},.22)`; pdisc(sg.x, sg.y + bob, 6 + fl);
    ctx.fillStyle = `rgba(${sg.col},.35)`; pdisc(sg.x, sg.y + bob, 4);
    sprite(rows, sg.x, sg.y + bob + rows.length * C / 2, !!fl);
  }
  function combat(g, o, now, dt, f) {
    g.cool -= dt;
    const e = foe(g), a = g.act;
    g.aimOn = false;
    if (e.hp <= 0) return;
    const sx = g.X[NECK], sy = g.Y[NECK], ex = e.X[NECK], ey = (e.Y[NECK] + e.Y[HIP]) / 2, dx = ex - sx, dy = ey - sy, dist = Math.hypot(dx, dy);
    if (a === 'idle' || a === 'land') g.dir = dx >= 0 ? 1 : -1;
    if (a === 'hang' || a === 'climb' || a === 'crouch' || a === 'shake' || a === 'cheer' || a === 'wall' || a === 'portal' || a === 'dash' || a === 'beam' || a === 'flurry' || a === 'sip') return;
    if (g.castT > 0) {                                // mid-spell: both arms up, rooted to the spot
      const wb = Math.sin(now * 0.03) * 0.18;
      o.aL = 2.85 + wb; o.aR = 2.85 - wb; o.bL = o.bR = 0.15; o.handL = o.handR = null; o.tilt = -g.dir * 0.12; o.crouch = 0.08;
      g.think = Math.max(g.think, 200);
      return;
    }
    if (g.buildCd <= 0 && g.hurt > 380 && g.plat && (a === 'idle' || a === 'walk' || a === 'land')) {   // just got shot: throw a wall up
      if (Math.random() < 0.85) { const m = pickMat(); buildWall(g, dx >= 0 ? 1 : -1, m, 0); if (Math.random() < 0.45) buildRoof(g, m, 90); g.buildT = 280; g.buildCd = rnd(700, 1500); g.editCd = 500; if (a === 'idle') g.think = Math.max(g.think, 700); } else g.buildCd = 400;
    }
    if (g.editCd <= 0 && g.plat && (a === 'idle' || a === 'walk' || a === 'land')) { if (tryEdit(g, e, dx, dy)) { g.buildT = 440; g.editCd = rnd(700, 1500); g.cool = Math.max(g.cool, 420); } else g.editCd = 300; }
    if (g.buildT > 0) o.handL = [sx + g.dir * 15, sy - 8 + Math.sin(g.buildT * 0.05) * 5];
    const w = g.weapon, kat = !!w && w.type === 'katana', busy = a !== 'idle' && a !== 'walk' && a !== 'land' && a !== 'jump';
    // everyone carries grenades: one goes over every few seconds, whatever else he is holding
    g.nadeCd -= dt;
    if (g.nadeCd <= 0 && !busy && dist > 125 && dist < 480) {
      g.dir = dx >= 0 ? 1 : -1; lob(g, e); g.nadeCd = rnd(1500, 3400); g.throwT = 260;
      if (Math.random() < 0.3) say(g, pick(['catch!', 'nade!', 'heads up', 'present for you']), 800);
    }
    // the lodge: a sigil thrown across the room now and then, and a banner planted where he stands
    g.sigCd -= dt;
    if (g.sigCd <= 0 && !busy && dist > 90 && dist < 560) { g.dir = dx >= 0 ? 1 : -1; throwSigil(g, e); g.sigCd = rnd(2600, 5200); g.throwT = 260; }
    g.castCd -= dt;
    if (g.castCd <= 0 && !busy && g.plat && (a === 'idle' || a === 'land') && dist > 70 && dist < 620) {
      g.castCd = rnd(6500, 11000); g.castT = 850; g.castKind = pick(['rain', 'pillar', 'orbs', 'pillar', 'rain']); g.dir = dx >= 0 ? 1 : -1;
      fxp.push({ ring: true, small: true, col: g.rgb, x: g.bx, y: g.by - 4, age: 0, life: 300, R: 26 });
    }
    g.flagCd -= dt;
    if (g.flagCd <= 0 && g.plat && g.plat.key !== 'build' && (a === 'idle' || a === 'walk' || a === 'land')) { plantFlag(g); g.flagCd = rnd(9000, 16000); }
    // blade work: the katana, a drawn sword when he charges in, or when he has nothing else
    if ((kat || g.rush || !w) && dist < 50 && g.cool <= 0 && !busy) { doSlash(g, e, kat ? 30 : 19, dx); if (kat) w.ammo--; g.rush = false; g.think = Math.min(g.think, 250); }
    if (w && !kat && w.type === 'grenade') {
      if (g.throwT > 0) { const k = g.throwT / 260; o.aR = 3 - k * 1.6; o.bR = 0.4; } else { o.aR = 0.9; o.bR = 1.2; }
      if (g.cool <= 0 && dist > 125 && dist < 470) { g.dir = dx >= 0 ? 1 : -1; lob(g, e); w.ammo--; g.cool = rnd(1100, 1700); g.throwT = 260; }
    } else if (w && !kat) {
      const want = Math.atan2(dy - (w.type === 'bow' ? 0.025 * Math.pow(dist / 10.5, 2) : 0), dx); // arrows drop: aim over him
      let da = want - g.aim; while (da > Math.PI) da -= 6.283; while (da < -Math.PI) da += 6.283;
      g.aim += da * Math.min(1, 0.36 * f); g.aimOn = true;
      const c = Math.cos(g.aim), s = Math.sin(g.aim), sp = WPN[w.type];
      o.handR = [sx + c * 17, sy + s * 17 + 2];
      if (sp.two) o.handL = [sx + c * 11, sy + s * 11 + 4];
      if (g.cool <= 0 && dist < 640 && Math.abs(da) < 0.35) {
        // a clear shot always; through cover now and then, to keep his head down (never a rocket into a wall)
        if (w.type === 'portal') { if (dist > 100 && e.mode === 'alive' && e.plat && (a === 'idle' || a === 'walk' || a === 'land')) { openPortal(g, e); w.ammo--; g.cool = 2300; g.flash = 90; } else g.cool = 180; }
        else if (!blocked(sx, sy - 2, ex, ey) || (w.type !== 'rocket' && Math.random() < 0.3)) fire(g, w, now); else g.cool = 160;
      }
    }
    if (w && w.type !== 'grenade' && g.throwT > 0) { const k = g.throwT / 260; o.handL = null; o.aL = 3 - k * 1.6; o.bL = 0.4; } // free arm lobs the grenade
    if (g.swingT > 0 || kat || !w) {                  // sword arm: held high, then cut down through him
      const sw = g.swingT > 0 ? 1 - g.swingT / 220 : -1;
      o.handR = null; if (g.swingT > 0) o.handL = null; g.aimOn = g.swingT > 0 ? false : g.aimOn;
      o.aR = sw < 0 ? 2.3 : 2.9 - sw * 2.5; o.bR = 0.25;
      if (g.swingT > 0) o.lean = (o.lean || 0) + g.dir * 0.25 * sw;
    }
    if (!w) return;
    if (w.ammo <= 0) { g.weapon = null; g.armT = rnd(600, 2400); g.think = Math.min(g.think, 150); }
  }
  const BLADE = { steel: ['255,255,255', '#eef2fa'], fire: ['255,150,50', '#ffb347'], ice: ['127,216,255', '#7fd8ff'], volt: ['255,230,102', '#ffe066'] };
  function doSlash(g, e, dmg, dx) {
    g.cool = 290; g.swingT = 220; g.dir = dx >= 0 ? 1 : -1; g.blade = pick(['steel', 'steel', 'fire', 'ice', 'volt']);
    const col = BLADE[g.blade][0], ex = e.X[NECK], ey = (e.Y[NECK] + e.Y[HIP]) / 2;
    if (e.swingT > 50 && e.hp > 0) {                  // both blades meet: sparks, both thrown back, nobody hurt
      const mxp = (g.X[NECK] + ex) / 2, myp = (g.Y[NECK] + ey) / 2;
      burst(mxp, myp, '255,240,170', true); spark(mxp, myp, 30, ['255,255,255', '255,240,170', '255,190,70'], 5, 420); fxp.push({ ring: true, small: true, col: '255,255,255', x: mxp, y: myp, age: 0, life: 260, R: 60 });
      dmgText(mxp, myp - 26, 'CLASH', '#ffe066'); shake = Math.max(shake, 7); freeze = Math.max(freeze, 130);
      if (g.mode !== 'rag') toRag(g, -g.dir * 5, -3.2); if (e.mode !== 'rag') toRag(e, g.dir * 5, -3.2);
      return;
    }
    burst(ex, ey, col); freeze = Math.max(freeze, 55);
    if (g.blade !== 'steel' || Math.random() < 0.5) bullets.push({ kind: 'wave', col, x: g.X[NECK] + g.dir * 20, y: g.Y[NECK] + 8, ox: 0, oy: 0, vx: g.dir * 9.5, vy: 0, own: g, dmg: 13, knock: 3.2, rag: 1, life: 520 }); // the cut flies on as a crescent
    fxp.push({ slash: true, col, x: g.X[NECK] + g.dir * 14, y: g.Y[NECK] + 6, dir: g.dir, age: 0, life: 260 });
    spark(ex, ey, 12, [col, '255,255,255'], 3.2, 320); shake = Math.max(shake, 2.5);
    if (g.blade === 'fire') { for (let k = 0; k < 10; k++) fxp.push({ x: ex + rnd(-8, 8), y: ey + rnd(-10, 12), vx: rnd(-0.5, 0.5), vy: -rnd(0.8, 2.2), age: 0, life: rnd(300, 600), col: pick(['255,236,150', '255,170,50', '240,90,30']), s: k % 3 ? 1 : 2, g: -0.03 }); puff(ex, ey, 3, 1, 2); dmg += 5; }
    else if (g.blade === 'ice') { spark(ex, ey, 10, ['200,240,255', '127,216,255'], 2.2, 600); e.cool = Math.max(e.cool, 900); }
    else if (g.blade === 'volt') { const pts = [[ex, ey - 30]]; for (let k = 1; k < 5; k++) pts.push([ex + rnd(-10, 10), ey - 30 + k * 12]); fxp.push({ bolt: true, pts, age: 0, life: 200 }); e.dizzy = Math.max(e.dizzy, 1800); dmg += 3; }
    bleed(ex, ey, 9, g.dir, -0.6); dmgText(ex, e.Y[HEAD] - 12, dmg);
    const died = hurtGuy(e, dmg, g);
    if (e.mode !== 'rag') toRag(e, g.dir * (died ? 8 : 5.5), -3.4); else { for (let i = 0; i < N; i++) e.PX[i] -= g.dir * 4 / SUB; e.restN = 0; }
  }
  function explode(n, R) {
    R = R || 100;
    shake = Math.max(shake, 9); freeze = Math.max(freeze, 70); burst(n.x, n.y, '255,220,140', true);
    puff(n.x, n.y, 12, 2.2, 3); spark(n.x, n.y, 14, ['60,56,54', '90,86,84'], 4.5, 900);
    spark(n.x, n.y, 46, ['255,255,255', '255,236,150', '255,170,50', '240,90,30', '120,110,105'], 6.5, 620);
    fxp.push({ ring: true, x: n.x, y: n.y, age: 0, life: 260, R });
    for (const g of guys) {
      let dmin = 1e9;
      for (let i = 0; i < N; i++) dmin = Math.min(dmin, Math.hypot(g.X[i] - n.x, g.Y[i] - n.y));
      if (dmin >= R) continue;
      const amt = 78 * (1 - dmin / R) + 6; dmgText(g.X[HEAD], g.Y[HEAD] - 12, amt, '#ffb347');
      hurtGuy(g, amt, n.own);
      if (g.mode !== 'rag') toRag(g, 0, 0);
      for (let i = 0; i < N; i++) {
        const dx = g.X[i] - n.x, dy = g.Y[i] - n.y, d = Math.hypot(dx, dy) || 1, k = Math.max(0, 1 - d / (R * 1.3)) * 14;
        g.PX[i] -= (dx / d) * k / SUB; g.PY[i] -= ((dy / d) * k + 1.5) / SUB;
      }
      bleed(g.X[NECK], g.Y[NECK], 6, 0, -1);
    }
    for (const pc of builds.slice()) { const d = Math.hypot(clamp(n.x, pc.l, pc.r) - n.x, clamp(n.y, pc.t, pc.b) - n.y); if (d < R) damageBuild(pc, 150 * (1 - d / R) + 25); }
    for (const p of picks) { const d = Math.hypot(p.x - n.x, p.y - n.y); if (d < R) { p.rest = false; p.plat = null; p.vy = -4 * (1 - d / R) - 1; } }
  }
  function updateWorld(dt, f, now) {
    updateBuilds(dt);
    if (!sesh && guys.length > 1 && !held && stickMode !== 'fight') {
      if ((breakIn -= dt) <= 0) { breakIn = 60000; startSesh(guys[Math.random() < 0.5 ? 0 : 1]); }
    }
    fog = Math.max(0, fog - dt * (sesh ? 0.000012 : 0.00007));
    updateCult(dt, f);
    if (sesh) { updateSesh(dt, now); nextEvent = Math.max(nextEvent, 4000); }
    else if (peace()) { nextEvent = Math.max(nextEvent, 4000); if (bullets.length || nades.length || sigils.length) { bullets = []; nades = []; sigils = []; rites = []; } }
    nextEvent -= dt;
    if (nextEvent <= 0) {                             // every so often something happens to everyone
      nextEvent = rnd(6000, 11000);
      const ev = Math.random();
      if (ev < 0.22) { for (const g of guys) if (g.hp > 0) { g.aura = 6000; g.skCd = 0; g.nadeCd = 0; g.cool = 0; fxp.push({ ring: true, small: true, col: g.rgb, x: g.X[NECK], y: g.Y[NECK], age: 0, life: 420, R: 70 }); burst(g.X[NECK], g.Y[NECK], g.rgb, true); } shake = Math.max(shake, 5); } // frenzy
      else if (false) { for (const g of guys) if (g.hp > 0 && g.mode === 'alive' && g.plat) { const e = foe(g); buildStairs(g, e.X[HIP] >= g.bx ? 1 : -1); const m = pickMat(); buildWall(g, e.X[HIP] >= g.bx ? -1 : 1, m, 200); buildRoof(g, m, 300); } }                // build battle
      else if (false) { { const ps = platforms();   /* bomb rain removed */ for (let k = 0; k < 5; k++) { const q = pick(ps), x = clamp(rnd(q.l, q.r), 20, W - 20), y = q.t - 6; nades.push({ x, y, vx: rnd(-1.5, 1.5), vy: -rnd(1, 3), fuse: 1500 + k * 260, rot: 0, own: null }); fxp.push({ ring: true, small: true, x, y, age: 0, life: 220, R: 18 }); } } for (const g of guys) if (g.hp > 0) say(g, pick(['bombs!', 'uh oh', 'oh no']), 1100); }
      else if (ev < 0.6) for (const g of guys) if (g.hp > 0) giveWeapon(g, true);   // everyone's weapon is swapped for a new one
    }
    for (let i = stuck.length - 1; i >= 0; i--) if ((stuck[i].life -= dt) <= 0) stuck.splice(i, 1);
    for (let i = picks.length - 1; i >= 0; i--) {
      const p = picks[i];
      if (!p.rest) {
        p.vy = Math.min(5, p.vy + 0.14 * f); const py = p.y; p.y += p.vy * f;
        let land = p.y >= floor.t - 5 ? floor : null;
        if (!land && p.vy > 0) for (const r of rects) if (p.x > r.l && p.x < r.r && py <= r.t - 4 && p.y >= r.t - 5) { land = r; break; }
        if (land) { p.y = land.t - 5; p.rest = true; p.plat = land; p.vy = 0; }
      }
      for (const g of guys) if (g.mode === 'alive' && g.hp > 0 && !g.weapon && Math.hypot(p.x - g.bx, p.y - (g.by - 14)) < 24) {
        g.weapon = { type: p.type, ammo: p.ammo }; g.cool = 350; g.aim = g.dir > 0 ? 0 : Math.PI; picks.splice(i, 1);
        if (Math.random() < 0.5) say(g, pick({ pistol: ['pew pew', 'mine'], smg: ['brrrt', 'oh yes'], shotgun: ['boomstick', 'say hello'], grenade: ['uh oh', 'boom time'], rocket: ['RPG!', 'oh YES', 'big boom'], portal: ['now you see me', 'thinking with holes'], bow: ['robin hood', 'thwip'], katana: ['slice time', 'en garde'] }[g.weapon.type]), 900);
        g.think = Math.min(g.think, 200); break;
      }
    }
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.life -= dt; b.ox = b.x; b.oy = b.y;
      let gone = b.life <= 0;
      if (b.kind === 'rocket') {                      // speeds up as it goes, trailing smoke and fire
        const v = Math.hypot(b.vx, b.vy) || 1, nv = Math.min(11.5, v * Math.pow(1.035, f)); b.vx *= nv / v; b.vy *= nv / v;
        if (fxp.length < 540) { fxp.push({ puff: true, x: b.x - b.vx, y: b.y - b.vy, vx: rnd(-0.3, 0.3), vy: rnd(-0.4, 0.1), g: -0.01, age: 0, life: rnd(350, 650), r: rnd(1, 2.2) }); fxp.push({ x: b.x - b.vx, y: b.y - b.vy, vx: -b.vx * 0.2 + rnd(-0.6, 0.6), vy: -b.vy * 0.2 + rnd(-0.6, 0.6), age: 0, life: 180, col: pick(['255,236,150', '255,170,50']), s: 1, g: 0 }); }
        if (gone) { explode({ x: b.x, y: b.y, own: b.own }, 88); }
      } else if (b.kind === 'arrow') b.vy += 0.05 * f;
      for (let s = 0; s < 3 && !gone; s++) {
        b.x += b.vx * f / 3; b.y += b.vy * f / 3;
        const hr = b.kind !== 'wave' ? insideRect(b.x, b.y) : null;
        if (b.x < 0 || b.x > W || b.y < TOP || b.y > floor.t || hr) {
          if (hr && hr.key === 'build') damageBuild(hr, (b.dmg || 10) * (b.kind === 'arrow' ? 1.5 : 1));
          if (b.kind === 'rocket') explode({ x: b.x, y: b.y, own: b.own }, 88);
          else if (b.kind === 'arrow') { const v = Math.hypot(b.vx, b.vy) || 1; stuck.push({ x: b.x, y: b.y, c: b.vx / v, s: b.vy / v, life: 3200 }); spark(b.x, b.y, 3, ['220,200,170'], 1.2, 160); }
          else spark(b.x, b.y, 5, ['255,240,170', '255,200,90', '200,200,200'], 2, 220);
          gone = true; break;
        }
        for (const g of guys) {
          if (g === b.own) continue;
          let hi = -1;
          for (let k = 0; k < N; k++) if (Math.hypot(g.X[k] - b.x, g.Y[k] - b.y) < RAD[k] + (b.kind === 'wave' ? 13 : 3)) { hi = k; break; }
          if (hi < 0 && Math.hypot((g.X[NECK] + g.X[HIP]) / 2 - b.x, (g.Y[NECK] + g.Y[HIP]) / 2 - b.y) < 6) hi = HIP;
          if (hi < 0) continue;
          if (b.kind === 'rocket') { explode({ x: b.x, y: b.y, own: b.own }, 88); gone = true; break; }
          const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp, amt = hi === HEAD ? b.dmg * 1.6 : b.dmg;
          bleed(b.x, b.y, 2 + b.dmg / 4, ux, uy - 0.3); spark(b.x, b.y, 3, ['255,255,255'], 1.6, 140); burst(b.x, b.y, b.col);
          dmgText(g.X[HEAD], g.Y[HEAD] - 12, amt, hi === HEAD ? '#ffd65a' : '#ff6b78');
          const died = hurtGuy(g, amt, b.own);
          if (g.mode !== 'rag') {
            if (died || Math.random() < b.rag) toRag(g, ux * b.knock * 1.6, uy * b.knock - 1.2);
            else if (g.mode === 'alive' && g.plat && (g.act === 'idle' || g.act === 'walk')) { g.bx = clamp(g.bx + ux * 2.5, g.plat.l + 4, g.plat.r - 4); if (Math.random() < 0.55) { setAct(g, 'idle'); g.think = 0; } } // hit: get moving
          } else { for (let k = 0; k < N; k++) { const wgt = k === hi ? 1.6 : 0.5; g.PX[k] -= ux * b.knock * wgt / SUB; g.PY[k] -= uy * b.knock * wgt / SUB; } g.restN = 0; }
          gone = true; break;
        }
      }
      if (gone) { bullets[i] = bullets[bullets.length - 1]; bullets.pop(); }
    }
    for (let i = nades.length - 1; i >= 0; i--) {
      const n = nades[i];
      n.fuse -= dt; n.rot += n.vx * 0.2 * f;
      for (let s = 0; s < 2; s++) {
        n.vy += 0.07 * f; const px = n.x, py = n.y; n.x += n.vx * f / 2; n.y += n.vy * f / 2;
        const r = insideRect(n.x, n.y);
        if (r) { if (py <= r.t) { n.y = r.t; n.vy *= -0.42; n.vx *= 0.72; } else if (py >= r.b) { n.y = r.b; n.vy *= -0.42; } else { n.x = px; n.vx *= -0.5; } }
        if (n.y > floor.t - 2) { n.y = floor.t - 2; n.vy *= -0.42; n.vx *= 0.72; }
        if (n.x < 3 || n.x > W - 3) { n.x = clamp(n.x, 3, W - 3); n.vx *= -0.5; }
        if (n.y < TOP) { n.y = TOP; n.vy = Math.abs(n.vy) * 0.4; }
      }
      if (n.fuse < 900 && !n.warned) { n.warned = true; for (const g of guys) if (g.mode === 'alive' && g.plat && (g.act === 'idle' || g.act === 'walk') && Math.hypot(g.bx - n.x, g.by - 20 - n.y) < 110) { const away = g.bx >= n.x ? 1 : -1, ps = platforms().filter((p) => !sameP(p, g.plat) && inReach(g.bx, g.by, p) && (clamp(g.bx, p.l, p.r) - n.x) * away > 60); if (ps.length) { goTo(g, pick(ps)); if (Math.random() < 0.5) say(g, pick(['nope', 'run!', 'aah']), 700); } } }
      if (n.fuse <= 0) { explode(n); nades.splice(i, 1); }
    }
    for (let i = fxp.length - 1; i >= 0; i--) {
      const p = fxp[i];
      p.age += dt;
      if (p.age >= p.life) { fxp[i] = fxp[fxp.length - 1]; fxp.pop(); continue; }
      if (!p.ring && !p.slash && !p.beam && !p.bolt && !p.chain && !p.portal && !p.burst && !p.sring) { p.vy += p.g * f; p.vx *= Math.pow(0.96, f); p.vy *= Math.pow(0.96, f); p.x += p.vx * f; p.y += p.vy * f; }
    }
    for (let i = blood.length - 1; i >= 0; i--) {     // blood flies, sticks where it lands, runs a little, fades away
      const p = blood[i];
      if (!p.stuck) {
        p.vy += 0.18 * f; p.x += p.vx * f; p.y += p.vy * f;
        if (p.y > floor.t - 1 || p.x < 2 || p.x > W - 2 || insideRect(p.x, p.y)) { p.stuck = true; p.max = rnd(2200, 4600); p.y = Math.min(p.y, floor.t); }
      } else { p.life += dt; if (p.drip) { p.y += p.drip * f; p.drip *= Math.pow(0.985, f); } if (p.life > p.max) { blood[i] = blood[blood.length - 1]; blood.pop(); } }
    }
    shake = Math.max(0, shake - 0.5 * f);
  }

  function teleport(g, x, q) {
    g.bx = x; g.by = q.t; g.plat = q; g.jump = null; g.hang = null; g.wallc = null; g.flyTo = null; g.route = null; g.walkAfter = null; g.wingWant = 0;
    pose(g, { fx: g.bx, fy: g.by });
    for (let i = 0; i < N; i++) { g.X[i] = g.PX[i] = g.TX[i]; g.Y[i] = g.PY[i] = g.TY[i]; }
    setAct(g, 'idle'); g.think = 150;
  }
  // Portal gun: one hole opens in front of him, the other beside his opponent; he dives through and comes out swinging.
  function openPortal(g, e) {
    const q = e.plat, side = Math.random() < 0.5 ? -1 : 1, x = clamp(e.bx + side * 26, q.l + 5, q.r - 5);
    const ax = g.bx + g.dir * 16, ay = g.by - 28;
    fxp.push({ portal: true, col: '181,123,255', x: ax, y: ay, age: 0, life: 900 });
    fxp.push({ portal: true, col: '61,220,138', x, y: q.t - 28, age: 0, life: 1150 });
    g.portal = { ax, x, key: q.key, ki: q.ki, t: q.t, done: false };
    setAct(g, 'portal');
  }
  function useSkill(g, dt) {
    g.skCd -= dt * 2.5;
    const e = foe(g), a = g.act;
    if (g.skCd > 0 || !g.skill || e.hp <= 0 || (a !== 'idle' && a !== 'walk' && a !== 'land')) return;
    const sx = g.X[NECK], sy = g.Y[NECK], ex = e.X[NECK], ey = e.Y[HIP], dx = ex - sx, dy = ey - sy, dist = Math.hypot(dx, dy) || 1;
    let used = true;
    switch (g.skill) {
      case 'blink': {                                 // vanish and reappear right behind him
        if (dist < 90 || e.mode !== 'alive' || !e.plat) return;
        const q = e.plat, x = clamp(e.bx - e.dir * 24, q.l + 5, q.r - 5);
        spark(sx, sy, 22, ['181,123,255', '255,255,255', '120,80,220'], 3, 380); fxp.push({ ring: true, small: true, col: '181,123,255', x: sx, y: sy + 10, age: 0, life: 260, R: 30 });
        teleport(g, x, q); g.dir = e.bx >= g.bx ? 1 : -1;
        spark(g.bx, g.by - 30, 22, ['181,123,255', '255,255,255', '120,80,220'], 3, 380); fxp.push({ ring: true, small: true, col: '181,123,255', x: g.bx, y: g.by - 26, age: 0, life: 260, R: 30 });
        g.skCd = rnd(5500, 8000); break;
      }
      case 'hook': {                                  // chain out, drag him in
        if (dist < 80 || dist > 380 || blocked(sx, sy, ex, ey)) return;
        fxp.push({ chain: true, x0: g.X[HR], y0: g.Y[HR], x1: ex, y1: ey, age: 0, life: 340 });
        dmgText(ex, e.Y[HEAD] - 12, 14); bleed(ex, ey, 4, -dx / dist, -0.5);
        hurtGuy(e, 14, g);
        if (e.mode !== 'rag') toRag(e, 0, 0);
        const v = Math.min(13, 5 + dist * 0.03);
        for (let i = 0; i < N; i++) { e.PX[i] = e.X[i] + (dx / dist) * v / SUB; e.PY[i] = e.Y[i] + ((dy / dist) * v + 2.2) / SUB; }
        g.skCd = rnd(5500, 8000); break;
      }
      case 'bolt': {                                  // forked lightning from the hand
        if (dist > 440 || blocked(sx, sy, ex, ey)) return;
        const pts = [[g.X[HR], g.Y[HR]]], n = Math.max(4, (dist / 26) | 0);
        for (let k = 1; k < n; k++) pts.push([g.X[HR] + (ex - g.X[HR]) * k / n + rnd(-9, 9), g.Y[HR] + (ey - g.Y[HR]) * k / n + rnd(-9, 9)]);
        pts.push([ex, ey]);
        fxp.push({ bolt: true, pts, age: 0, life: 240 });
        spark(ex, ey, 14, ['255,255,255', '255,240,140', '140,190,255'], 3.4, 300); shake = Math.max(shake, 3);
        dmgText(ex, e.Y[HEAD] - 12, 22, '#ffe066');
        const died = hurtGuy(e, 22, g); e.dizzy = Math.max(e.dizzy, 2200);
        if (e.mode !== 'rag') toRag(e, (dx / dist) * (died ? 5 : 2.5), -2.4);
        g.skCd = rnd(5000, 7500); break;
      }
      case 'shield':                                  // a barrier that eats most damage for a while
        if (g.shield > 0 || (g.hp > 75 && !e.weapon)) return;
        g.shield = 4200; spark(sx, sy + 10, 16, ['120,170,255', '220,235,255'], 2.6, 320); g.skCd = rnd(8500, 12000); break;
      case 'heal':                                    // patches himself up when he is hurting
        if (g.hp > 60) return;
        g.hp = Math.min(100, g.hp + 40); g.hpShow = 2400; dmgText(g.X[HEAD], g.Y[HEAD] - 12, '+40', '#3ddc8a');
        for (let k = 0; k < 12; k++) fxp.push({ x: sx + rnd(-12, 12), y: sy + rnd(-6, 26), vx: 0, vy: -rnd(0.6, 1.6), age: 0, life: rnd(400, 800), col: '61,220,138', s: k % 3 ? 1 : 2, g: -0.01 });
        g.skCd = rnd(8500, 12000); break;
      case 'stomp': {                                 // slams the ground, launches anyone close
        if (dist > 130 || !g.plat) return;
        fxp.push({ ring: true, small: true, col: '255,179,71', x: g.bx, y: g.by - 2, age: 0, life: 320, R: 120 });
        spark(g.bx, g.by, 20, ['255,179,71', '255,236,150', '200,200,200'], 4, 420); shake = Math.max(shake, 6);
        dmgText(ex, e.Y[HEAD] - 12, 16, '#ffb347');
        const died = hurtGuy(e, 16, g);
        if (e.mode !== 'rag') toRag(e, (dx >= 0 ? 1 : -1) * (died ? 6 : 4), -7);
        else for (let i = 0; i < N; i++) { e.PX[i] -= (dx >= 0 ? 4 : -4) / SUB; e.PY[i] += 7 / SUB; }
        g.skCd = rnd(5000, 7500); break;
      }
      case 'beam':
        if (dist > 620 || dist < 60) return;
        g.beam = { ang: Math.atan2(dy, dx), on: false, hx: sx, hy: sy }; g.dir = dx >= 0 ? 1 : -1; setAct(g, 'beam'); g.skCd = rnd(6000, 9000); break;
      case 'flurry':
        if (dist > 54 || !g.plat) return;
        g.flN = 0; g.dir = dx >= 0 ? 1 : -1; setAct(g, 'flurry'); g.skCd = rnd(5000, 8000); break;
      default: used = false;
    }
    if (used) { g.skShow = 1300; if (Math.random() < 0.45) say(g, pick({ blink: ['behind you', 'peekaboo'], hook: ['get over here', 'come here'], bolt: ['zap!', 'shocking'], shield: ['can\'t touch this', 'blocked'], heal: ['much better', 'yum'], stomp: ['SLAM', 'boom'], beam: ['HAAAA', 'full power'], flurry: ['ora ora', 'take this'] }[g.skill]), 900); }
  }

  // ---------------------------------------------------------------- alive
  function alive(g, dt, f, now) {
    g.actT += dt;
    const o = { fx: g.bx, fy: g.by, bob: Math.sin(now * 0.004 + g.id * 2) * 0.6, dir: g.dir };
    switch (g.act) {
      case 'idle':
        g.think -= dt;
        o.crouch = g.weapon ? 0.12 : 0;
        if (g.sipCd <= 0 && g.hp > 0) {
          const e2 = foe(g), far = e2.hp <= 0 || Math.hypot(e2.X[NECK] - g.X[NECK], e2.Y[NECK] - g.Y[NECK]) > 150;
          if (far && startSip(g)) break; else if (!far) g.sipCd = 400;
        }
        if (g.think <= 0) decide(g);
        break;
      case 'walk': {
        const sp = 3.1 * f;
        if (!g.plat || Math.abs(g.walkTo - g.bx) <= sp) { if (g.plat) g.bx = g.walkTo; arrive(g); break; }
        g.bx += g.dir * sp; g.walkPh += 0.42 * f;
        const p1 = g.walkPh, p2 = g.walkPh + Math.PI;  // stance: foot slides back on the ground; swing: lifts and reaches forward
        o.offL = g.dir * Math.cos(p1) * 8; o.liftL = Math.max(0, -Math.sin(p1)) * 7;
        o.offR = g.dir * Math.cos(p2) * 8; o.liftR = Math.max(0, -Math.sin(p2)) * 7;
        o.aL = Math.cos(p2) * 0.8; o.aR = Math.cos(p1) * 0.8; o.bL = o.bR = 0.9;
        o.lean = g.dir * 0.24; o.bob = -Math.abs(Math.sin(p1)) * 1.8 + 1; o.crouch = 0.1;
        break;
      }
      case 'crouch': {
        const k = Math.min(1, g.actT / (g.jump && g.jump.high ? 190 : 85));
        o.crouch = k * 0.75; o.aL = o.aR = -0.5 * k; o.bL = o.bR = 0.6; o.lean = g.dir * 0.2 * k;
        if (k >= 1) { g.plat = null; setAct(g, 'jump'); }
        break;
      }
      case 'jump': {
        const j = g.jump;
        if (!j) { setAct(g, 'idle'); break; }
        const k = Math.min(1, g.actT / j.T), c = 2 * j.peak - (j.y0 + j.y1) / 2;
        g.bx = j.x0 + (j.x1 - j.x0) * k;
        g.by = (1 - k) * (1 - k) * j.y0 + 2 * (1 - k) * k * c + k * k * j.y1;
        const up = k < 0.5;
        o.fx = g.bx; o.fy = g.by; o.bob = 0;
        o.liftL = up ? 9 : 2; o.liftR = up ? 4 : 6; o.offL = g.dir * (up ? 5 : -4); o.offR = g.dir * (up ? -3 : 6);
        if (j.then && j.then.ledge) { o.aL = o.aR = 2.8; o.bL = o.bR = 0.2; }
        else if (j.high) { o.aL = o.aR = 2.7; o.bL = o.bR = 0.2; o.torso = Math.sin(k * Math.PI * 2) * 0.3; }
        else { o.aL = up ? 2.1 : 1.1; o.aR = up ? 1.5 : 0.6; o.bL = o.bR = 0.5; o.lean = g.dir * (up ? 0.3 : 0.12); }
        if (k >= 1) {
          const th = j.then; g.jump = null;
          if (th && th.wall) { g.wallc = th.wall; g.plat = null; g.dir = th.wall.side; setAct(g, 'wall'); }
          else if (th && th.ledge) { g.hang = { q: th.ledge, ex: th.ex, side: th.side, x: g.bx, top: th.ledge.t, wait: rnd(140, 420) }; g.plat = th.ledge; g.dir = -th.side; setAct(g, 'hang'); }
          else { g.plat = th && th.land ? th.land : nearestUnder(g.bx, g.by, 8); g.by = g.plat.t; setAct(g, 'land'); spark(g.bx, g.by, 5, ['200,205,215'], 1.7, 260); }
        }
        break;
      }
      case 'hang': case 'climb': {
        const h = g.hang;
        if (!h) { setAct(g, 'idle'); break; }
        const hx = h.ex - h.side * 3;
        let k = 0;
        if (g.act === 'hang') { if (g.actT > h.wait) setAct(g, 'climb'); g.bx = h.x + Math.sin(now * 0.006) * 2; g.by = h.top + 53; }
        else {
          k = Math.min(1, g.actT / 560); const e = k * k * (3 - 2 * k);
          g.bx = h.x + (h.ex - h.side * 12 - h.x) * Math.max(0, (e - 0.45) / 0.55);
          g.by = h.top + 53 * (1 - Math.min(1, e / 0.75));
        }
        o.fx = g.bx; o.fy = g.by; o.bob = 0; o.dir = -h.side;
        if (k < 0.7) { o.handL = [hx - 3, h.top + 1]; o.handR = [hx + 3, h.top + 1]; }
        const sw = Math.sin(now * 0.006) * 3 * (1 - k);
        o.liftL = k > 0.2 && k < 0.8 ? 10 : 0; o.liftR = k > 0.35 && k < 0.9 ? 6 : 0; o.offL = sw - h.side * 2; o.offR = sw + h.side * 3;
        o.crouch = k > 0.6 ? (1 - k) * 2 : 0;
        if (k >= 1) { g.by = h.top; g.hang = null; arrive(g); }
        break;
      }
      case 'wall': {                                  // scrambling up the wall hand over hand
        const wl = g.wallc;
        if (!wl) { setAct(g, 'idle'); break; }
        const sp = 2.4 * f; g.by -= sp; wl.left -= sp; g.walkPh += 0.3 * f;
        g.bx = wl.x - wl.side * 7;
        const s1 = Math.sin(g.walkPh), wx = wl.x - wl.side;
        o.fx = g.bx; o.fy = g.by; o.bob = 0; o.dir = wl.side; o.hipY = g.by - 21 + Math.abs(s1) * 2;
        o.handL = [wx, g.by - 53 + s1 * 7]; o.handR = [wx, g.by - 46 - s1 * 7];
        o.footL = [wx, g.by - 5 + s1 * 6]; o.footR = [wx, g.by + 2 - s1 * 6];
        if (Math.random() < 0.25 * f) fxp.push({ x: wx, y: g.by, vx: -wl.side * rnd(0.3, 1.2), vy: rnd(0, 1), age: 0, life: 260, col: '200,205,215', s: 1, g: 0.1 });
        if (wl.left <= 0 || g.by < TOP + 110) {       // kick off the wall toward a label
          g.wallc = null;
          const ps = platforms().filter((p) => p.key !== 'floor' && inReach(g.bx, g.by, p)), q = ps.length ? pick(ps) : floor;
          hopTo(g, q, clamp(rnd(q.l + 6, q.r - 6), 8, W - 8)); g.actT = 999; g.dir = -wl.side;
        }
        break;
      }
      case 'dash': {
        const d = g.dash;
        if (!d) { setAct(g, 'idle'); break; }
        const dx = d.x - g.bx, dy = d.y - g.by, dist = Math.hypot(dx, dy) || 1, sp = 16 * f;
        if (Math.abs(dx) > 2) g.dir = dx > 0 ? 1 : -1;
        if (dist <= sp) {
          const q = d.key === 'floor' ? floor : (rects.find((r) => r.key === d.key && r.ki === d.ki) || nearestUnder(d.x, d.y, 12));
          g.bx = clamp(d.x, q.l + 5, q.r - 5); g.by = q.t; g.plat = q; g.dash = null; g.rush = true; g.cool = 0; setAct(g, 'land');
          spark(g.bx, g.by, 8, ['200,205,215', '255,255,255'], 2.6, 300); break;
        }
        g.bx += (dx / dist) * sp; g.by += (dy / dist) * sp;
        o.fx = g.bx; o.fy = g.by; o.bob = 0; o.lean = g.dir * 0.75; o.aR = -1.3; o.bR = 0.2; o.aL = -0.9; o.bL = 0.3; o.offL = -g.dir * 9; o.offR = -g.dir * 2; o.liftL = 5; o.liftR = 1;
        break;
      }
      case 'beam': {                                  // gathers energy between his hands, then lets it all go
        const bm = g.beam, e = foe(g);
        if (!bm) { setAct(g, 'idle'); break; }
        const sx = g.X[NECK], sy = g.Y[NECK] + 5;
        if (g.actT < 430) {
          bm.ang = Math.atan2((e.Y[NECK] + e.Y[HIP]) / 2 - sy, e.X[NECK] - sx); g.dir = Math.cos(bm.ang) >= 0 ? 1 : -1;
          o.handR = [sx - g.dir * 7, sy + 5]; o.handL = [sx - g.dir * 9, sy + 8]; o.crouch = 0.35; o.lean = -g.dir * 0.12;
          bm.hx = sx - g.dir * 8; bm.hy = sy + 6;
          if (fxp.length < 540) { const a = Math.random() * 6.283, r = rnd(18, 40); fxp.push({ x: bm.hx + Math.cos(a) * r, y: bm.hy + Math.sin(a) * r, vx: -Math.cos(a) * r / 9, vy: -Math.sin(a) * r / 9, age: 0, life: 150, col: Math.random() < 0.5 ? g.rgb : '255,255,255', s: 1, g: 0, keep: true }); }
        } else if (g.actT < 1180) {
          const c = Math.cos(bm.ang), s = Math.sin(bm.ang);
          o.handR = [sx + c * 16, sy + s * 16]; o.handL = [sx + c * 14, sy + s * 14 + 3]; o.lean = -g.dir * 0.18; o.crouch = 0.2;
          bm.on = true; bm.hx = sx + c * 18; bm.hy = sy + s * 18; shake = Math.max(shake, 2.5);
          let hitp = false;
          for (const i of [HEAD, NECK, HIP, KL, KR]) { const px = e.X[i] - bm.hx, py = e.Y[i] - bm.hy, t = px * c + py * s; if (t > 0 && Math.abs(px * s - py * c) < 15) { hitp = true; break; } }
          if (hitp && e.hp > 0) {
            hurtGuy(e, 0.05 * dt, g);
            if (e.mode !== 'rag') toRag(e, c * 4, s * 4 - 1); else { for (let i = 0; i < N; i++) { e.PX[i] -= c * 1.1 / SUB; e.PY[i] -= s * 1.1 / SUB; } e.restN = 0; }
            if (fxp.length < 540) spark(e.X[NECK], e.Y[NECK], 2, [g.rgb, '255,255,255'], 3.5, 220);
          }
        } else { g.beam = null; arrive(g); }
        break;
      }
      case 'flurry': {                                // a blur of fists, then one that sends him skyward
        const e = foe(g), sx = g.X[NECK], sy = g.Y[NECK], n = Math.floor(g.actT / 75), alt = n % 2, near = Math.hypot(e.X[NECK] - sx, e.Y[NECK] - sy) < 85;
        o.lean = g.dir * 0.3; o.handR = [sx + g.dir * (alt ? 21 : 9), sy + 1 + alt * 5]; o.handL = [sx + g.dir * (alt ? 9 : 21), sy + 7 - alt * 5]; o.crouch = 0.15;
        if (n > g.flN) {
          g.flN = n;
          if (near && e.hp > 0 && n <= 8) {
            const hx = e.X[NECK] + rnd(-6, 6), hy = e.Y[NECK] + rnd(-10, 16);
            burst(hx, hy, g.rgb); spark(hx, hy, 4, ['255,255,255', g.rgb], 2.4, 180); freeze = Math.max(freeze, 22);
            if (n < 8) { hurtGuy(e, 4, g); if (e.mode !== 'rag') toRag(e, g.dir * 0.6, -0.8); else for (let i = 0; i < N; i++) { e.PX[i] = e.X[i] - g.dir * 0.5 / SUB; e.PY[i] = e.Y[i] + 0.9 / SUB; } e.restN = 0; }
            else {
              hurtGuy(e, 10, g); dmgText(e.X[HEAD], e.Y[HEAD] - 14, 'x8', '#ffe066'); burst(hx, hy, '255,240,170', true); shake = Math.max(shake, 7); freeze = Math.max(freeze, 110);
              if (e.mode !== 'rag') toRag(e, g.dir * 3.5, -10); else for (let i = 0; i < N; i++) { e.PX[i] = e.X[i] - g.dir * 3.5 / SUB; e.PY[i] = e.Y[i] + 10 / SUB; }
            }
          }
        }
        if (g.actT > 700) arrive(g);
        break;
      }
      case 'portal': {                                // runs into the near hole, drops out of the far one
        const pt = g.portal;
        if (!pt) { setAct(g, 'idle'); break; }
        g.bx += (pt.ax - g.bx) * Math.min(1, 0.12 * f); o.fx = g.bx; o.lean = g.dir * 0.35; o.aL = o.aR = 1.4; o.crouch = 0.2;
        if (g.actT > 230) g.hidden = 150;
        if (g.actT > 330) {
          const q = pt.key === 'floor' ? floor : (rects.find((r) => r.key === pt.key && r.ki === pt.ki) || nearestUnder(pt.x, pt.t, 12)), e = foe(g);
          g.portal = null;
          teleport(g, clamp(pt.x, q.l + 5, q.r - 5), q);
          g.hidden = 110; g.dir = e.X[HIP] >= g.bx ? 1 : -1; g.rush = true; g.cool = 0; g.think = 500;
          spark(g.bx, g.by - 28, 16, ['61,220,138', '255,255,255'], 3, 320);
          return;
        }
        break;
      }
      case 'sip': {                                   // bottle up, head back, glug
        const sp = g.sip;
        if (!sp) { arrive(g); break; }
        const k = Math.min(1, g.actT / sp.ms), def = SIPS[sp.kind], hx = g.X[HEAD], hy = g.Y[HEAD];
        o.lean = -g.dir * 0.16 * Math.min(1, k * 4); o.crouch = sp.kind === 'big' ? 0.22 : 0.08;
        o.handR = [hx + g.dir * 7, hy + 4 - Math.min(1, k * 5) * 3]; o.aL = -0.3; o.bL = 0.5;
        if (Math.random() < 0.12 && fxp.length < 540) spill(hx + g.dir * 5, hy + 5, sp.col, 1);   // a little always gets away
        if (sp.spill && !sp.spilled && k > 0.45) { sp.spilled = true; spill(hx + g.dir * 7, hy + 2, sp.col, 20); g.hurt = Math.max(g.hurt, 260); } // fumbles it down his front
        if (k >= 1) {
          const mul = sp.spilled ? 0.4 : 1;
          if (def.hp) { g.hp = Math.min(100, g.hp + def.hp * mul); dmgText(hx, hy - 16, '+' + Math.round(def.hp * mul), '#c58bff'); }
          else { const was = g.armor; g.armor = Math.max(g.armor, Math.min(def.cap, g.armor + def.armor * mul)); dmgText(hx, hy - 16, '+' + Math.round(g.armor - was), '#6ec8ff'); g.armHit = 420; }
          fxp.push({ ring: true, small: true, col: sp.col, x: g.X[NECK], y: g.Y[NECK] + 8, age: 0, life: 320, R: 34 });
          for (let q = 0; q < 12 && fxp.length < 560; q++) fxp.push({ x: g.X[HIP] + rnd(-10, 10), y: g.Y[HIP] + rnd(-6, 20), vx: rnd(-0.2, 0.2), vy: -rnd(1.2, 2.8), age: 0, life: rnd(300, 600), col: Math.random() < 0.7 ? sp.col : '255,255,255', s: 1, g: -0.02 });
          fxp.push({ x: o.handR[0], y: o.handR[1], vx: -g.dir * rnd(1.5, 3), vy: -rnd(2, 3.5), age: 0, life: 900, col: '200,215,230', s: 2, g: 0.16 });   // empty tossed over the shoulder
          g.sip = null; g.sipCd = sp.kind === 'small' && g.armor < 50 ? rnd(300, 900) : rnd(4500, 10000); g.happy = Math.max(g.happy, 500);
          arrive(g);
        }
        break;
      }
      case 'land': {
        const k = Math.min(1, g.actT / 105);
        o.crouch = 0.6 * (1 - k); o.aL = -0.6 * (1 - k); o.aR = 0.8 * (1 - k);
        if (k >= 1) { if (g.afterFall) setAct(g, 'shake'); else arrive(g); }
        break;
      }
      case 'shake':                                   // gets his bearings after a page change, then flies back up
        o.tilt = Math.sin(g.actT * 0.03) * 0.4 * Math.max(0, 1 - g.actT / 600); o.aR = 2.6; o.bR = 1.8;
        if (g.actT > 700) { g.afterFall = false; startFly(g); }
        break;
      case 'fly': {
        const ft = g.flyTo;
        if (!ft) { setAct(g, 'idle'); break; }
        if (!ft.q) { ft.q = pick(platforms()); ft.x = clamp(rnd(ft.q.l + 8, ft.q.r - 8), 10, W - 10); }
        o.aL = 0.7; o.aR = 1.0; o.bL = o.bR = 0.7;
        if (g.actT < 320) { o.crouch = Math.min(0.6, g.actT / 320); if (g.plat) g.by = g.plat.t; break; } // wings unfold first
        g.plat = null;
        const ty = ft.q.t, gx = ft.x - g.bx, far = Math.abs(gx) > 24;
        const gy = (far ? ty - 40 : ty) - g.by, gd = Math.hypot(gx, gy) || 1, want = Math.min(5, gd * 0.08 + 0.6);
        g.fvx += ((gx / gd) * want - g.fvx) * 0.08 * f; g.fvy += ((gy / gd) * want - g.fvy) * 0.08 * f;
        g.bx = clamp(g.bx + g.fvx * f, 10, W - 10); g.by = clamp(g.by + g.fvy * f + Math.sin(now * 0.02) * 0.3, TOP + 66, floor.t);
        if (Math.abs(g.fvx) > 0.6) g.dir = g.fvx > 0 ? 1 : -1;
        o.fx = g.bx; o.fy = g.by; o.bob = 0;
        o.lean = clamp(g.fvx * 0.1, -0.5, 0.5); o.offL = -g.fvx * 2 - g.dir * 2; o.offR = -g.fvx * 2 + g.dir * 2; o.liftL = 3 + Math.sin(now * 0.012) * 2; o.liftR = 1 - Math.sin(now * 0.012) * 2;
        if (!far && Math.abs(ty - g.by) < 3.5) { g.plat = ft.q; g.by = ty; g.flyTo = null; g.wingWant = 0; setAct(g, 'land'); }
        break;
      }
      case 'cheer': {
        const hop = Math.abs(Math.sin(g.actT * 0.013)) * 9;
        o.fy = g.by - hop; o.aL = 2.8 + Math.sin(g.actT * 0.03) * 0.25; o.aR = 2.8 - Math.sin(g.actT * 0.03) * 0.25; o.bL = o.bR = 0.1;
        if (g.actT > 1500) arrive(g);
        break;
      }
    }
    if (g.mode !== 'alive') return;
    if (sesh) seshAct(g, o, now, dt); else if (peace()) chillAct(g, o, now, dt); else combat(g, o, now, dt, f);
    pose(g, o);
    if (!sesh && !peace()) useSkill(g, dt);
    if (g.mode !== 'alive') return;
    // a fast swipe of the cursor through him knocks him flying
    if (now - mAt < 300 && Math.hypot(mvx, mvy) > 24) {
      for (const i of [HEAD, NECK, HIP]) if (Math.hypot(mx - g.X[i], my - g.Y[i]) < 16) { say(g, pick(['hey!', 'woah', 'rude'])); toRag(g, mvx * 0.45, mvy * 0.45 - 1); return; }
    }
    const k = g.act === 'jump' || g.act === 'fly' ? 0.62 : 0.45;
    for (let i = 0; i < N; i++) { g.PX[i] = g.X[i]; g.PY[i] = g.Y[i]; g.X[i] += (g.TX[i] - g.X[i]) * k; g.Y[i] += (g.TY[i] - g.Y[i]) * k; }
  }
  // A cape of six verlet nodes pinned at the neck: it trails behind him, sags when he stops, and a wind keeps it alive.
  function capeStep(g, f, now) {
    const ax = g.X[NECK], ay = g.Y[NECK] + 2, n = 6;
    let c = g.cape;
    if (!c || Math.hypot(c.x[1] - ax, c.y[1] - ay) > 90) { c = g.cape = { x: new Float32Array(n), y: new Float32Array(n), px: new Float32Array(n), py: new Float32Array(n) }; for (let i = 0; i < n; i++) { c.x[i] = c.px[i] = ax; c.y[i] = c.py[i] = ay + i * 5; } }
    const gust = Math.sin(now * 0.0011) * 0.22 + Math.sin(now * 0.0037 + g.id * 2) * 0.14 - g.dir * 0.1;
    c.x[0] = ax; c.y[0] = ay;
    for (let i = 1; i < n; i++) {
      const vx = (c.x[i] - c.px[i]) * 0.9, vy = (c.y[i] - c.py[i]) * 0.9;
      c.px[i] = c.x[i]; c.py[i] = c.y[i];
      c.x[i] += vx + (gust + Math.sin(now * 0.012 + i * 1.3 + g.id) * 0.12) * f; c.y[i] += vy + 0.2 * f;
    }
    for (let it = 0; it < 3; it++) for (let i = 1; i < n; i++) {
      const dx = c.x[i] - c.x[i - 1], dy = c.y[i] - c.y[i - 1], d = Math.hypot(dx, dy) || 0.001, df = (d - 5.5) / d;
      c.x[i] -= dx * df; c.y[i] -= dy * df;
      if (c.y[i] > floor.t) c.y[i] = floor.t;
    }
  }
  function drawCape(g) {
    const c = g.cape; if (!c) return;
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 5; i++) {
      const t = 2 + i;
      ctx.fillStyle = pass === 0 ? '#000' : pass === 1 ? g.band : 'rgba(0,0,0,.28)';
      if (pass === 2 && i < 3) continue;              // darker hem
      pline(c.x[i], c.y[i], c.x[i + 1], c.y[i + 1], pass === 0 ? t + 2 : pass === 1 ? t : Math.max(1, t - 3));
    }
  }
  function updateGuy(g, dt, f, now) {
    g.wing += (g.wingWant - g.wing) * Math.min(1, 0.14 * f);
    g.hurt = Math.max(0, g.hurt - dt); g.dizzy = Math.max(0, g.dizzy - dt); g.happy = Math.max(0, g.happy - dt);
    g.flash = Math.max(0, g.flash - dt); g.punchT = Math.max(0, g.punchT - dt); g.swingT = Math.max(0, g.swingT - dt); g.throwT = Math.max(0, g.throwT - dt); g.hpShow = Math.max(0, g.hpShow - dt);
    g.nextBlink -= dt; if (g.nextBlink < 0) { g.blinkT = 130; g.nextBlink = rnd(1400, 4600); } g.blinkT = Math.max(0, g.blinkT - dt);
    if (g.bubble && (g.bubble.age += dt) > g.bubble.life) g.bubble = null;
    if (g.hp > 0 && g.mode === 'alive' && g.act !== 'hang' && g.act !== 'climb' && g.act !== 'wall' && !sesh && !peace() && (g.armT -= dt) <= 0) giveWeapon(g, !!g.weapon);
    g.hidden = Math.max(0, g.hidden - dt); g.sipCd -= dt; g.editCd -= dt; g.buildCd -= dt; g.buildT = Math.max(0, g.buildT - dt); g.armHit = Math.max(0, g.armHit - dt);

    if (g.aura > 0) {                                 // powered up: energy streams off him, and he acts faster
      g.aura -= dt; g.cool -= dt * 0.6;
      if (fxp.length < 540 && Math.random() < 0.6) fxp.push({ x: g.X[HIP] + rnd(-11, 11), y: g.Y[HIP] + rnd(-8, 24), vx: rnd(-0.2, 0.2), vy: -rnd(1.4, 3), age: 0, life: rnd(220, 480), col: Math.random() < 0.6 ? g.rgb : '255,255,255', s: Math.random() < 0.3 ? 2 : 1, g: -0.03 });
    }
    g.shield = Math.max(0, g.shield - dt); g.skShow = Math.max(0, g.skShow - dt);
    if (g.hp > 0 && (!g.skill || (g.skillT -= dt) <= 0)) { g.skill = pick(SKILLS.filter((k) => k !== g.skill)); g.skillT = rnd(13000, 22000); g.skCd = Math.max(g.skCd, rnd(1200, 3000)); g.skShow = 1800; }
    if (g.dead > 0 && g.grab < 0) { g.dead -= dt; if (g.dead <= 0) { wake(g); return; } }
    if (g.mode === 'rag') {
      g.ragT += dt;
      for (let s = 0; s < SUB; s++) ragStep(g, now);
      let v = 0; for (let i = 0; i < N; i++) v += Math.abs(g.X[i] - g.PX[i]) + Math.abs(g.Y[i] - g.PY[i]);
      g.restN = g.grab < 0 && v / N < 0.15 ? g.restN + f : 0;
      if (g.hp > 0 && g.grab < 0 && (g.restN > 13 || (g.ragT > 6000 && v / N < 0.5))) getUp(g);
    } else if (g.mode === 'up') {
      g.upT += dt;
      const k = Math.min(1, g.upT / 330), e = k * k * (3 - 2 * k);
      pose(g, { fx: g.bx, fy: g.by, crouch: 1 - e, aL: -0.8 * (1 - e), aR: 0.9 * (1 - e), tilt: Math.sin(g.upT * 0.02) * 0.2 * (1 - e) });
      for (let i = 0; i < N; i++) { g.PX[i] = g.X[i]; g.PY[i] = g.Y[i]; g.X[i] = g.SX[i] + (g.TX[i] - g.SX[i]) * e; g.Y[i] = g.SY[i] + (g.TY[i] - g.SY[i]) * e; }
      if (k >= 1) { g.mode = 'alive'; setAct(g, g.afterFall ? 'shake' : 'idle'); g.think = rnd(100, 500); }
    } else alive(g, dt, f, now);
    // never lost: whoever ends up outside the window (thrown, flown, pushed) drops back in from the top
    const hx = g.X[HIP], hy = g.Y[HIP], lost = !(hx > -24 && hx < W + 24 && hy > -220 && hy < H + 50);
    if (g.grab >= 0 || !lost) g.outT = 0;
    else if (!isFinite(hx + hy) || (g.outT += dt) > 700) rescue(g);
  }
  function rescue(g) {
    const x = clamp(isFinite(g.X[HIP]) ? g.X[HIP] : W / 2, 50, Math.max(50, W - 50)), y = TOP + 70;
    pose(g, { fx: x, fy: y, dir: g.dir || 1 });
    for (let i = 0; i < N; i++) { g.X[i] = g.PX[i] = g.TX[i]; g.Y[i] = g.PY[i] = g.TY[i]; }
    g.bx = x; g.by = y; g.outT = 0;
    toRag(g, 0, 0);
    spark(x, y - 20, 14, [g.rgb, '255,255,255'], 2.6, 360);
  }

  // ---------------------------------------------------------------- the session
  // Hold one of them, type "blunt", let go: the fight stops, they meet on the floor, one lights a fat
  // blunt and it goes back and forth - pulls, held breaths, smoke tricks, ash tapped off, the wrap
  // burning down to a roach that is flicked away - and then the fight is back on.
  const SESH_TRICKS = ['cloud', 'rings', 'up', 'dragon', 'french', 'cloud', 'rings'];
  const SESH_DUR = { light: 2300, hit: 1500, hold: 650, exhale: 2600, meet: 5000, pass: 950, finish: 2800 };
  const CART_DUR = { hit: 10000, hold: 500, exhale: 4200 };   // the cart: a ten second pull until it blinks, then all of it comes out
  const SESH_APART = 46, SESH_MEET = 20;               // how far each stands from the middle; and when the blunt changes hands
  const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  const seshSide = (g) => (g.id ? 1 : -1);
  const seshHome = (g) => clamp(sesh.cx + seshSide(g) * SESH_APART, floor.l + 12, floor.r - 12);
  const seshReady = (g) => g.mode === 'alive' && g.act === 'idle' && !!g.plat && g.plat.key === 'floor' && Math.abs(g.bx - sesh.cx) < 150;
  const smoke = (x, y, vx, vy, r, life) => {
    if (fxp.length < 760) fxp.push({ puff: true, sm: true, x, y, vx, vy, g: -0.008, age: 0, life: life * 1.9, r });
    if (fxp.length < 760 && Math.random() < 0.16) fxp.push({ puff: true, sm: true, hz: true, x: x + vx * 9, y: y + vy * 9 - 4, vx: vx * 0.5 + rnd(-0.3, 0.3), vy: vy * 0.3 - rnd(0.05, 0.3), g: -0.0015, age: 0, life: rnd(9000, 16000), r: rnd(2.5, 4.5) });
    fog = Math.min(1, fog + 0.0005);
  };
  function seshPhase(name) {
    const s = sesh; s.phase = name; s.t = 0; s.dur = (s.kind === 'cart' && CART_DUR[name]) || SESH_DUR[name] || 1000; s.emit = 0; s.done = false;
    if (s.kind === 'cart' && name === 'hit') { s.blink = Math.random() < 0.45; if (!s.blink) s.dur = 2400; }      // not every pull is a blinker
    if (name === 'exhale') {
      const cart = s.kind === 'cart';
      s.trick = pick(SESH_TRICKS.filter((t) => t !== s.trick));
      if (cart && !s.blink) s.dur = SESH_DUR.exhale;
    }
    if (name === 'cough') s.dur = rnd(3000, 4600);
    if (name === 'tweak') s.dur = 10000;
  }
  function startSesh(g) {
    sesh = { phase: 'gather', t: 0, dur: 0, cx: clamp(g.X[HIP], 110, Math.max(110, W - 110)), hit: 0, holder: 0, len: 1, len0: 1, ash: 0, emit: 0, blunt: null, glow: 0, lit: false, done: false, flame: null, ghost: null, trick: null, kind: Math.random() < 0.5 ? 'cart' : 'blunt', hits: 8 };
    if (sesh.kind === 'cart') sesh.hits = 4;
    fogX = sesh.cx; fogY = floor.t - 52;
    bullets = []; nades = []; sigils = []; rites = []; flags = []; ghosts = [];
    for (const q of guys) { q.weapon = null; q.castT = 0; q.dash = null; q.beam = null; q.aura = 0; q.shield = 0; q.sipCd = 1e9; q.rush = false; q.think = Math.min(q.think, 200); q.mood = 'stand'; q.moodT = rnd(600, 1600); q.roam = 0; q.smk = null; q.high = 0; if (q.hp <= 0) q.dead = Math.min(q.dead, 60); else q.hp = 100; }
    spark(g.X[HEAD], g.Y[HEAD] - 8, 16, ['120,220,120', '255,255,255'], 2.6, 420);
  }
  // Chill mode between sessions: about two minutes of drifting round the floor, swaying, and now and then just falling over.
  function chillDecide(g) {
    if (!g.plat) g.plat = nearestUnder(g.bx, g.by, 8);
    if (g.plat && g.plat.key === 'floor') {
      if (Math.random() < 0.7) { const x = clamp(g.bx + rnd(-220, 220), floor.l + 14, floor.r - 14); g.walkTo = x; g.dir = x > g.bx ? 1 : -1; setAct(g, 'walk'); }
      else setAct(g, 'idle');
      g.think = rnd(1400, 4200);
    } else goTo(g, floor, clamp(g.bx + rnd(-120, 120), floor.l + 14, floor.r - 14));
  }
  function chillAct(g, o, now, dt) {
    g.weapon = null; g.aimOn = false; g.hp = Math.max(g.hp, 60);
    o.lean = (o.lean || 0) + Math.sin(now * 0.0021 + g.id * 2.3) * 0.09; o.tilt = (o.tilt || 0) + Math.sin(now * 0.0013 + g.id) * 0.14;   // unsteady on his feet
    if (g.plat && g.grab < 0 && Math.random() < dt / 16000) {      // too geeked: over he goes
      const d = g.dir || 1;
      toRag(g, d * rnd(0.8, 2.2), -rnd(0.5, 1.6));
      if (fxp.length < 600) for (let k = 0; k < 4; k++) fxp.push({ x: g.X[HEAD] + rnd(-4, 4), y: g.Y[HEAD] - 6, vx: rnd(-0.4, 0.4), vy: -rnd(0.3, 0.8), age: 0, life: rnd(500, 900), col: '255,236,150', s: 1, g: 0 });
    }
  }
  function endSesh() {
    breakIn = stickMode === 'chill' ? rnd(105000, 135000) : rnd(45000, 90000);
    sesh = null;
    for (const q of guys) { q.smk = null; q.high = 0; q.sipCd = rnd(3000, 7000); q.armT = rnd(500, 1500); q.think = rnd(300, 800); q.cool = 600; q.sigCd = rnd(2500, 5000); q.castCd = rnd(5000, 9000); q.flagCd = rnd(4000, 9000); q.nadeCd = rnd(2500, 5000); }
  }
  function seshDecide(g) {                             // getting to the floor near the spot; from there seshAct walks him
    const x = seshHome(g);
    if (!g.plat) g.plat = nearestUnder(g.bx, g.by, 8);
    if (g.plat && g.plat.key === 'floor') {
      if (Math.abs(g.bx - sesh.cx) >= 140) { g.walkTo = x; g.dir = x > g.bx ? 1 : -1; setAct(g, 'walk'); }
      else g.think = 140;
    } else goTo(g, floor, x);
  }
  function seshCarry(g) {                              // the long way round failed: he is simply set down at his spot
    if (g.grab >= 0) return;
    g.mode = 'alive'; g.plat = floor; g.bx = seshHome(g); g.by = floor.t; g.jump = null; g.flyTo = null; g.hang = null; g.wallc = null; g.dash = null; g.portal = null; g.hidden = 0; g.wingWant = 0; g.route = null; g.walkAfter = null;
    g.dir = -seshSide(g); setAct(g, 'idle'); g.think = 140;
    pose(g, { fx: g.bx, fy: g.by, dir: g.dir });
    for (let i = 0; i < N; i++) { g.X[i] = g.PX[i] = g.TX[i]; g.Y[i] = g.PY[i] = g.TY[i]; }
  }
  // What he does with himself between pulls: wander off a few steps, squat, nod along, stretch, kick at the floor, look at the ceiling.
  function seshMood(g, has, dt) {
    g.moodT -= dt;
    if (g.moodT > 0) return;
    const busy = has && (sesh.phase === 'hit' || sesh.phase === 'hold' || sesh.phase === 'light');
    g.mood = pick(busy ? ['stroll', 'stand', 'nod', 'stroll'] : has ? ['stroll', 'stroll', 'squat', 'nod', 'kick', 'look'] : ['stroll', 'stroll', 'squat', 'nod', 'stretch', 'kick', 'look', 'stroll']);
    g.moodT = g.mood === 'stretch' ? 1500 : rnd(1900, 3600); g.moodAt = 0;
    if (g.mood === 'stroll') g.roam = rnd(-14, 58);    // mostly outward, away from the middle
  }
  // his pose for this moment of the session, and where the blunt is if he has it
  function seshAct(g, o, now, dt) {
    g.weapon = null; g.aimOn = false; g.smk = null;
    const s = sesh;
    if (s.phase === 'gather' || !seshReady(g)) return;
    const has = s.holder === g.id, p = Math.min(1, s.t / s.dur), f = dt / 16.67, side = seshSide(g), meeting = s.phase === 'meet' || s.phase === 'pass';
    const tw = has && s.phase === 'tweak';
    if (tw && (g.twT = (g.twT || 0) - dt) <= 0) { g.twT = rnd(300, 750); g.roam = rnd(-30, 75); }     // cannot stand still
    seshMood(g, has, dt); g.moodAt = (g.moodAt || 0) + dt;
    // where he wants to be: his own patch of floor, or in close for the hand-off
    const want = clamp(meeting ? s.cx + side * SESH_MEET : seshHome(g) + side * g.roam, floor.l + 12, floor.r - 12), gap = want - g.bx;
    const walking = Math.abs(gap) > 1.4;
    let d = -side;                                      // faces the other one unless he is walking away
    if (walking) {
      const sp = Math.min(Math.abs(gap), (tw ? 2.9 : meeting ? 1.9 : 1.15) * f), wd = gap > 0 ? 1 : -1;
      g.bx += wd * sp; g.walkPh += 0.26 * f * (meeting ? 1.4 : 1); d = wd;
      const p1 = g.walkPh, p2 = g.walkPh + Math.PI;
      o.offL = wd * Math.cos(p1) * 6; o.liftL = Math.max(0, -Math.sin(p1)) * 4; o.offR = wd * Math.cos(p2) * 6; o.liftR = Math.max(0, -Math.sin(p2)) * 4;
      o.aL = Math.cos(p2) * 0.45; o.bL = 0.5; o.lean = wd * 0.08; o.bob = -Math.abs(Math.sin(p1)) * 1.1;
    } else {
      o.lean = Math.sin(now * 0.0018 + g.id * 1.7) * 0.035; o.bob = Math.sin(now * 0.003 + g.id * 2) * 0.5;
    }
    g.dir = d; o.dir = d; o.crouch = 0;
    const mk = Math.min(1, g.moodAt / 350, Math.max(0, g.moodT) / 350);   // moods ease in and out
    if (!walking && !meeting) {
      if (g.mood === 'squat') { o.crouch = 0.72 * ease(mk); o.lean = d * 0.1 * mk; o.aL = 0.9 * mk; o.bL = 0.9; }
      else if (g.mood === 'nod') o.tilt = Math.sin(now * 0.011) * 0.16 * mk;
      else if (g.mood === 'look') o.tilt = -d * 0.32 * mk;
      else if (g.mood === 'kick') { const sw = Math.sin(now * 0.009); o.liftR = Math.max(0, sw) * 7 * mk; o.offR = d * (5 + sw * 7 * mk); o.lean = -d * 0.05 * mk; }
      else if (g.mood === 'stretch' && !has) { const wb = Math.sin(now * 0.006) * 0.1; o.aL = (2.9 + wb) * mk; o.aR = (2.9 - wb) * mk; o.bL = o.bR = 0.15; o.torso = -d * 0.12 * mk; o.tilt = -d * 0.2 * mk; }
    }
    const cr = o.crouch * LEG * 0.4, rest = [g.bx + d * 10, g.by - 29 + cr], lips = g.dir === d && Math.abs(g.X[HEAD] - g.bx) < 16 ? [g.X[HEAD] + d * 6, g.Y[HEAD] + 3] : [g.bx + d * 7, g.by - 49 + cr], mid = [s.cx + side * 3, g.by - 36];
    let hand = has ? rest : null, up = 0, mine = has;   // up: 0 held low, pointing up; 1 at the lips, pointing out
    if (g.high > 0) g.smk = 'chill';
    if (s.phase === 'light') {
      if (has) {                                       // his own lighter comes up in the other hand
        const k = ease(p * 3), lk = p < 0.8 ? ease((p - 0.15) * 4) : ease((1 - p) * 5);
        hand = mix(rest, lips, k); up = k; o.tilt = d * 0.1; g.smk = 'pull';
        const tipx = lips[0] + d * (1 + 4 + 9 * s.len), fl = [tipx - d * 1, lips[1] + 4];
        o.handL = mix([g.bx + d * 6, g.by - 28], fl, lk); s.flame = lk > 0.92 ? [tipx, lips[1] - 1] : null;
      }
    } else if (s.phase === 'hit') {
      if (has && s.kind === 'cart') {                 // the blinker: ten seconds on it, leaning further and further back, shaking by the end
        const bk = s.blink ? 1 : 0.3, k = ease(p * (s.blink ? 14 : 4)), late = s.blink ? Math.max(0, (p - 0.8) / 0.2) : 0;
        hand = mix(rest, [lips[0] + d * 4, lips[1] + 5], k); up = k; g.smk = k > 0.6 ? 'pull' : g.smk;
        o.torso = (o.torso || 0) - d * (0.05 + 0.13 * p * bk) * k + Math.sin(now * 0.06) * 0.03 * late; o.tilt = -d * (0.06 + 0.16 * p * bk) * k; o.bob = (o.bob || 0) + Math.sin(now * 0.07) * 0.8 * late;
      } else if (has) { const k = ease(p * 4); hand = mix(rest, lips, k); up = k; o.torso = (o.torso || 0) - d * 0.07 * k; o.tilt = -d * 0.08 * k; g.smk = k > 0.6 ? 'pull' : g.smk; }
      else if (s.kind === 'cart' && s.blink && !walking && p > 0.5) o.tilt = Math.sin(now * 0.012) * 0.12;        // the other one counts along
    } else if (s.phase === 'hold') {
      if (has) {
        const k = ease(p * 1.6); hand = mix(s.kind === 'cart' ? [lips[0] + d * 4, lips[1] + 5] : lips, rest, k); up = 1 - k; o.torso = (o.torso || 0) - d * 0.09; o.tilt = -d * 0.1; g.smk = 'hold';
        if (s.kind === 'blunt' && s.hit % 2 === 1 && p > 0.45) hand = [hand[0], hand[1] + Math.sin(p * 40) * 1.6];        // tapping the ash off
      }
    } else if (s.phase === 'exhale') {
      if (has) { const k = Math.sin(Math.min(1, p * 1.4) * Math.PI), tr = s.trick; o.tilt = tr === 'ghost' ? d * 0.05 : -d * (tr === 'up' ? 0.42 : 0.2) * k; o.torso = (o.torso || 0) - d * 0.05 * k; g.smk = p < 0.75 ? 'blow' : 'chill';
        if (s.kind === 'cart' && s.blink && p > 0.72) { o.torso += Math.sin(now * 0.05) * 0.09; o.bob = (o.bob || 0) + Math.abs(Math.sin(now * 0.05)) * 1.5; g.smk = 'blow'; } }   // and then the cough
      else if (!walking && Math.abs(g.bx - guys[s.holder].bx) < 70 && s.trick === 'cloud' && p > 0.2 && p < 0.8) o.handL = [g.bx + d * 9, g.by - 47 + cr + Math.sin(now * 0.03) * 4];   // waves it out of his face
    } else if (s.phase === 'cough') {
      if (has) {                                       // doubled over, fist at his chest, every cough throwing him forward
        const j = Math.pow(Math.abs(Math.sin(s.t * 0.0085)), 3), kin = ease(p * 6) * ease((1 - p) * 6);
        o.torso = (o.torso || 0) + d * (0.3 + 0.22 * j) * kin; o.crouch = Math.max(o.crouch, (0.25 + 0.12 * j) * kin); o.bob = (o.bob || 0) + j * 2.2 * kin; o.tilt = d * (0.15 + 0.25 * j) * kin;
        o.handL = [g.bx + d * (6 + 3 * j), g.by - 38 + cr + 6 * kin]; g.smk = j > 0.35 ? 'blow' : 'hold';
      } else if (!walking) { o.tilt = Math.sin(now * 0.02) * 0.1; g.happy = 200; }          // the other one thinks it is hilarious
    } else if (s.phase === 'tweak') {
      if (has) {                                       // geeked out of his mind: shaking, head snapping round, hands that will not keep still
        const kin = Math.min(1, s.t / 500, (s.dur - s.t) / 900);
        o.bob = (o.bob || 0) + rnd(-1.6, 1.6) * kin; o.lean = (o.lean || 0) + rnd(-0.07, 0.07) * kin; o.tilt = Math.sin(now * 0.045) * 0.3 * kin;
        if (!walking) { o.aL = 1.3 + Math.sin(now * 0.05) * 0.9 * kin; o.bL = 1.1; o.crouch = Math.max(o.crouch, 0.15 * kin); }
        g.smk = 'tweak'; hand = [rest[0] + rnd(-1.5, 1.5) * kin, rest[1] + rnd(-1.5, 1.5) * kin];
      } else if (!walking) o.tilt = -d * 0.05 + Math.sin(now * 0.004) * 0.06;
    } else if (s.phase === 'meet') {
      if (has && !walking) { hand = mix(rest, mid, 0.35); }
    } else if (s.phase === 'pass') {
      const k = p < 0.5 ? ease(p * 2) : ease((1 - p) * 2);
      hand = mix(rest, mid, k); o.lean = d * 0.1 * k;
      mine = has ? p < 0.5 : p >= 0.5;
    } else if (s.phase === 'finish') {
      if (has && p < 0.22 && s.kind === 'cart') { const k = p / 0.22; hand = mix(rest, [g.bx - d * 2, g.by - 24], ease(k)); }      // back in the pocket
      else if (has && p < 0.22) { const k = p / 0.22; hand = [rest[0] + d * 10 * k, rest[1] - 8 * Math.sin(k * Math.PI)]; }       // the flick
      else if (p > 0.3) { const wb = Math.sin(now * 0.012 + g.id * 2) * 0.2; o.aL = 2.6 + wb; o.aR = 2.6 - wb; o.bL = o.bR = 0.2; o.tilt = -d * 0.2; o.crouch = 0; hand = null; g.smk = p < 0.8 ? 'blow' : 'chill'; }
      mine = has && p < 0.2;
    }
    if (hand) o.handR = hand;
    if (mine && hand) {
      if (s.kind === 'cart') {                         // x0,y0 is the mouthpiece: up in the fist, or in his lips with the body hanging down and out
        const lo0 = [hand[0], hand[1] - 9], lo1 = [hand[0], hand[1] + 4], hi0 = [lips[0] - d * 1, lips[1] + 1], hi1 = [lips[0] + d * 8, lips[1] + 11];
        const e0 = mix(lo0, hi0, up), e1 = mix(lo1, hi1, up);
        s.blunt = up > 0.5 ? { x0: lips[0] - d, y0: lips[1] + 1, x1: lips[0] + d * 20, y1: lips[1] + 1, h: d } : { x0: e0[0], y0: e0[1], x1: e1[0], y1: e1[1], h: 0 };
      } else {
        const lx = d * 0.45 + (d - d * 0.45) * up, ly = -0.89 + (-0.06 + 0.89) * up, n = Math.hypot(lx, ly) || 1, len = 4 + 9 * s.len;
        const x0 = hand[0] + (up > 0.5 ? d : 0), y0 = hand[1] - 1;
        s.blunt = { x0, y0, x1: x0 + lx / n * len, y1: y0 + ly / n * len };
      }
    }
  }
  function seshNext() { const s = sesh; s.hit++; if (s.hit >= s.hits) seshPhase('finish'); else seshPhase('meet'); }
  function updateSesh(dt, now) {
    const s = sesh, a = guys[0], b = guys[1];
    for (const g of guys) { g.weapon = null; g.cool = 500; g.high = Math.max(0, (g.high || 0) - dt); if (g.hp <= 0 && g.grab < 0 && g.dead > 60) g.dead = 60; }
    const ready = seshReady(a) && seshReady(b);
    if (s.phase === 'gather') {
      s.t += dt; s.blunt = null;
      if (ready) seshPhase(s.kind === 'cart' ? 'hit' : 'light');
      else if (s.t > 13000) { seshCarry(a); seshCarry(b); s.t = 11000; }
      return;
    }
    const H = guys[s.holder], O = guys[1 - s.holder], d = H.dir || 1;
    if (!ready) { if (H.mode === 'rag') s.blunt = { x0: H.X[HR], y0: H.Y[HR], x1: H.X[HR] + d * 2, y1: H.Y[HR] - (4 + 9 * s.len) }; return; }   // somebody got knocked about: wait for him
    s.t += dt;
    const p = Math.min(1, s.t / s.dur), m = [H.X[HEAD] + d * 6, H.Y[HEAD] + 3], tip = s.blunt ? [s.blunt.x1, s.blunt.y1] : m;
    s.glow = 0; s.ghost = null;
    if (s.lit && fxp.length < 600 && Math.random() < 0.22) fxp.push({ x: tip[0], y: tip[1] - 1, vx: rnd(-0.12, 0.12), vy: -rnd(0.35, 0.7), age: 0, life: rnd(700, 1300), col: '205,205,212', s: 1, g: -0.003 });   // the cherry never stops trailing
    switch (s.phase) {
      case 'light':
        if (s.flame && fxp.length < 600) { fxp.push({ x: s.flame[0] + rnd(-1, 1), y: s.flame[1] + 2, vx: rnd(-0.15, 0.15), vy: -rnd(0.5, 1.1), age: 0, life: rnd(120, 240), col: pick(['255,236,150', '255,160,60', '255,255,255']), s: 1, g: -0.02 }); if (p > 0.45) { s.lit = true; s.glow = 0.7; } }
        if (p >= 1) { s.flame = null; s.lit = true; s.len0 = s.len; seshPhase('hit'); }
        break;
      case 'hit':
        if (s.kind === 'cart') { if (p > (s.blink ? 0.07 : 0.25)) s.glow = s.blink && p > 0.84 ? (((now / 85) | 0) % 2 ? 1 : 0.01) : 0.85; }        // the light holds, then blinks: that is the blinker
        else if (p > 0.25) { s.glow = 0.75 + Math.sin(now * 0.03) * 0.25; s.len = s.len0 - (0.86 / s.hits) * ((p - 0.25) / 0.75); s.ash = Math.min(3, s.ash + dt * 0.0016); }
        if (p >= 1) { H.high = 1e9; seshPhase('hold'); }
        break;
      case 'hold':
        if (s.kind === 'blunt' && s.hit % 2 === 1 && p > 0.6 && !s.done) {      // ash off the end
          s.done = true;
          for (let k = 0; k < 7; k++) fxp.push({ x: tip[0] + rnd(-1, 1), y: tip[1], vx: rnd(-0.5, 0.5), vy: rnd(-0.2, 0.3), age: 0, life: rnd(900, 1500), col: pick(['150,150,152', '190,190,192', '110,110,112']), s: 1, g: 0.11 });
          fxp.push({ x: tip[0], y: tip[1], vx: d * 0.6, vy: -0.6, age: 0, life: 420, col: '255,150,60', s: 1, g: 0.12 }); s.ash = 0;
        }
        if (p >= 1) seshPhase('exhale');
        break;
      case 'exhale': {
        const tr = s.trick, big = s.kind === 'cart' && s.blink;
        for (let rp = 0; rp < (big ? 2 : 1); rp++)
        if (tr === 'cloud') { if (p < 0.6 && Math.random() < 0.8) smoke(m[0], m[1], d * rnd(1.1, 2.4), rnd(-0.75, -0.05), rnd(1, 2.6), rnd(900, 1800)); }
        else if (tr === 'up') { if (p > 0.08 && p < 0.62) smoke(m[0], m[1] - 2, d * rnd(0.1, 0.6), -rnd(1.8, 3), rnd(1, 2.2), rnd(900, 1700)); }                // a column straight at the ceiling
        else if (tr === 'dragon') { if (p < 0.55) { smoke(m[0], m[1], d * rnd(1.6, 2.6), -rnd(0.8, 1.3), rnd(1, 2), rnd(700, 1300)); smoke(m[0], m[1], d * rnd(1.6, 2.6), rnd(0.15, 0.45), rnd(1, 2), rnd(700, 1300)); } }
        else if (tr === 'french') {                    // up from the mouth along the face, breathed back in, then let go
          if (p < 0.42) smoke(m[0] + d, m[1], d * 0.12, -rnd(0.8, 1.2), 1, rnd(260, 420));
          else if (p > 0.55 && p < 0.9 && Math.random() < 0.7) smoke(m[0], m[1] - 3, d * rnd(0.8, 1.7), rnd(-0.5, -0.1), rnd(1, 2), rnd(800, 1400));
        } else if (tr === 'rings') {
          const at = [0.06, 0.3, 0.54];
          if (s.emit < 3 && p > at[s.emit]) { fxp.push({ sring: true, x: m[0] + d * 3, y: m[1], vx: d * (0.85 - s.emit * 0.12), age: 0, life: 2400 }); smoke(m[0], m[1], d * 0.6, -0.1, 1, 300); s.emit++; }
          else if (big && p > 0.7 && p < 0.95) smoke(m[0], m[1], d * rnd(1, 2.2), rnd(-0.7, -0.1), rnd(1, 2.4), rnd(900, 1600));
        } else if (tr === 'ghost') {                   // a ball pushed out, left hanging in front of him, then snatched back in and blown off
          if (p < 0.6) {
            const out = p < 0.2 ? ease(p / 0.2) : p < 0.45 ? 1 : 1 - ease((p - 0.45) / 0.15);
            if (rp === 0) s.ghost = { x: m[0] + d * (5 + 13 * out), y: m[1] - 1 - 3 * out + Math.sin(now * 0.008) * 1.2, r: p < 0.45 ? 2 + out * (big ? 4 : 3) : 1 + out * 4, d };
          } else if (p > 0.66 && p < 0.95 && Math.random() < 0.7) smoke(m[0], m[1], d * rnd(0.9, 2), rnd(-0.9, -0.2), rnd(1, 2.2), rnd(800, 1400));
        }
        if (p >= 1) { if (big) seshPhase('cough'); else seshNext(); }
        break;
      }
      case 'cough':                                    // what is left of it comes out a cough at a time
        if (s.emit < Math.floor(s.t / 370)) { s.emit++; for (let k = 0; k < 3; k++) smoke(m[0], m[1], d * rnd(1.2, 2.6), rnd(-0.5, 0.5), rnd(1, 1.8), rnd(350, 700)); }
        if (p >= 1) { if (Math.random() < 0.45) seshPhase('tweak'); else seshNext(); }
        break;
      case 'tweak':
        if (fxp.length < 600 && Math.random() < 0.12) fxp.push({ x: H.X[HEAD] + rnd(-7, 7), y: H.Y[HEAD] - 4, vx: rnd(-0.6, 0.6), vy: -rnd(0.2, 0.9), age: 0, life: rnd(400, 700), col: '127,216,255', s: 1, g: 0.09 });   // sweat flying off him
        if (p >= 1) seshNext();
        break;
      case 'meet':                                     // both walk in; the hand-off starts when they are there
        if ((Math.abs(H.bx - (s.cx + seshSide(H) * SESH_MEET)) < 2 && Math.abs(O.bx - (s.cx + seshSide(O) * SESH_MEET)) < 2) || p >= 1) seshPhase('pass');
        break;
      case 'pass':
        if (p >= 1) { s.holder = 1 - s.holder; s.len0 = s.len; for (const g of guys) { g.mood = 'stroll'; g.roam = rnd(4, 50); g.moodT = rnd(1800, 3000); g.moodAt = 0; } seshPhase('hit'); }
        break;
      case 'finish':
        if (p > 0.2 && !s.done && s.kind === 'cart') s.done = true;
        if (p > 0.2 && !s.done) {                         // the roach goes flying, still glowing
          s.done = true; s.lit = false;
          fxp.push({ x: tip[0], y: tip[1], vx: d * 3.2, vy: -3, age: 0, life: 1500, col: '255,140,50', s: 2, g: 0.16 });
          for (let k = 0; k < 6; k++) fxp.push({ x: tip[0], y: tip[1], vx: d * rnd(0.5, 2.4), vy: -rnd(0.5, 2.5), age: 0, life: rnd(300, 600), col: pick(['255,236,150', '255,160,60']), s: 1, g: 0.14 });
        }
        if (p > 0.2) s.blunt = null;
        if (p > 0.35 && p < 0.8 && Math.random() < 0.5) for (const g of guys) { const dd = g.dir || 1; smoke(g.X[HEAD] + dd * 6, g.Y[HEAD] + 3, dd * rnd(0.4, 1.4), -rnd(0.5, 1.2), rnd(1, 2.4), rnd(900, 1700)); }
        if (p >= 1) endSesh();
        break;
    }
  }
  // The gold cart, drawn along its own axis: black mouthpiece, clear tank with oil in it, mirror-gold body
  // with a bright edge and a dark one, a seam, and the light at the bottom.
  // The gold cart as a pixel sprite: square 2px dots snapped to the screen, never turned or smoothed.
  // Top row is the mouthpiece. It is drawn standing up in the fist, or lying flat when it is in his lips.
  const CART = ['.mmm.', '.nmm.', 'rrrrr', 'HgpgD', 'HopoD', 'sssss', 'HYYyD', 'HYtyD', 'HYYyD', 'HYtyD', 'DyLyD'];
  const CART_COL = { n: '#6a6257', m: '#1b1814', r: '#fff6c9', g: '#f6ecc0', p: '#8d8f96', o: '#e89a12', s: '#7a4f05', H: '#fff4b0', Y: '#ffcf33', y: '#eaa50d', D: '#9c6405', t: '#8b8676' };
  function drawCart(bl, glow) {
    const U = 2, lit = glow > 0.05, flat = bl.h || 0, x0 = Math.round(bl.x0), y0 = Math.round(bl.y0), down = bl.y1 >= bl.y0 ? 1 : -1;
    const at = (r, c) => flat ? [flat > 0 ? x0 + r * U : x0 - (r + 1) * U, y0 + (c - 2) * U] : [x0 + (c - 2) * U, down > 0 ? y0 + r * U : y0 - (r + 1) * U];
    ctx.fillStyle = '#000';
    for (let r = 0; r < CART.length; r++) for (let c = 0; c < 5; c++) if (CART[r][c] !== '.') { const q = at(r, c); ctx.fillRect(q[0] - 1, q[1] - 1, U + 2, U + 2); }
    for (let r = 0; r < CART.length; r++) for (let c = 0; c < 5; c++) {
      const ch = CART[r][c]; if (ch === '.') continue;
      ctx.fillStyle = ch === 'L' ? (lit ? '#fff' : '#4a3204') : lit && ch === 'o' ? '#ffc94a' : lit && ch === 'g' ? '#fffbe0' : CART_COL[ch];
      const q = at(r, c); ctx.fillRect(q[0], q[1], U, U);
    }
    if (lit) {                                         // the light at the bottom throws a small square glow
      const q = at(CART.length, 2), e = at(CART.length - 1, 2);
      ctx.fillStyle = `rgba(255,248,205,${0.55 * glow})`; ctx.fillRect(q[0], q[1], U, U);
      ctx.fillStyle = `rgba(255,248,205,${0.22 * glow})`; ctx.fillRect(Math.min(q[0], e[0]) - U, Math.min(q[1], e[1]) - U, U * 3 + (flat ? U : 0), U * 3 + (flat ? 0 : U));
    }
  }
  // the room filling up: slow, soft, wide banks of it around them that only thin out long after
  function drawFog(now) {
    if (fog < 0.02) return;
    for (let i = 0; i < 16; i++) {                    // every bank is a few rings inside each other, so it has no edge
      const x = fogX + Math.sin(now * 0.00021 + i * 2.1) * (40 + i * 9), y = fogY - 4 + Math.cos(now * 0.00029 + i * 1.3) * 24 - (i % 5) * 6, r = 7 + (i * 5) % 9;
      ctx.fillStyle = `rgba(206,206,214,${0.016 * fog})`;
      for (let q = 0; q < 4; q++) pdisc(x, y, Math.max(1, Math.round(r * (1 - q * 0.22))));
    }
  }
  function drawSesh(now) {
    const s = sesh, bl = s.blunt;
    if (s.ghost) {                                     // the ghost: a soft ball of smoke with a brighter heart
      const gq = s.ghost, r = Math.max(1, Math.round(gq.r));
      ctx.fillStyle = 'rgba(214,214,222,.3)'; pdisc(gq.x + Math.sin(now * 0.011) * 1.5, gq.y - 1, r + 1);
      ctx.fillStyle = 'rgba(226,226,232,.5)'; pdisc(gq.x, gq.y, r);
      ctx.fillStyle = 'rgba(246,246,250,.55)'; pdisc(gq.x - gq.d, gq.y + 1, Math.max(1, r - 2));
    }
    if (!bl || s.phase === 'gather') return;
    if (s.kind === 'cart') { drawCart(bl, s.glow); return; }
    const dx = bl.x1 - bl.x0, dy = bl.y1 - bl.y0, n = Math.max(2, Math.round(Math.hypot(dx, dy) / C)), ashN = s.lit ? Math.round(s.ash) : 0;
    ctx.fillStyle = '#000'; pline(bl.x0, bl.y0, bl.x1, bl.y1, 5);
    for (let q = 0; q <= n; q++) {                     // the wrap: dark leaf with a lighter spiral, fat all the way down
      const x = bl.x0 + dx * q / n, y = bl.y0 + dy * q / n, end = n - q;
      ctx.fillStyle = s.lit && end < ashN ? (end % 2 ? '#8f8f92' : '#b9b9bd') : q % 3 === 1 ? '#9a7445' : '#6b4a2b';
      pbox(cell(x) - 1, cell(y) - 1, 3, 3);
    }
    if (s.lit) {                                       // the cherry
      const cx = bl.x1, cy = bl.y1, hot = s.glow > 0;
      if (hot) { ctx.fillStyle = `rgba(255,120,40,${0.22 + 0.2 * s.glow})`; pdisc(cx, cy, 3); }
      ctx.fillStyle = hot ? '#ffd65a' : '#d2501e'; pbox(cell(cx) - 1, cell(cy) - 1, 3, 3);
      if (hot) { ctx.fillStyle = '#fff'; pbox(cell(cx), cell(cy), 1, 1); }
    }
    if (s.flame) {                                     // the lighter
      const fx = cell(s.flame[0]), fy = cell(s.flame[1]), fl = ((now / 60) | 0) % 2;
      ctx.fillStyle = '#000'; pbox(fx - 1, fy + 2, 3, 5); ctx.fillStyle = '#c8d0dc'; pbox(fx, fy + 3, 1, 3);
      ctx.fillStyle = '#ff9a3c'; pbox(fx, fy - 1 - fl, 1, 3 + fl); ctx.fillStyle = '#ffe9a3'; pbox(fx, fy, 1, 2);
    }
  }

  // ---------------------------------------------------------------- frame
  function frame(now) {
    raf = 0;
    if (!on) return;
    const dt = Math.min(50, now - (last || now)); last = now;
    const f = dt / 16.67;
    if (now - scanAt > 420) { scanAt = now; scan(); }
    mvx *= Math.pow(0.8, f); mvy *= Math.pow(0.8, f);
    if (press && !held && (now - press.at > 170 || Math.hypot(mx - press.x, my - press.y) > 5)) { // a held press: pick him up
      const g = press.g; g.grab = press.i; held = g; press = null;
      if (g.mode !== 'rag') toRag(g, 0, 0);
      g.restN = 0; if (g.hp > 0) say(g, pick(['hey!', 'put me down', 'whee', 'aah']), 900);
    }
    for (let i = ghosts.length - 1; i >= 0; i--) if ((ghosts[i].life -= dt) <= 0) ghosts.splice(i, 1);
    if (freeze > 0) freeze -= dt;                       // hit-stop: the whole fight holds still for an instant on a big hit
    else { for (const g of guys) updateGuy(g, dt, f, now); updateWorld(dt, f, now); }
    draw(now);
    raf = document.hidden ? 0 : requestAnimationFrame(frame);
    if (!raf) last = 0;
  }

  // ---------------------------------------------------------------- pixel drawing
  const cell = (v) => Math.round(v / C);
  function pbox(cx, cy, w, h) { ctx.fillRect(cx * C, cy * C, w * C, h * C); }
  function pline(x0, y0, x1, y1, t) {                 // Bresenham on the pixel grid, t cells thick
    let a = cell(x0), b = cell(y0);
    const c = cell(x1), d = cell(y1), dx = Math.abs(c - a), dy = -Math.abs(d - b), sx = a < c ? 1 : -1, sy = b < d ? 1 : -1, o = t >> 1;
    let err = dx + dy;
    for (let n = 0; n < 900; n++) {
      ctx.fillRect((a - o) * C, (b - o) * C, t * C, t * C);
      if (a === c && b === d) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; a += sx; }
      if (e2 <= dx) { err += dx; b += sy; }
    }
  }
  function pdisc(x, y, r) {
    const cx = cell(x), cy = cell(y);
    for (let j = -r; j <= r; j++) { const w = Math.floor(Math.sqrt(r * r - j * j) + 0.5); ctx.fillRect((cx - w) * C, (cy + j) * C, (2 * w + 1) * C, C); }
  }
  function sprite(rows, x, y, flip) {
    const w = rows[0].length, cx = cell(x) - (w >> 1), cy = cell(y) - rows.length;
    for (let pass = 0; pass < 2; pass++) for (let j = 0; j < rows.length; j++) for (let i = 0; i < w; i++) {
      const ch = rows[j][flip ? w - 1 - i : i];
      if (ch === '.') continue;
      if (!pass) { ctx.fillStyle = '#000'; pbox(cx + i - 1, cy + j - 1, 3, 3); }
      else { ctx.fillStyle = SPR_COL[ch]; pbox(cx + i, cy + j, 1, 1); }
    }
  }
  function wings(g, now) {
    const flying = g.act === 'fly' && g.mode === 'alive', flap = flying ? Math.sin(now * 0.021) * 0.7 : Math.sin(now * 0.004) * 0.08;
    const ox = g.X[NECK], oy = g.Y[NECK] + 4, sc = g.wing;
    const F = [[34, 3], [33, 3], [30, 2], [26, 2], [22, 2], [17, 2], [12, 2]]; // feather length, thickness; longest on top
    for (let pass = 0; pass < 2; pass++) for (const side of [-1, 1]) for (let k = F.length - 1; k >= 0; k--) {
      const a = -0.95 + flap + k * 0.27, len = F[k][0] * sc, t = F[k][1];
      // each feather curves: out along the wing, then droops at the tip
      const mxp = ox + side * Math.cos(a) * len * 0.6, myp = oy + Math.sin(a) * len * 0.6;
      const tx = mxp + side * Math.cos(a + 0.5) * len * 0.45, ty = myp + Math.sin(a + 0.5) * len * 0.45;
      ctx.fillStyle = pass ? (k % 2 ? '#cdd6ea' : '#ffffff') : '#000';
      pline(ox + side * 3, oy, mxp, myp, pass ? t : t + 2); pline(mxp, myp, tx, ty, pass ? Math.max(1, t - 1) : t + 1);
    }
  }
  function drawGuy(g, now) {
    const X = g.X, Y = g.Y, rag = g.mode === 'rag', d = g.dir;
    if (g.wing > 0.05) wings(g, now);

    const seg = (a, b, t) => pline(X[a], Y[a], X[b], Y[b], t);
    const hx = X[HEAD], hy = Y[HEAD];
    if (g.armor > 0 && g.hp > 0) {                    // potion shield: a blue skin over him, brighter the fuller it is
      ctx.fillStyle = g.armHit > 0 ? 'rgba(210,235,255,.95)' : `rgba(70,160,255,${0.35 + 0.4 * g.armor / 100 + Math.sin(now * 0.008) * 0.08})`;
      seg(NECK, HIP, 6); seg(NECK, EL, 6); seg(EL, HL, 6); seg(NECK, ER, 6); seg(ER, HR, 6); seg(HIP, KL, 6); seg(KL, FL, 6); seg(HIP, KR, 6); seg(KR, FR, 6); pdisc(hx, hy, 6);
    }
    ctx.fillStyle = '#000';                           // black outline under everything
    seg(NECK, HIP, 4); seg(NECK, EL, 4); seg(EL, HL, 4); seg(NECK, ER, 4); seg(ER, HR, 4); seg(HIP, KL, 4); seg(KL, FL, 4); seg(HIP, KR, 4); seg(KR, FR, 4);
    pdisc(hx, hy, 5);
    ctx.fillStyle = '#aab3c4';                        // far-side arm and leg, a shade darker for depth
    seg(NECK, EL, 2); seg(EL, HL, 2); seg(HIP, KL, 2); seg(KL, FL, 2);
    ctx.fillStyle = g.hurt > 380 ? '#ff9aa4' : '#fff';   // flashes red when hit
    seg(NECK, HIP, 2); seg(HIP, KR, 2); seg(KR, FR, 2);
    pdisc(hx, hy, 4);
    // weapon sits between the body and the near arm
    const sipping = !rag && g.act === 'sip' && g.sip, w = sipping ? null : g.weapon;
    if (!sipping && ((w && w.type === 'katana') || g.swingT > 0 || (!w && g.hp > 0 && !rag && !sesh && !peace()))) { // blade carries on from the forearm
      const ux = X[HR] - X[ER], uy = Y[HR] - Y[ER], ul = Math.hypot(ux, uy) || 1, x1 = X[HR] + ux / ul * 24, y1 = Y[HR] + uy / ul * 24;
      ctx.fillStyle = '#000'; pline(X[HR], Y[HR], x1, y1, 3);
      ctx.fillStyle = g.swingT > 0 ? BLADE[g.blade][1] : '#eef2fa'; pline(X[HR] + ux / ul * 4, Y[HR] + uy / ul * 4, x1, y1, 1);
      ctx.fillStyle = '#c08a55'; pline(X[HR] - ux / ul * 2, Y[HR] - uy / ul * 2, X[HR] + ux / ul * 3, Y[HR] + uy / ul * 3, 1);
    } else if (w && w.type === 'bow') {               // curved stave across the aim, string behind it
      const a = g.aimOn ? g.aim : (d > 0 ? 0 : Math.PI), c = Math.cos(a), s = Math.sin(a), bx0 = X[HR] + c * 3, by0 = Y[HR] + s * 3;
      const t1x = bx0 - s * 11 - c * 5, t1y = by0 + c * 11 - s * 5, t2x = bx0 + s * 11 - c * 5, t2y = by0 - c * 11 - s * 5;
      ctx.fillStyle = '#000'; pline(t1x, t1y, bx0, by0, 3); pline(bx0, by0, t2x, t2y, 3);
      ctx.fillStyle = '#e8eef8'; pline(t1x, t1y, t2x, t2y, 1);
      ctx.fillStyle = '#c08a55'; pline(t1x, t1y, bx0, by0, 1); pline(bx0, by0, t2x, t2y, 1);
    } else if (w && w.type !== 'grenade') {
      const sp = WPN[w.type], rk = w.type === 'rocket', a = g.aimOn ? g.aim : (d > 0 ? 0.5 : Math.PI - 0.5), c = Math.cos(a), s = Math.sin(a), back = rk ? 9 : 3, x0 = X[HR] - c * back, y0 = Y[HR] - s * back, x1 = X[HR] + c * sp.len, y1 = Y[HR] + s * sp.len;
      ctx.fillStyle = '#000'; pline(x0, y0, x1, y1, rk ? 4 : 3);
      ctx.fillStyle = rk ? '#7d8a6a' : '#8e98aa'; pline(x0, y0, x1, y1, rk ? 2 : 1);
      if (rk) { ctx.fillStyle = '#c08a55'; pline(x0, y0, x0 + c * 4, y0 + s * 4, 2); if (g.cool < 900) { ctx.fillStyle = '#000'; pdisc(x1 + c * 3, y1 + s * 3, 3); ctx.fillStyle = '#ff4d5e'; pdisc(x1 + c * 3, y1 + s * 3, 2); ctx.fillStyle = '#ffb3b8'; pbox(cell(x1 + c * 3), cell(y1 + s * 3) - 1, 1, 1); } }
      if (w.type === 'portal') { ctx.fillStyle = '#eef2fa'; pline(x0, y0, x1 - c * 3, y1 - s * 3, 2); ctx.fillStyle = Math.sin(now * 0.02) > 0 ? '#b57bff' : '#3ddc8a'; pdisc(x1, y1, 1); }
      if (w.type === 'ak') { const up = c >= 0 ? 1 : -1; ctx.fillStyle = '#c08a55'; pline(x0 - c * 5, y0 - s * 5, x0, y0, 2); ctx.fillStyle = '#5a6272'; pline(X[HR] + c * 5, Y[HR] + s * 5, X[HR] + c * 6 - s * 5 * up, Y[HR] + s * 6 + c * 5 * up, 1); } // wooden stock, curved mag
      ctx.fillStyle = '#5a6272'; pline(X[HR], Y[HR], X[HR] - s * 4 * (c >= 0 ? -1 : 1), Y[HR] + c * 4 * (c >= 0 ? -1 : 1) + 2, 1);
      if (g.flash > 0) { ctx.fillStyle = '#fff3b0'; pdisc(x1 + c * 4, y1 + s * 4, rk ? 3 : 2); ctx.fillStyle = '#ffb347'; pdisc(x1 + c * 8, y1 + s * 8, 1); }
    } else if (w && g.throwT <= 0) { ctx.fillStyle = '#000'; pdisc(X[HR], Y[HR] - 2, 2); ctx.fillStyle = '#6c9a3f'; pdisc(X[HR], Y[HR] - 2, 1); }
    ctx.fillStyle = '#fff'; seg(NECK, ER, 2); seg(ER, HR, 2);
    if (sipping) {                                    // the bottle (or cup) at his mouth
      const sk = g.sip.kind, bw = sk === 'big' ? 4 : 3, bh = sk === 'big' ? 6 : 4, bx = cell(X[HR]) - (bw >> 1), by = cell(Y[HR]) - bh, lv = Math.ceil(bh * (1 - Math.min(1, g.actT / g.sip.ms)));
      ctx.fillStyle = '#000'; pbox(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = sk === 'drank' ? '#f4f6fb' : '#bfe4ff'; pbox(bx, by, bw, bh);
      ctx.fillStyle = `rgb(${g.sip.col})`; if (sk === 'drank') pbox(bx, by, bw, 1); else pbox(bx, by + bh - lv, bw, lv);
      if (sk !== 'drank') { ctx.fillStyle = '#000'; pbox(bx + (bw >> 1) - 1, by - 3, 3, 2); ctx.fillStyle = '#8e98aa'; pbox(bx + (bw >> 1), by - 2, 1, 1); ctx.fillStyle = '#fff'; pbox(bx, by + 1, 1, 2); }
    }
    // face: looks where the fight is and shows what is happening to him
    const hc = cell(hx), hr = cell(hy), fd = rag ? 0 : d, en = foe(g), ko = g.hp <= 0;
    ctx.fillStyle = g.band; pbox(hc - 4, hr - 3, 9, 1);
    const atk = !ko && (g.swingT > 0 || g.flash > 0 || g.throwT > 0 || g.act === 'dash' || g.act === 'beam' || g.act === 'flurry' || g.aimOn);
    const ouch = !ko && g.hurt > 0, scared = !ko && !ouch && (rag || (!!sesh && g.smk === 'tweak')), glad = !ko && !ouch && (g.happy > 0 || g.act === 'cheer');
    const up = en && !rag ? (en.Y[HEAD] < hy - 50 ? -1 : en.Y[HEAD] > hy + 50 ? 1 : 0) : 0;
    const e1 = hc + fd - 2, e2 = hc + fd + 2, ey = hr - 1 + (up > 0 ? 1 : 0);
    ctx.fillStyle = '#000';
    if (ko) { for (const ex of [e1, e2]) { pbox(ex - 1, hr - 1, 1, 1); pbox(ex + 1, hr - 1, 1, 1); pbox(ex, hr, 1, 1); pbox(ex - 1, hr + 1, 1, 1); pbox(ex + 1, hr + 1, 1, 1); } }  // X X
    else if (ouch) { pbox(e1 - 1, hr - 1, 1, 1); pbox(e1, hr, 1, 1); pbox(e1 - 1, hr + 1, 1, 1); pbox(e2 + 1, hr - 1, 1, 1); pbox(e2, hr, 1, 1); pbox(e2 + 1, hr + 1, 1, 1); }                  // > <
    else if (g.blinkT > 0) { pbox(e1, hr, 1, 1); pbox(e2, hr, 1, 1); }
    else if ((sesh && g.high > 0 || peace()) && !rag && !scared) { pbox(e1 - 1, hr - 1, 2, 1); pbox(e2, hr - 1, 2, 1); ctx.fillStyle = '#ff6b78'; pbox(e1 - 1, hr, 2, 1); pbox(e2, hr, 2, 1); ctx.fillStyle = '#000'; }   // lids half down, eyes red
    else if (scared) { pbox(e1 - 1, hr - 2, 2, 3); pbox(e2, hr - 2, 2, 3); ctx.fillStyle = '#fff'; pbox(e1, hr - 1, 1, 1); pbox(e2, hr - 1, 1, 1); ctx.fillStyle = '#7fd8ff'; pbox(hc - fd * 4 + (fd ? 0 : 4), hr - 1 + (((now / 120) | 0) % 3), 1, 2); ctx.fillStyle = '#000'; } // wide eyes, sweat drop
    else if (glad) { for (const ex of [e1, e2]) { pbox(ex - 1, hr, 1, 1); pbox(ex, hr - 1, 1, 1); pbox(ex + 1, hr, 1, 1); } }                                                               // ^ ^
    else { pbox(e1, ey + (up < 0 ? -1 : 0), 1, 2); pbox(e2, ey + (up < 0 ? -1 : 0), 1, 2); }
    if (atk && !ouch && !scared) { pbox(e1 - 1, hr - 2, 2, 1); pbox(e1 + 1, hr - 1, 1, 1); pbox(e2, hr - 2, 2, 1); pbox(e2 - 1, hr - 1, 1, 1); }                                               // angry brows
    const mx0 = hc + fd - 1;
    const smk = !ko && !rag && !ouch ? (sesh ? g.smk : peace() ? 'chill' : null) : null;
    if (smk === 'pull') { pbox(mx0 + 1 + fd, hr + 2, 2, 2); ctx.fillStyle = '#c9ccd4'; pbox(hc - fd * 2, hr + 2, 1, 1); }                 // lips tight round it, cheek drawn in
    else if (smk === 'hold') { pbox(mx0, hr + 2, 3, 1); ctx.fillStyle = '#ffb3ba'; pbox(hc - 3, hr + 1, 1, 2); pbox(hc + 3, hr + 1, 1, 2); }  // shut tight, cheeks full
    else if (smk === 'blow') { const big = ((now / 110) | 0) % 2; pbox(mx0 + fd, hr + 1, 3, 3 + big); ctx.fillStyle = '#9a9aa2'; pbox(mx0 + fd + 1, hr + 2, 1, 1 + big); }   // an open O with smoke in it
    else if (smk === 'chill') { pbox(mx0 - 1, hr + 2, 1, 1); pbox(mx0, hr + 3, 3, 1); pbox(mx0 + 3, hr + 2, 1, 1); }                      // easy grin
    else if (ko) { pbox(mx0, hr + 2, 3, 1); ctx.fillStyle = '#ff4d5e'; pbox(mx0 + 1, hr + 3, 1, 1); }                                   // tongue out
    else if (ouch || scared) pbox(mx0, hr + 2, 2, 2);
    else if (atk && (g.swingT > 0 || g.act === 'beam' || g.act === 'flurry' || g.act === 'dash' || g.throwT > 0)) { pbox(mx0, hr + 2, 3, 2); ctx.fillStyle = '#ff4d5e'; pbox(mx0 + 1, hr + 3, 1, 1); } // shouting
    else if (atk) { pbox(mx0, hr + 2, 3, 1); ctx.fillStyle = '#fff'; pbox(mx0 + 1, hr + 2, 1, 1); }                                // gritted teeth
    else if (glad) { pbox(mx0 - 1, hr + 2, 5, 1); pbox(mx0, hr + 3, 3, 1); }
    else pbox(mx0, hr + 2, 3, 1);
    if (false && g.dizzy > 0 && !rag) { ctx.fillStyle = '#ffd65a'; for (let k = 0; k < 3; k++) { const a = now * 0.008 + k * 2.09; pbox(cell(hx + Math.cos(a) * 12), cell(hy - 13 + Math.sin(a) * 3), 1, 1); } }
    if (false && g.hp <= 0) { ctx.font = '800 10px Inter, system-ui, sans-serif'; ctx.textAlign = 'left'; for (let k = 0; k < 3; k++) { const u = (now * 0.0007 + k / 3) % 1; ctx.fillStyle = `rgba(255,214,90,${0.9 * (1 - u)})`; ctx.fillText('z', Math.round((hx + 8 + u * 12 + k * 2) / C) * C, Math.round((hy - 8 - u * 20) / C) * C); } }
    if (g.shield > 0) { const cxp = (X[NECK] + X[HIP]) / 2, cyp = (Y[HEAD] + Y[HIP]) / 2 + 6, al = Math.min(1, g.shield / 500); for (let k = 0; k < 28; k++) { const a = k * 0.2244 + now * 0.003; ctx.fillStyle = `rgba(${k % 2 ? '120,170,255' : '220,235,255'},${al})`; pbox(cell(cxp + Math.cos(a) * 26), cell(cyp + Math.sin(a) * 36), k % 4 ? 1 : 2, 1); } }
    if (false) {                   // health, only after he has been hit
      const bw = 12, k = Math.ceil(bw * g.hp / 100);
      ctx.fillStyle = '#000'; pbox(hc - 7, hr - 9, bw + 2, 3);
      ctx.fillStyle = g.hp > 50 ? '#3ddc8a' : g.hp > 25 ? '#f2c94c' : '#ff4d5e'; pbox(hc - 6, hr - 8, k, 1);
    }
  }
  function bubbleOf(g) {
    const b = g.bubble; if (!b) return;
    const a = Math.min(1, b.age / 100, (b.life - b.age) / 180), hx = g.X[HEAD], hy = g.Y[HEAD];
    ctx.font = '700 11px Inter, system-ui, sans-serif'; ctx.textAlign = 'center';
    const w = Math.ceil((ctx.measureText(b.t).width + 12) / C) * C, x = Math.round(clamp(hx, w / 2 + 4, W - w / 2 - 4) / C) * C, y = Math.round(Math.max(TOP + 14, hy - 30) / C) * C;
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = '#000'; ctx.fillRect(x - w / 2 - C, y - 10, w + 2 * C, 20); ctx.fillRect(x - w / 2, y - 10 - C, w, 20 + 2 * C);
    ctx.fillStyle = '#fff'; ctx.fillRect(x - w / 2, y - 10, w, 20); ctx.fillRect(x - C, y + 10, 2 * C, C);
    ctx.fillStyle = '#000'; ctx.fillText(b.t, x, y + 4);
    ctx.globalAlpha = 1;
  }
  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (shake > 0.5) ctx.translate(Math.round(rnd(-shake, shake) / C) * C, Math.round(rnd(-shake, shake) / C) * C);
    for (const p of blood) {
      const a = p.stuck ? Math.max(0, 1 - p.life / p.max) : 1;
      ctx.fillStyle = `rgba(${p.stuck ? '150,12,22' : '214,24,36'},${a})`;
      pbox(cell(p.x), cell(p.y), p.s, p.s);
    }
    for (const p of picks) sprite(SPR[p.type], p.x, p.y + (p.rest ? Math.sin(now * 0.005 + p.ph) * 1.5 : 0) + 4, false);
    for (const gh of ghosts) {                        // afterimages: a fading silhouette in his colour
      ctx.fillStyle = `rgba(${gh.col},${0.5 * gh.life / gh.max})`;
      const gx = gh.X, gy = gh.Y, sg = (a, b) => pline(gx[a], gy[a], gx[b], gy[b], 2);
      sg(NECK, HIP); sg(NECK, EL); sg(EL, HL); sg(NECK, ER); sg(ER, HR); sg(HIP, KL); sg(KL, FL); sg(HIP, KR); sg(KR, FR); pdisc(gx[HEAD], gy[HEAD], 4);
    }
    for (const pc of builds) drawBuild(pc, now);
    for (const fl of flags) drawFlag(fl, now);
    for (const rt of rites) drawRite(rt, now);
    for (const g of guys) if (g.castT > 0 && g.mode === 'alive' && g.hidden <= 0) drawCast(g, now);
    for (const g of guys) if (g.hidden <= 0) drawGuy(g, now);
    for (const sg of sigils) drawSigil(sg, now);
    if (sesh) drawSesh(now);
    drawFog(now);
    for (const g of guys) if (g.act === 'beam' && g.beam && g.mode === 'alive') {
      const bm = g.beam;
      if (!bm.on) { ctx.fillStyle = `rgba(${g.rgb},.9)`; pdisc(bm.hx, bm.hy, 2 + ((now / 60) | 0) % 2); ctx.fillStyle = '#fff'; pdisc(bm.hx, bm.hy, 1); continue; }
      const c = Math.cos(bm.ang), s = Math.sin(bm.ang), L = 1400, fl = ((now / 40) | 0) % 2;
      ctx.fillStyle = `rgba(${g.rgb},.35)`; pline(bm.hx, bm.hy, bm.hx + c * L, bm.hy + s * L, 9 + fl * 2);
      ctx.fillStyle = `rgba(${g.rgb},1)`; pline(bm.hx, bm.hy, bm.hx + c * L, bm.hy + s * L, 6 + fl);
      ctx.fillStyle = '#fff'; pline(bm.hx, bm.hy, bm.hx + c * L, bm.hy + s * L, 3);
      ctx.fillStyle = `rgba(${g.rgb},1)`; pdisc(bm.hx, bm.hy, 6 + fl); ctx.fillStyle = '#fff'; pdisc(bm.hx, bm.hy, 4);
      for (let q = 0; q < 6; q++) { const t = ((now * 0.9 + q * 90) % 540), wv = Math.sin(now * 0.03 + q) * 9; ctx.fillStyle = '#fff'; pbox(cell(bm.hx + c * t - s * wv), cell(bm.hy + s * t + c * wv), 2, 1); }
    }
    for (const n of nades) {
      ctx.fillStyle = '#000'; pdisc(n.x, n.y - 3, 3);
      ctx.fillStyle = '#6c9a3f'; pdisc(n.x, n.y - 3, 2);
      ctx.fillStyle = Math.sin(n.fuse * (n.fuse < 500 ? 0.06 : 0.025)) > 0 ? '#ff4d5e' : '#f2c94c'; pbox(cell(n.x), cell(n.y - 3) - 3, 1, 1);
    }
    for (const a of stuck) { ctx.fillStyle = `rgba(192,138,85,${Math.min(1, a.life / 500)})`; pline(a.x - a.c * 11, a.y - a.s * 11, a.x, a.y, 1); ctx.fillStyle = `rgba(238,242,250,${Math.min(1, a.life / 500)})`; pline(a.x - a.c * 13, a.y - a.s * 13, a.x - a.c * 10, a.y - a.s * 10, 1); }
    for (const b of bullets) {
      const v = Math.hypot(b.vx, b.vy) || 1, c = b.vx / v, s = b.vy / v;
      if (b.kind === 'rocket') {
        ctx.fillStyle = '#000'; pline(b.x - c * 9, b.y - s * 9, b.x, b.y, 4);
        ctx.fillStyle = '#c8d0dc'; pline(b.x - c * 9, b.y - s * 9, b.x - c * 2, b.y - s * 2, 2);
        ctx.fillStyle = '#ff4d5e'; pline(b.x - c * 2, b.y - s * 2, b.x, b.y, 2);
        ctx.fillStyle = Math.random() < 0.5 ? '#fff3b0' : '#ffb347'; pdisc(b.x - c * 12, b.y - s * 12, 1);
      } else if (b.kind === 'wave') {                 // flying sword cut: a tall crescent in the blade's colour
        const dd = b.vx > 0 ? 1 : -1, al = Math.min(1, b.life / 200);
        for (let a = -1.2; a <= 1.2; a += 0.1) { const xx = b.x + dd * Math.cos(a) * 12, yy = b.y + Math.sin(a) * 24; ctx.fillStyle = `rgba(${b.col},${al * 0.7})`; pbox(cell(xx) - (dd > 0 ? 2 : 0), cell(yy), 3, 1); ctx.fillStyle = `rgba(255,255,255,${al})`; pbox(cell(xx), cell(yy), Math.abs(a) < 0.7 ? 2 : 1, 1); }
      } else if (b.kind === 'arrow') {
        ctx.fillStyle = '#000'; pline(b.x - c * 12, b.y - s * 12, b.x, b.y, 2);
        ctx.fillStyle = '#c08a55'; pline(b.x - c * 12, b.y - s * 12, b.x - c * 2, b.y - s * 2, 1);
        ctx.fillStyle = '#eef2fa'; pline(b.x - c * 2, b.y - s * 2, b.x, b.y, 1);
      } else { ctx.fillStyle = '#000'; pline(b.ox, b.oy, b.x, b.y, 2); ctx.fillStyle = '#ffe9a3'; pline(b.ox, b.oy, b.x, b.y, 1); }
    }
    for (const p of fxp) {
      const k = p.age / p.life;
      if (p.ring) {                                   // blast: white-hot core, then a ring of pixels racing out
        const r = p.R * (0.25 + 0.75 * k);
        if (!p.small && k < 0.35) { ctx.fillStyle = k < 0.15 ? '#fff' : '#ffd27a'; pdisc(p.x, p.y, Math.round((p.R * 0.3 * (1 - k)) / C)); }
        ctx.fillStyle = `rgba(${p.col || '255,200,110'},${1 - k})`;
        for (let a = 0; a < 6.283; a += 0.2) pbox(cell(p.x + Math.cos(a) * r), cell(p.y + Math.sin(a) * r), 1, 1);
      } else if (p.burst) {                           // impact frame: speed lines flying out from the hit
        const n = p.big ? 16 : 10, r0 = (p.big ? 10 : 6) + k * (p.big ? 34 : 18);
        for (let q = 0; q < n; q++) { const a = p.seed + q * 6.283 / n, len = (p.big ? 16 : 8) + (q % 3) * (p.big ? 9 : 5); ctx.fillStyle = q % 2 ? `rgba(${p.col},${1 - k})` : `rgba(255,255,255,${1 - k})`; pline(p.x + Math.cos(a) * r0, p.y + Math.sin(a) * r0, p.x + Math.cos(a) * (r0 + len * (1 - k * 0.5)), p.y + Math.sin(a) * (r0 + len * (1 - k * 0.5)), q % 4 ? 1 : 2); }
      } else if (p.portal) {                          // a tall oval hole: dark inside, a spinning rim of pixels
        const op = Math.min(1, p.age / 180, (p.life - p.age) / 200), rx = 9 * op, ry = 24 * op, cxp = cell(p.x), cyp = cell(p.y), ryc = Math.round(ry / C);
        ctx.fillStyle = 'rgba(8,4,18,.92)';
        for (let j = -ryc; j <= ryc; j++) { const wd = Math.round(rx / C * Math.sqrt(Math.max(0, 1 - (j * j) / (ryc * ryc || 1)))); pbox(cxp - wd, cyp + j, wd * 2 + 1, 1); }
        for (let q = 0; q < 26; q++) { const a = q * 0.2417 + p.age * 0.012; ctx.fillStyle = q % 3 ? `rgba(${p.col},${op})` : `rgba(255,255,255,${op})`; pbox(cell(p.x + Math.cos(a) * (rx + 2)), cell(p.y + Math.sin(a) * (ry + 2)), q % 4 ? 1 : 2, q % 4 ? 1 : 2); }
        for (let q = 0; q < 5; q++) { const a = q * 1.26 - p.age * 0.008, rr = ((p.age * 0.05 + q * 7) % 22) / 22; ctx.fillStyle = `rgba(${p.col},${op * (1 - rr)})`; pbox(cell(p.x + Math.cos(a) * rx * rr), cell(p.y + Math.sin(a) * ry * rr), 1, 1); }
      } else if (p.bolt) {                            // lightning: black-edged white core, flickers out
        if (Math.random() < 0.85) for (let pass = 0; pass < 2; pass++) { ctx.fillStyle = pass ? (k < 0.5 ? '#ffffff' : '#ffe066') : '#000'; for (let q = 1; q < p.pts.length; q++) pline(p.pts[q - 1][0], p.pts[q - 1][1], p.pts[q][0], p.pts[q][1], pass ? 1 : 3); }
      } else if (p.chain) {                           // hook chain: links shoot out then snap back
        const e = k < 0.4 ? k / 0.4 : 1, n = Math.max(3, (Math.hypot(p.x1 - p.x0, p.y1 - p.y0) / 8) | 0);
        for (let q = 0; q <= n * e; q++) { ctx.fillStyle = '#000'; pbox(cell(p.x0 + (p.x1 - p.x0) * q / n) - 1, cell(p.y0 + (p.y1 - p.y0) * q / n) - 1, 3, 3); }
        for (let q = 0; q <= n * e; q++) { ctx.fillStyle = q % 2 ? '#c8d0dc' : '#8e98aa'; pbox(cell(p.x0 + (p.x1 - p.x0) * q / n), cell(p.y0 + (p.y1 - p.y0) * q / n), 1, 1); }
      } else if (p.sring) {                           // smoke ring: seen side-on, drifting off and opening up
        const rr = 2 + k * 7, x = p.x + p.vx * p.age * 0.06 * (1 - k * 0.45), y = p.y - k * 16;
        ctx.fillStyle = `rgba(222,222,228,${0.8 * (1 - k)})`;
        for (let a = 0; a < 6.283; a += 0.3) pbox(cell(x + Math.cos(a) * rr * 0.42), cell(y + Math.sin(a) * rr), 1, 1);
      } else if (p.puff && p.sm) {                    // breath smoke: thick as it leaves the mouth, spreading and thinning as it hangs
        const fade = p.hz ? Math.min(1, k * 8) * (1 - k) * 0.5 : Math.pow(1 - k, 1.4), r = Math.max(1, Math.round(p.r * (0.7 + k * (p.hz ? 1.6 : 2.2))));
        ctx.fillStyle = `rgba(208,208,216,${(p.hz ? 0.13 : 0.2) * fade})`; pdisc(p.x, p.y, r);
        if (r > 1 && !p.hz) { ctx.fillStyle = `rgba(238,238,244,${0.14 * fade})`; pdisc(p.x - 1, p.y - 1, r - 1); }
      } else if (p.puff) { ctx.fillStyle = `rgba(96,92,90,${0.75 * (1 - k)})`; pdisc(p.x, p.y, Math.max(1, Math.round(p.r * (0.6 + k * 1.2)))); }
      else if (p.slash) {                             // blade arc: a crescent of pixels that sweeps and fades
        for (let a = -1.25; a <= 1.25; a += 0.12) { const rr = 20 + Math.cos(a) * 6 + k * 8; const px0 = cell(p.x + p.dir * Math.cos(a) * rr - p.dir * 10), py0 = cell(p.y + Math.sin(a + k * 0.8 - 0.4) * 22), al = (1 - k) * (1 - Math.abs(a) / 1.6); ctx.fillStyle = `rgba(${p.col || '255,255,255'},${al * 0.6})`; pbox(px0 - p.dir * 2, py0, 3, 2); ctx.fillStyle = `rgba(255,255,255,${al})`; pbox(px0, py0, Math.abs(a) < 0.6 ? 2 : 1, 1); }
      } else if (p.beam) { ctx.fillStyle = `rgba(190,220,255,${0.8 * (1 - k)})`; const bw = Math.max(1, Math.round(5 * (1 - k))); pbox(cell(p.x) - bw, cell(TOP), bw * 2, cell(p.y) - cell(TOP)); }
      else if (p.text) {
        ctx.font = '800 11px Inter, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.globalAlpha = k > 0.6 ? (1 - k) / 0.4 : 1;
        const tx = Math.round(p.x / C) * C, ty = Math.round(p.y / C) * C;
        ctx.fillStyle = '#000'; ctx.fillText(p.text, tx + C, ty); ctx.fillText(p.text, tx - C, ty); ctx.fillText(p.text, tx, ty + C); ctx.fillText(p.text, tx, ty - C);
        ctx.fillStyle = p.col; ctx.fillText(p.text, tx, ty); ctx.globalAlpha = 1;
      }
      else if (p.streak) { ctx.fillStyle = `rgba(${p.col},${1 - k})`; pline(p.x, p.y, p.x + p.vx * 2.5, p.y + p.vy * 2.5, 1); }
      else { ctx.fillStyle = `rgba(${p.col},${k > 0.6 ? (1 - k) / 0.4 : 1})`; pbox(cell(p.x), cell(p.y), p.s, p.s); }
    }
    for (const g of guys) bubbleOf(g);
  }

  // ---------------------------------------------------------------- input
  function nearest(x, y) {
    let bg = null, bi = -1, bd = 15;
    for (const g of guys) for (let i = 0; i < N; i++) { const d = Math.hypot(x - g.X[i], y - g.Y[i]) - (i === HEAD ? 5 : 0); if (d < bd) { bd = d; bi = i; bg = g; } }
    return bg ? { g: bg, i: bi } : null;
  }
  function onMove(e) {
    mvx = mvx * 0.5 + (e.clientX - mx) * 0.5; mvy = mvy * 0.5 + (e.clientY - my) * 0.5;
    mx = e.clientX; my = e.clientY; mAt = performance.now();
    document.documentElement.classList.toggle('stick-grab', !held && !!nearest(mx, my));
    document.documentElement.classList.toggle('stick-grabbing', !!held);
  }
  function onDown(e) {
    if (!on || e.button !== 0) return;
    const n = nearest(e.clientX, e.clientY);
    if (!n) return;
    e.preventDefault(); e.stopPropagation();          // this press is his, not the button's underneath
    eatClick = performance.now();
    mx = e.clientX; my = e.clientY; mvx = mvy = 0;
    press = { g: n.g, i: n.i, x: mx, y: my, at: performance.now() };
  }
  function onUp() {
    if (press) {                                      // a quick tap: he jumps high
      const g = press.g; press = null;
      if (g.mode === 'alive' && g.plat && (g.act === 'idle' || g.act === 'walk')) { say(g, pick(['hey!', 'boing', 'haha', 'stop that']), 900); startJump(g, g.bx, g.by, { land: g.plat }, rnd(230, 340)); }
    }
    if (held) {                                       // let go: he keeps the speed of the hand
      const g = held, gi = g.grab; held = null; g.grab = -1;
      const vx = clamp(mvx, -42, 42) / SUB, vy = clamp(mvy, -42, 42) / SUB;
      for (let i = 0; i < N; i++) { const w = i === gi ? 1 : 0.8; g.PX[i] = g.X[i] - vx * w; g.PY[i] = g.Y[i] - vy * w; }
      g.restN = 0; g.ragT = 0;
      if (g.hp > 0 && Math.hypot(mvx, mvy) > 14) say(g, pick(['aaaaah', 'wheee', 'nooo', 'yeet']), 900);
      document.documentElement.classList.remove('stick-grabbing');
      typed = '';
      if (seshArmed) { seshArmed = false; if (!sesh) startSesh(g); }
    }
  }
  function onKey(e) {                                 // typed while one of them is in the hand
    if (!on || !held) { typed = ''; return; }
    if (e.key && e.key.length === 1) {
      e.preventDefault(); e.stopPropagation();
      typed = (typed + e.key.toLowerCase()).slice(-5);
      if (typed === 'blunt' && !sesh) { seshArmed = true; spark(held.X[HEAD], held.Y[HEAD] - 8, 12, ['120,220,120', '255,255,255'], 2.2, 380); }
    }
  }
  const onClick = (e) => { if (performance.now() - eatClick < 900 && nearest(e.clientX, e.clientY)) { e.preventDefault(); e.stopPropagation(); } };
  const onVis = () => { if (!document.hidden && on && !raf) raf = requestAnimationFrame(frame); };
  const onScroll = () => { scanAt = 0; };

  // ---------------------------------------------------------------- life cycle
  function start() {
    if (on) return;
    on = true;
    cv = document.createElement('canvas');
    cv.id = 'stickCanvas';
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:9000;pointer-events:none;image-rendering:pixelated';
    document.body.appendChild(cv);
    ctx = cv.getContext('2d');
    guys = [makeGuy(0), makeGuy(1)];
    blood = []; bullets = []; nades = []; picks = []; fxp = []; sigils = []; flags = []; rites = []; sesh = null; fog = 0; typed = ''; seshArmed = false; stuck = []; ghosts = []; builds = []; rects = rects.filter((r) => r.key !== 'build'); freeze = 0; nextEvent = 9000; nextPick = 900; shake = 0; press = null; held = null;
    resize(); scan();
    guys.forEach((g, k) => {                          // both drop in from the top
      g.armT = rnd(900, 1800);
      g.bx = W * (k ? rnd(0.6, 0.8) : rnd(0.2, 0.4)); g.by = TOP + 130;
      pose(g, { fx: g.bx, fy: g.by });
      for (let i = 0; i < N; i++) { g.X[i] = g.TX[i]; g.Y[i] = g.TY[i]; }
      toRag(g, rnd(-2, 2), 0);
    });
    addEventListener('resize', resize);
    addEventListener('pointermove', onMove, true);
    addEventListener('pointerdown', onDown, true);
    addEventListener('pointerup', onUp, true);
    addEventListener('pointercancel', onUp, true);
    addEventListener('click', onClick, true);
    addEventListener('keydown', onKey, true);
    addEventListener('scroll', onScroll, true);
    document.addEventListener('visibilitychange', onVis);
    last = 0; raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (!on) return;
    on = false;
    cancelAnimationFrame(raf); raf = 0;
    removeEventListener('resize', resize);
    removeEventListener('pointermove', onMove, true);
    removeEventListener('pointerdown', onDown, true);
    removeEventListener('pointerup', onUp, true);
    removeEventListener('pointercancel', onUp, true);
    removeEventListener('click', onClick, true);
    removeEventListener('keydown', onKey, true);
    removeEventListener('scroll', onScroll, true);
    document.removeEventListener('visibilitychange', onVis);
    document.documentElement.classList.remove('stick-grab', 'stick-grabbing');
    press = null; held = null; guys = []; sesh = null;
    if (cv) cv.remove(); cv = ctx = null;
  }
  // The page under them is swapped: they drop to the bottom, then fly back up.
  function pageFall() {
    if (!on) return;
    scanAt = 0;
    for (const g of guys) {
      if (g.grab >= 0) continue;
      g.afterFall = true; g.noRect = performance.now() + 1700;
      if (g.mode !== 'rag') { say(g, pick(['!', 'aah', 'whoa']), 800); toRag(g, rnd(-1.5, 1.5), -2); }
    }
    for (const p of picks) { p.rest = false; p.plat = null; }
  }
  function cheer() {
    if (!on) return;
    for (const g of guys) if (g.mode === 'alive' && g.plat && g.hp > 0 && (g.act === 'idle' || g.act === 'walk')) { say(g, pick(['money!', '$$$', 'yesss', 'we eating']), 1400); g.happy = 1800; setAct(g, 'cheer'); }
  }
  window.stickman = { mode(m) { if (MODES.includes(m) && m !== stickMode) { stickMode = m; localStorage.setItem(MODE_KEY, m); if (m === 'fight' && sesh) endSesh(); breakIn = m === 'chill' ? 2500 : rnd(8000, 20000); if (m === 'chill') for (const q of guys) { q.weapon = null; if (q.mode === 'alive') q.think = 100; } } return stickMode; }, sesh(kind) { if (!on || sesh || !guys.length) return; startSesh(guys[0]); if (kind === 'cart' || kind === 'blunt') { sesh.kind = kind; sesh.hits = kind === 'cart' ? 4 : 8; } }, enable(b) { localStorage.setItem(OFF_KEY, b ? '0' : '1'); if (b) start(); else stop(); }, cheer, fall: pageFall, state: () => ({ guys: guys.map((g) => ({ mode: g.mode, act: g.act, hp: g.hp, armor: Math.round(g.armor), sip: g.sip && g.sip.kind, weapon: g.weapon && g.weapon.type, skill: g.skill, shield: Math.round(g.shield), ammo: g.weapon && g.weapon.ammo, hx: Math.round(g.X[HEAD]), hy: Math.round(g.Y[HEAD]), x: Math.round(g.bx), y: Math.round(g.by), kills: g.kills, think: Math.round(g.think), plat: g.plat && [Math.round(g.plat.l), Math.round(g.plat.t), Math.round(g.plat.r)] })), sesh: sesh && { phase: sesh.phase, hit: sesh.hit, holder: sesh.holder, kind: sesh.kind, trick: sesh.trick }, fog, builds: builds.length, edited: builds.filter((b) => b.edited).length, editing: builds.filter((b) => b.edit).length, picks: picks.map((p) => ({ type: p.type, x: Math.round(p.x), y: Math.round(p.y), rest: p.rest })), bullets: bullets.length, nades: nades.length, rects: rects.length }) };

  if (typeof window.go === 'function' && !window.go._stick) {
    const og = window.go;
    window.go = function () { const r = og.apply(this, arguments); try { pageFall(); } catch (_) {} return r; };
    window.go._stick = true;
  }
  if (localStorage.getItem(OFF_KEY) === '0') start();   // off until switched on in Settings
})();
