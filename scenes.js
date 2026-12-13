// PERF-2026-12-12: named function (was an arrow IIFE) so theme.js can start the same engine inside a Worker
// from amethystSceneEngine.toString(). The engine must not touch `document`/`window` outside makeCanvas().
(function amethystSceneEngine() {
  "use strict";

  const SPECIAL = "v^~o|/\\@',zZ";
  const GLYPHS = {
    ascii: " .:-=+*tx%S#" + SPECIAL,
    braille: " ⠁⠃⠇⠏⠟⠿⡿⣿▊▉█" + SPECIAL,
    blocks: " ·∙░▒▓█▀▄▌▐█" + SPECIAL,
    katakana: " ｡･ｰ+=*ﾅﾓﾐｼ#" + SPECIAL,
  };
  const SCALES = { fine: 11, normal: 14, chunky: 18 };
  const INV_UINT32 = 2.3283064365386963e-10;
  const TWO_PI = Math.PI * 2;

  // Bayer 4x4 ordered dithering matrix normalized to [0..1)
  const BAYER4 = new Float32Array([
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5,
  ].map((v) => (v + 0.5) / 16));

  const hash = (x, y) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) * INV_UINT32;
  };

  // Precomputed 256-entry permutation & value tables for fast 2D smooth value noise
  const PERM = new Uint8Array(512);
  const VALS = new Float32Array(256);
  {
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      base[i] = i;
      VALS[i] = hash(i * 19 + 7, i * 37 + 13);
    }
    let s = 0x9e3779b9;
    for (let i = 255; i > 0; i--) {
      s = Math.imul(s ^ (s >>> 15), 0x85ebca6b) >>> 0;
      const j = s % (i + 1);
      const tmp = base[i];
      base[i] = base[j];
      base[j] = tmp;
    }
    for (let i = 0; i < 512; i++) PERM[i] = base[i & 255];
  }

  function noise(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const x0 = xi & 255;
    const y0 = yi & 255;
    const x1 = (x0 + 1) & 255;
    const y1 = (y0 + 1) & 255;
    const p0 = PERM[x0];
    const p1 = PERM[x1];
    const a = VALS[PERM[p0 + y0]];
    const b = VALS[PERM[p1 + y0]];
    const c = VALS[PERM[p0 + y1]];
    const d = VALS[PERM[p1 + y1]];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  const tri = (x) => 1 - Math.abs(2 * (x - Math.floor(x)) - 1);
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => {
    const t = sat((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const wrap = (v, m) => ((v % m) + m) % m;

  const grad = (g, w, h, stops) => {
    const s = g.createLinearGradient(0, 0, 0, h);
    for (let i = 0; i < stops.length; i++) s.addColorStop(stops[i][0], stops[i][1]);
    g.fillStyle = s;
    g.fillRect(0, 0, w, h);
  };
  const glow = (g, x, y, r, color) => {
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, color);
    s.addColorStop(1, color.slice(0, 7) + "00");
    g.fillStyle = s;
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  };

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!m) return [197, 163, 246];
    const n = Number.parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(r, g, b) {
    const ch = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
    return `#${ch(r)}${ch(g)}${ch(b)}`;
  }

  function mixHex(a, b, t) {
    const ca = hexToRgb(a);
    const cb = hexToRgb(b);
    return rgbToHex(
      ca[0] + (cb[0] - ca[0]) * t,
      ca[1] + (cb[1] - ca[1]) * t,
      ca[2] + (cb[2] - ca[2]) * t,
    );
  }

  const accentPalCache = new Map();
  function accentPalette(accent) {
    const base = /^#[\da-f]{6}$/i.test(accent || "") ? accent.toLowerCase() : "#c5a3f6";
    let pal = accentPalCache.get(base);
    if (pal) return pal;
    if (accentPalCache.size >= 32) accentPalCache.delete(accentPalCache.keys().next().value);
    pal = [
      mixHex("#0a0a10", base, 0.34),
      mixHex("#0c0c14", base, 0.58),
      base,
      mixHex(base, "#ffffff", 0.36),
      mixHex(base, "#ffffff", 0.72),
      "#ffffff",
    ];
    accentPalCache.set(base, pal);
    return pal;
  }

  // 63 curated scenes: 14 dedicated audio-reactive + 49 calm scenes (20 new + 14 calm copies of audio + 15 classics)
  const SCENE_LIST = [
    // Dedicated music-reactive scenes (tab: Аудио)
    { id: "equalizer", name: "Neon Spectrum", category: "audio", light: false, audio: true, accent: "#00f5d4", tags: "аудио эквалайзер неон спектр музыка audio eq neon spectrum" },
    { id: "pulse", name: "Amethyst Pulse EQ", category: "audio", light: false, audio: true, usesAccent: true, accent: "#c5a3f6", tags: "аудио эквалайзер акцент волны музыка audio eq pulse accent" },
    { id: "orb", name: "Harmonic Orb", category: "audio", light: false, audio: true, usesAccent: true, accent: "#c5a3f6", tags: "аудио шар сфера пульс бит музыка audio orb sphere beat" },
    { id: "wave", name: "Audio Waves 3D", category: "audio", light: false, audio: true, usesAccent: true, accent: "#5cd1ff", tags: "аудио волны спектр 3д осциллограф audio wave terrain synth" },
    { id: "vortex", name: "Bass Tunnel", category: "audio", light: false, audio: true, usesAccent: true, accent: "#38bdf8", tags: "аудио туннель бас космос скорость audio tunnel warp bass" },
    { id: "rain", name: "Cyber Rain", category: "audio", light: false, audio: true, accent: "#ff66c4", tags: "дождь ночь город неон аудио rain night city neon cyber" },
    { id: "radar", name: "Cyber Radar", category: "audio", light: false, audio: true, accent: "#34f5a4", tags: "аудио радар сонар сканер неон бит audio radar sonar cyber" },
    { id: "plasma", name: "Neon Plasma", category: "audio", light: false, audio: true, usesAccent: true, accent: "#c5a3f6", tags: "аудио плазма волны неон акцент audio plasma liquid synth" },
    // AUDIO-SCENES-2026-12-12
    { id: "city", name: "Equalizer City", category: "audio", light: false, audio: true, accent: "#ff7ac8", tags: "аудио город небоскрёбы эквалайзер неон audio city skyline equalizer neon" },
    { id: "speaker", name: "Bass Speaker", category: "audio", light: false, audio: true, usesAccent: true, accent: "#ff6b6b", tags: "аудио динамик колонка бас сабвуфер audio speaker subwoofer bass" },
    { id: "vinyl", name: "Vinyl Groove", category: "audio", light: false, audio: true, accent: "#ff5c8a", tags: "аудио винил пластинка проигрыватель audio vinyl record turntable" },
    { id: "oscillo", name: "Oscilloscope", category: "audio", light: false, audio: true, accent: "#39ff6a", tags: "аудио осциллограф волна ретро зелёный audio oscilloscope waveform crt retro" },
    { id: "flames", name: "Audio Flames", category: "audio", light: false, audio: true, accent: "#ff6a2b", tags: "аудио огонь пламя искры костёр audio fire flames sparks" },
    { id: "disco", name: "Disco Floor", category: "audio", light: false, audio: true, accent: "#ff5ca8", tags: "аудио диско танцпол шар лучи audio disco dance floor mirror ball" },

    // Brand-new diverse calm scenes (tab: Сцены)
    { id: "ocean", name: "Moonlit Ocean", category: "atmosphere", light: false, audio: false, accent: "#74b9ff", tags: "океан море луна маяк волны ночь ocean sea moon lighthouse" },
    { id: "cybergrid", name: "Cyber Skyline", category: "atmosphere", light: false, audio: false, accent: "#ff5cd6", tags: "киберпанк город небоскрёбы неон cyberpunk city skyline neon" },
    { id: "rings", name: "Saturn Rings", category: "space", light: false, audio: false, accent: "#f6c98e", tags: "сатурн кольца планета космос saturn rings planet space" },
    { id: "cherry_night", name: "Midnight Sakura", category: "atmosphere", light: false, audio: false, accent: "#ff85c0", tags: "сакура ночь пагода луна япония sakura night pagoda moon japan" },
    { id: "prism", name: "Crystal Prism", category: "minimal", light: false, audio: false, accent: "#a78bfa", tags: "призма радуга свет минимал кристалл prism rainbow light minimal" },
    { id: "lava", name: "Molten Magma", category: "atmosphere", light: false, audio: false, accent: "#ff6b2b", tags: "лава магма вулкан огонь жар lava magma volcano fire" },
    { id: "forest", name: "Misty Pines", category: "atmosphere", light: false, audio: false, accent: "#6ee7b7", tags: "лес туман сосны горы природа forest mist pines mountains" },
    { id: "clouds", name: "Pastel Clouds", category: "atmosphere", light: true, audio: false, accent: "#6c8cd5", tags: "облака небо пастель светлая день clouds sky pastel light" },

    // SCENES-2026-12-12: 12 more calm scenes
    { id: "coral", name: "Coral Reef", category: "atmosphere", light: false, audio: false, accent: "#8be9f0", tags: "риф кораллы море подводный водоросли пузыри coral reef underwater kelp bubbles" },
    { id: "storm", name: "Thunderstorm", category: "atmosphere", light: false, audio: false, accent: "#8fa8d8", tags: "гроза молния дождь город тучи storm thunder lightning rain city" },
    { id: "lake", name: "Mirror Lake", category: "atmosphere", light: false, audio: false, accent: "#8db3e8", tags: "озеро горы отражение луна звёзды lake mountains reflection moon stars" },
    { id: "pyramids", name: "Desert Night", category: "atmosphere", light: false, audio: false, accent: "#e8b46a", tags: "пустыня пирамиды египет ночь луна desert pyramids egypt night moon" },
    { id: "earthrise", name: "Earthrise", category: "space", light: false, audio: false, accent: "#5bb6ff", tags: "земля планета космос орбита облака earth earthrise planet orbit space" },
    { id: "fireworks", name: "Fireworks", category: "atmosphere", light: false, audio: false, accent: "#ff5c8a", tags: "салют фейерверк праздник город ночь fireworks celebration city night" },
    { id: "zen", name: "Zen Garden", category: "minimal", light: true, audio: false, accent: "#7d6a52", tags: "дзен сад камни песок светлая япония zen garden stones sand light japan" },
    { id: "topo", name: "Topographic", category: "minimal", light: false, audio: false, usesAccent: true, accent: "#7dd3fc", tags: "топография карта изолинии рельеф акцент topographic map contour lines accent" },
    { id: "helix", name: "DNA Helix", category: "minimal", light: false, audio: false, usesAccent: true, accent: "#f472b6", tags: "днк спираль наука акцент dna helix science spiral accent" },
    { id: "fields", name: "Golden Fields", category: "atmosphere", light: false, audio: false, accent: "#ffaa5e", tags: "поле пшеница закат солнце птицы fields wheat sunset sun birds" },
    { id: "window", name: "Rainy Window", category: "atmosphere", light: false, audio: false, accent: "#7fd1ff", tags: "дождь окно капли огни город уют rainy window drops bokeh city" },
    { id: "meteors", name: "Meteor Shower", category: "space", light: false, audio: false, accent: "#9ec5ff", tags: "метеоры звездопад звёзды палатка холмы meteor shower stars tent hills" },

    // Calm non-music copies of every audio visualizer (low CPU, zero audio reactivity)
    { id: "equalizer_calm", renderer: "equalizer", name: "Neon Spectrum · тихий", category: "minimal", light: false, audio: false, calmCopy: true, accent: "#00f5d4", tags: "тихий спокойный без музыки эквалайзер неон спектр calm eq neon" },
    { id: "pulse_calm", renderer: "pulse", name: "Amethyst Pulse · тихий", category: "minimal", light: false, audio: false, calmCopy: true, usesAccent: true, accent: "#c5a3f6", tags: "тихий спокойный без музыки пульс акцент волны calm pulse accent" },
    { id: "orb_calm", renderer: "orb", name: "Harmonic Orb · тихий", category: "minimal", light: false, audio: false, calmCopy: true, usesAccent: true, accent: "#c5a3f6", tags: "тихий спокойный без музыки шар сфера calm orb sphere" },
    { id: "wave_calm", renderer: "wave", name: "Synth Waves · тихий", category: "minimal", light: false, audio: false, calmCopy: true, usesAccent: true, accent: "#5cd1ff", tags: "тихий спокойный без музыки волны 3д calm wave synth" },
    { id: "vortex_calm", renderer: "vortex", name: "Hyperspace · тихий", category: "space", light: false, audio: false, calmCopy: true, usesAccent: true, accent: "#38bdf8", tags: "тихий спокойный без музыки туннель космос calm tunnel warp" },
    { id: "rain_calm", renderer: "rain", name: "Night Rain · тихий", category: "atmosphere", light: false, audio: false, calmCopy: true, accent: "#ff66c4", tags: "тихий спокойный без музыки дождь ночь город calm rain city" },
    { id: "radar_calm", renderer: "radar", name: "Sonar Sweep · тихий", category: "minimal", light: false, audio: false, calmCopy: true, accent: "#34f5a4", tags: "тихий спокойный без музыки радар сонар calm radar sonar" },
    { id: "plasma_calm", renderer: "plasma", name: "Liquid Plasma · тихий", category: "minimal", light: false, audio: false, calmCopy: true, usesAccent: true, accent: "#c5a3f6", tags: "тихий спокойный без музыки плазма волны calm plasma liquid" },
    { id: "city_calm", renderer: "city", name: "Night City · тихий", category: "atmosphere", light: false, audio: false, calmCopy: true, accent: "#ff7ac8", tags: "тихий спокойный без музыки город небоскрёбы calm city skyline" },
    { id: "speaker_calm", renderer: "speaker", name: "Subwoofer · тихий", category: "minimal", light: false, audio: false, calmCopy: true, usesAccent: true, accent: "#ff6b6b", tags: "тихий спокойный без музыки динамик колонка calm speaker" },
    { id: "vinyl_calm", renderer: "vinyl", name: "Vinyl · тихий", category: "minimal", light: false, audio: false, calmCopy: true, accent: "#ff5c8a", tags: "тихий спокойный без музыки винил пластинка calm vinyl record" },
    { id: "oscillo_calm", renderer: "oscillo", name: "Oscilloscope · тихий", category: "minimal", light: false, audio: false, calmCopy: true, accent: "#39ff6a", tags: "тихий спокойный без музыки осциллограф волна calm oscilloscope" },
    { id: "flames_calm", renderer: "flames", name: "Hearth · тихий", category: "atmosphere", light: false, audio: false, calmCopy: true, accent: "#ff6a2b", tags: "тихий спокойный без музыки огонь камин calm fire hearth" },
    { id: "disco_calm", renderer: "disco", name: "Disco · тихий", category: "atmosphere", light: false, audio: false, calmCopy: true, accent: "#ff5ca8", tags: "тихий спокойный без музыки диско танцпол calm disco" },

    // Classic calm atmospheric, space & minimal scenes
    { id: "aurora", name: "Aurora", category: "atmosphere", light: false, audio: false, accent: "#7cf2b4", tags: "сияние северное горы озеро aurora northern lights" },
    { id: "jelly", name: "Jellyfish", category: "atmosphere", light: false, audio: false, accent: "#e8a7d0", tags: "медузы океан море биолюминесценция jellyfish ocean sea" },
    { id: "koi", name: "Koi Pond", category: "atmosphere", light: false, audio: false, accent: "#dfc890", tags: "пруд карпы вода кувшинки koi pond water fish" },
    { id: "blackhole", name: "Black Hole", category: "space", light: false, audio: false, accent: "#ffc46a", tags: "чёрная дыра космос интерстеллар black hole space" },
    { id: "galaxy", name: "Spiral Galaxy", category: "space", light: false, audio: false, accent: "#b9a3ff", tags: "космос галактика звёзды метеоры space stars galaxy" },
    { id: "fireflies", name: "Fireflies", category: "atmosphere", light: false, audio: false, accent: "#d5e59d", tags: "светлячки лес ночь уют fireflies forest night" },
    { id: "lanterns", name: "Sky Lanterns", category: "atmosphere", light: false, audio: false, accent: "#ffb35c", tags: "фонарики небо вода ночь lanterns sky water" },
    { id: "catnap", name: "Starry Catnap", category: "atmosphere", light: false, audio: false, accent: "#f0a95e", tags: "кот котик луна звёзды уют cat catnap moon night" },
    { id: "campfire", name: "Pine Campfire", category: "atmosphere", light: false, audio: false, accent: "#ff9640", tags: "костёр огонь лес искры уют campfire fire forest" },
    { id: "retro", name: "Retro Sunset", category: "atmosphere", light: false, audio: false, accent: "#ff5ad8", tags: "синтвейв закат ретро неон synthwave retro sunset" },
    { id: "matrix", name: "Digital Rain", category: "space", light: false, audio: false, usesAccent: true, accent: "#5dff8a", tags: "матрица код дождь matrix code digital" },
    { id: "dunes", name: "Ember Dunes", category: "atmosphere", light: false, audio: false, accent: "#ffb46b", tags: "пустыня дюны закат тёплая dunes desert sunset" },
    { id: "sakura", name: "Sakura", category: "atmosphere", light: true, audio: false, accent: "#c2557d", tags: "сакура светлая весна япония лепестки sakura light japan" },
    { id: "snow", name: "Snowfall", category: "atmosphere", light: true, audio: false, accent: "#3a6f96", tags: "снег зима домик лес светлая snowfall winter light cabin" },
    { id: "velvet", name: "Velvet Waves", category: "minimal", light: false, audio: false, usesAccent: true, accent: "#c5a3f6", tags: "минимал волны шёлк акцент minimal velvet waves" },
  ];

  const SCENE_META = Object.fromEntries(SCENE_LIST.map((item) => [item.id, item]));

  // Scene geometry tables
  const AUR = [[-0.05, 0.62, 0.4, 1], [0.42, 0.66, 0.32, 0.95], [0.2, 0.6, 0.22, 0.7]];
  const KOI = [
    [0.82, 0.3, 0.1, 0.09, 0.11, 0, 0.3, 0],
    [0.84, 0.72, 0.08, 0.07, -0.09, 2, 0.24, 1],
    [0.16, 0.5, 0.06, 0.16, 0.08, 4, 0.27, 2],
  ];
  const KOIP = [[1, 3], [2, 1], [4, 2]];
  const LILY = [
    [0.06, 0.16, 0.1, 1, 0],
    [0.94, 0.12, 0.085, 4, 1],
    [0.92, 0.88, 0.11, 2, 0],
    [0.09, 0.86, 0.09, 5, 1],
    [0.04, 0.52, 0.06, 0.5, 0],
    [0.96, 0.52, 0.055, 3, 0],
  ];
  const DUNES = [
    [0.94, 0.13, 0.42, 0.3],
    [0.8, 0.11, 0.62, 0.75],
    [0.69, 0.09, 0.95, 0.1],
  ];
  const JELLIES = [
    [0.18, 0.32, 0.24, 0, 0.055],
    [0.82, 0.58, 0.21, 2, 0.048],
    [0.36, 0.95, 0.17, 1, 0.064],
    [0.68, 1.24, 0.16, 0, 0.052],
  ];

  const branchY = (b, span, right) => 0.02 + (right ? 0.3 : 0.22) * Math.pow(Math.max(0, b) / span, 1.5);
  function buildBranchFlowers(right) {
    const span = right ? 0.85 : 0.55;
    const out = [];
    for (let k = 0; k < 24; k++) {
      const bs = span * (0.04 + 0.04 * k);
      if (bs > span) break;
      const seed = k + (right ? 0 : 40);
      const r = 0.026 + 0.016 * hash(seed, 9);
      out.push([
        bs + (hash(seed, 8) - 0.5) * 0.05,
        branchY(bs, span, right) + (hash(seed, 7) - 0.5) * 0.11,
        r, r * r, seed, k,
      ]);
    }
    return out;
  }
  const BRANCH_R = buildBranchFlowers(true);
  const BRANCH_L = buildBranchFlowers(false);

  // Reusable column & spatial particle scratch buffers
  let scratchCols = 0;
  let scratchCells = 0;
  let colScratchOwner = "";
  let colF0 = new Float32Array(0);
  let colF1 = new Float32Array(0);
  let colF2 = new Float32Array(0);
  let colF3 = new Float32Array(0);
  let colF4 = new Float32Array(0);
  let colF5 = new Float32Array(0);
  let colI0 = new Int32Array(0);
  let colI1 = new Int32Array(0);
  let partGrid = new Int8Array(0);
  const partDirty = new Int32Array(2048);
  let partDirtyCount = 0;
  let partFullClear = false;
  const partVal = new Float32Array(96);
  const partKind = new Uint8Array(96);

  function ensureColumnScratch(cols) {
    if (cols <= scratchCols) return;
    scratchCols = cols;
    colScratchOwner = "";
    colF0 = new Float32Array(cols);
    colF1 = new Float32Array(cols);
    colF2 = new Float32Array(cols);
    colF3 = new Float32Array(cols);
    colF4 = new Float32Array(cols);
    colF5 = new Float32Array(cols);
    colI0 = new Int32Array(cols);
    colI1 = new Int32Array(cols);
  }

  function clearParticles() {
    if (partFullClear) {
      partGrid.fill(-1);
      partFullClear = false;
    } else {
      for (let k = 0; k < partDirtyCount; k++) partGrid[partDirty[k]] = -1;
    }
    partDirtyCount = 0;
  }

  function ensureParticleGrid(n) {
    if (n > scratchCells) {
      scratchCells = n;
      partGrid = new Int8Array(n).fill(-1);
      partDirtyCount = 0;
      partFullClear = false;
    } else {
      clearParticles();
    }
  }

  function putParticle(cols, rows, ci, cj, idx) {
    if (ci < 0 || ci >= cols || cj < 0 || cj >= rows) return;
    const p = cj * cols + ci;
    if (partGrid[p] === -1) {
      if (partDirtyCount < partDirty.length) partDirty[partDirtyCount++] = p;
      else partFullClear = true;
    }
    partGrid[p] = idx;
  }

  // Unified Audio Band Helper (single-stage punchy smoothing + transient beat detector)
  function ensureAudioState(st) {
    if (st.smBands) return st;
    st.smBands = new Float32Array(24);
    st.eqBars = new Float32Array(64);
    st.eqPeaks = new Float32Array(64);
    st.sparkY = new Float32Array(64);
    st.sparkA = new Float32Array(64);
    st.smEnergy = 0;
    st.smBass = 0;
    st.slowBass = 0;
    st.beat = 0;
    st.smMid = 0;
    st.smMx = 0.5;
    st.smMy = 0.5;
    st.pTravel = 0;
    st.pRing = 0;
    st.pRain = 0;
    st.pWind = 0;
    st.lastT = undefined;
    return st;
  }

  function sampleAudioBand(u, t, o) {
    if (o.ambient) {
      // Silky slow meditative wave for calm non-music copies (zero jumps, zero audio overhead)
      const w1 = 0.5 + 0.5 * Math.sin(u * 5.2 - t * 0.68);
      const w2 = 0.5 + 0.5 * Math.sin(u * 10.5 + t * 0.42 + 1.3);
      const n = noise(u * 3.8 + 1.5, t * 0.24);
      const arch = 0.72 + 0.28 * Math.sin(u * Math.PI);
      return sat((0.18 + 0.34 * w1 + 0.16 * w2 + 0.14 * n) * arch);
    }
    const live = o.eqLive && o.audioBands?.length ? o.audioBands : null;
    const gain = Number.isFinite(o.eqGain) ? o.eqGain : 1;
    if (live) {
      const last = live.length - 1;
      const fi = u * last;
      const i0 = fi | 0;
      const i1 = i0 < last ? i0 + 1 : i0;
      const fr = fi - i0;
      const center = live[i0] * (1 - fr) + live[i1] * fr;
      const left = live[i0 > 0 ? i0 - 1 : 0];
      const right = live[i1 < last ? i1 + 1 : last];
      const raw = left * 0.14 + center * 0.72 + right * 0.14;
      // Non-linear expansion gives crisp kick contrast instead of a flat compressed wall
      const shaped = raw > 0.005 ? Math.pow(sat(raw * 1.12 * gain), 1.22) : 0;
      return sat(shaped + (raw > 0.01 ? 0.03 : 0));
    }
    // Rhythmic fallback: energetic groove while Spotify is playing (even without WASAPI), gentle idle on pause
    const playing = Boolean(o.isPlaying || o.preview);
    const clk = playing && Number.isFinite(o.trackMs) && o.trackMs > 0 ? o.trackMs * 0.001 : t;
    const tempo = playing ? 2.15 : 1.05; // ~129 BPM pulse when playing
    const kickPh = wrap(clk * tempo, 1);
    const kick = Math.exp(-kickPh * 5.2);
    const snarePh = wrap(clk * tempo * 0.5 + 0.5, 1);
    const snare = Math.exp(-snarePh * 6.5);
    const bassPart = (1 - u * 0.82) * (playing ? 0.14 + 0.68 * kick : 0.1 + 0.14 * kick);
    const midPart = Math.sin(u * Math.PI) * (playing ? 0.36 * snare : 0.08) + 0.14 * (0.5 + 0.5 * Math.sin(u * 13 - clk * 3.1));
    const hiPart = u * (playing ? 0.24 * noise(u * 14 + 2.3, clk * 3.6) : 0.06 * noise(u * 10, clk * 1.1));
    return sat((bassPart + midPart + hiPart) * (playing ? 0.92 : 0.65));
  }

  function updateSmooth24(t, o, st) {
    const bands = st.smBands;
    const dt = o.dt;
    if (o.preview || o.ambient) {
      for (let i = 0; i < 24; i++) bands[i] = sampleAudioBand(i / 23, t, o);
    } else {
      const att = 1 - Math.exp(-dt * 26);
      const rel = 1 - Math.exp(-dt * 6.5);
      for (let i = 0; i < 24; i++) {
        const target = sampleAudioBand(i / 23, t, o);
        const cur = bands[i];
        bands[i] = cur + (target - cur) * (target > cur ? att : rel);
      }
    }
    const bass = (bands[0] + bands[1] + bands[2] + bands[3]) * 0.25;
    const mid = (bands[8] + bands[9] + bands[10] + bands[11]) * 0.25;
    st.smBass = o.ambient ? bass * 0.45 : bass;
    st.smMid = o.ambient ? mid * 0.5 : mid;
    if (o.ambient) {
      st.slowBass = st.smBass;
      st.beat = 0;
    } else if (o.preview) {
      st.slowBass = bass * 0.5;
      st.beat = 0.55;
    } else {
      st.slowBass += (bass - st.slowBass) * (1 - Math.exp(-dt * 2.4));
      const onset = sat((bass - st.slowBass) * 3.8);
      if (onset > st.beat) st.beat = onset;
      else st.beat = Math.max(0, st.beat - dt * 2.8);
    }
    return bands;
  }

  function updateEqColumns(cols, XS, A, t, o, st, heightScale, ownerTag) {
    ensureColumnScratch(cols);
    colScratchOwner = ownerTag;
    const dt = o.dt;
    const eqBars = st.eqBars;
    const eqPeaks = st.eqPeaks;
    const sparkY = st.sparkY;
    const sparkA = st.sparkA;
    const isCalm = Boolean(o.ambient);

    const vx0 = o.vx0;
    const vw = o.vw;
    const pad = vw * 0.035;
    const left = vx0 + pad;
    const span = Math.max(0.2, vw - pad * 2);
    const bandsCount = Math.min(40, Math.max(16, Math.round(span * 18)));
    const baseY = 0.87;
    const att = o.preview || isCalm ? 1 : 1 - Math.exp(-dt * 28);
    const rel = o.preview || isCalm ? 1 : 1 - Math.exp(-dt * 6.8);

    let bassSum = 0;
    for (let b = 0; b < bandsCount; b++) {
      const u = b / Math.max(1, bandsCount - 1);
      const h = sampleAudioBand(u, t, o);
      const prev = eqBars[b];
      const smH = o.preview || isCalm ? h : prev + (h - prev) * (h > prev ? att : rel);
      eqBars[b] = smH;
      if (b < 5) bassSum += smH;
      if (isCalm) {
        const decayed = o.preview ? 0 : Math.max(0, eqPeaks[b] - dt * 0.16);
        eqPeaks[b] = smH >= decayed ? smH : decayed;
        sparkA[b] = 0;
      } else {
        const decayed = o.preview ? 0 : Math.max(0, eqPeaks[b] - dt * 0.36);
        if (smH >= decayed) {
          if (!o.preview && smH - decayed > 0.14 && smH > 0.45) {
            sparkY[b] = baseY - smH * heightScale - 0.02;
            sparkA[b] = 1;
          }
          eqPeaks[b] = smH;
        } else {
          eqPeaks[b] = decayed;
        }
        if (!o.preview && sparkA[b] > 0) {
          sparkY[b] -= dt * 0.28;
          sparkA[b] = Math.max(0, sparkA[b] - dt * 1.45);
        } else if (o.preview) {
          sparkA[b] = 0;
        }
      }
    }
    const bass = bassSum * 0.2;
    st.smBass = isCalm ? 0 : bass;
    if (isCalm) {
      st.slowBass = 0;
      st.beat = 0;
    } else if (!o.preview) {
      st.slowBass += (bass - st.slowBass) * (1 - Math.exp(-dt * 2.4));
      const onset = sat((bass - st.slowBass) * 3.8);
      if (onset > st.beat) st.beat = onset;
      else st.beat = Math.max(0, st.beat - dt * 2.8);
    }

    const invSpan = bandsCount / span;
    const ribbonSpeed = isCalm ? t * 0.65 : t * 1.5;
    const ribbonAmp = isCalm ? 0.45 : 0.4 + 0.9 * (st.smEnergy + st.beat * 0.5);
    for (let i = 0; i < cols; i++) {
      const x = XS[i];
      colF5[i] = 0.72 + 0.065 * Math.sin(x * 3.8 - ribbonSpeed) * ribbonAmp;
      const bx = (x - left) * invSpan;
      const b = Math.floor(bx);
      const frac = bx - b;
      if (b < 0 || b >= bandsCount || frac < 0.18 || frac > 0.82) {
        colI0[i] = -1;
      } else {
        const h = eqBars[b];
        const peakH = eqPeaks[b];
        colI0[i] = b;
        colF0[i] = h;
        colF1[i] = baseY - h * heightScale;
        colF2[i] = peakH;
        colF3[i] = baseY - sat(peakH + 0.025) * heightScale;
        colF4[i] = h * 0.17;
      }
    }
  }

  // Custom media grid sampler with Bayer 4x4 dithering + 5-bit RGB LUT + 2x4 Subpixel Braille
  let sampleCanvas = null;
  let sampleCtx = null;

  // PERF-2026-12-12: works on the page (canvas element) and inside the scene Worker (OffscreenCanvas).
  function makeCanvas(w, h) {
    if (typeof document !== "undefined" && document.createElement) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    }
    return new OffscreenCanvas(w, h);
  }

  // Intrinsic size of <video>, <img>, ImageBitmap, VideoFrame or canvas.
  function sourceSize(s) {
    if (!s) return [0, 0];
    return [
      s.videoWidth || s.naturalWidth || s.displayWidth || s.width || 0,
      s.videoHeight || s.naturalHeight || s.displayHeight || s.height || 0,
    ];
  }
  let sampleCacheKey = "";
  let sampleBuf = null;
  let lutKey = "";
  const colorLut = new Uint8Array(32768);

  function ensureColorLut(palRgb) {
    const key = palRgb.map((c) => `${c[0]},${c[1]},${c[2]}`).join("|");
    if (key === lutKey) return colorLut;
    lutKey = key;
    const pn = palRgb.length;
    for (let r5 = 0; r5 < 32; r5++) {
      const r = (r5 << 3) | 4;
      for (let g5 = 0; g5 < 32; g5++) {
        const g = (g5 << 3) | 4;
        const baseIdx = (r5 << 10) | (g5 << 5);
        for (let b5 = 0; b5 < 32; b5++) {
          const b = (b5 << 3) | 4;
          let best = 0;
          let bd = 1e9;
          for (let k = 0; k < pn; k++) {
            const dr = r - palRgb[k][0];
            const dg = g - palRgb[k][1];
            const db = b - palRgb[k][2];
            const d = dr * dr + dg * dg + db * db;
            if (d < bd) { bd = d; best = k; }
          }
          colorLut[baseIdx | b5] = best;
        }
      }
    }
    return colorLut;
  }

  // Braille dot bit positions for (dx in 0..1, dy in 0..3)
  const BRAILLE_BITS = [0x01, 0x08, 0x02, 0x10, 0x04, 0x20, 0x40, 0x80];

  function sampleCustomGrid(source, cols, rows, cellAspect, palRgb, version, subpixelBraille, holdVideo) {
    if (cols <= 0 || rows <= 0 || !palRgb?.length) return null;
    // PERF-2026-12-12: in the Worker a video frame arrives only with some draws; keep the last grid in between.
    if (!source) {
      return holdVideo && sampleBuf && sampleBuf.cols === cols && sampleBuf.rows === rows && sampleBuf.braille === subpixelBraille
        ? sampleBuf
        : null;
    }
    const isVideo = source.tagName === "VIDEO" || Boolean(holdVideo);
    const [sw, sh] = sourceSize(source);
    if (!sw || !sh) return null;
    if (source.tagName === "VIDEO" && source.readyState < 2) {
      return sampleBuf && sampleBuf.cols === cols && sampleBuf.rows === rows && sampleBuf.braille === subpixelBraille
        ? sampleBuf
        : null;
    }
    const key = `${cols}|${rows}|${version}|${palRgb.length}|${subpixelBraille ? 1 : 0}`;
    if (!isVideo && sampleCacheKey === key && sampleBuf) return sampleBuf;
    if (!sampleCanvas) {
      sampleCanvas = makeCanvas(1, 1);
      sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    }
    if (!sampleCtx) return null;

    const sampleW = subpixelBraille ? cols * 2 : cols;
    const sampleH = subpixelBraille ? rows * 4 : rows;
    if (sampleCanvas.width !== sampleW || sampleCanvas.height !== sampleH) {
      sampleCanvas.width = sampleW;
      sampleCanvas.height = sampleH;
    }
    const targetAspect = (cols * (cellAspect || 0.66)) / rows;
    const srcAspect = sw / sh;
    let sx = 0;
    let sy = 0;
    let cw = sw;
    let ch = sh;
    if (srcAspect > targetAspect) {
      cw = sh * targetAspect;
      sx = (sw - cw) * 0.5;
    } else {
      ch = sw / targetAspect;
      sy = (sh - ch) * 0.5;
    }
    try {
      sampleCtx.drawImage(source, sx, sy, cw, ch, 0, 0, sampleW, sampleH);
    } catch {
      return null;
    }
    let px;
    try {
      px = sampleCtx.getImageData(0, 0, sampleW, sampleH).data;
    } catch {
      return null;
    }
    const n = cols * rows;
    if (!sampleBuf || sampleBuf.cols !== cols || sampleBuf.rows !== rows) {
      sampleBuf = {
        cols, rows, braille: subpixelBraille,
        lum: new Float32Array(n),
        idx: new Uint8Array(n),
        mask: new Uint8Array(n),
      };
    }
    sampleBuf.braille = subpixelBraille;
    const { lum, idx, mask } = sampleBuf;
    const lut = ensureColorLut(palRgb);

    if (subpixelBraille) {
      const inv255 = 1 / 255;
      const stride = sampleW * 4;
      for (let j = 0, p = 0; j < rows; j++) {
        const py0 = j * 4;
        for (let i = 0; i < cols; i++, p++) {
          const px0 = i * 2;
          let m = 0;
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          let lit = 0;
          let avgL = 0;
          let bitIdx = 0;
          for (let dy = 0; dy < 4; dy++) {
            const rowOff = (py0 + dy) * stride + px0 * 4;
            const bRow = ((py0 + dy) & 3) << 2;
            for (let dx = 0; dx < 2; dx++, bitIdx++) {
              const o = rowOff + dx * 4;
              const r = px[o];
              const g = px[o + 1];
              const b = px[o + 2];
              const lv = (0.2126 * r + 0.7152 * g + 0.0722 * b) * inv255;
              avgL += lv;
              if (lv > BAYER4[bRow | ((px0 + dx) & 3)] * 0.92 + 0.04) {
                m |= BRAILLE_BITS[bitIdx];
                rSum += r;
                gSum += g;
                bSum += b;
                lit++;
              }
            }
          }
          mask[p] = m;
          lum[p] = avgL * 0.125;
          if (lit > 0) {
            const inv = 1 / lit;
            const ar = (rSum * inv) | 0;
            const ag = (gSum * inv) | 0;
            const ab = (bSum * inv) | 0;
            idx[p] = lut[((ar >> 3) << 10) | ((ag >> 3) << 5) | (ab >> 3)];
          } else {
            idx[p] = 0;
          }
        }
      }
    } else {
      const inv255 = 1.12 / 255;
      for (let j = 0, p = 0, offset = 0; j < rows; j++) {
        const bRow = (j & 3) << 2;
        for (let i = 0; i < cols; i++, p++, offset += 4) {
          const r = px[offset];
          const g = px[offset + 1];
          const b = px[offset + 2];
          // Ordered Bayer 4x4 dithering softens quantization bands cleanly
          const dither = (BAYER4[bRow | (i & 3)] - 0.5) * 0.085;
          const lv = (0.2126 * r + 0.7152 * g + 0.0722 * b) * inv255 + dither;
          lum[p] = lv > 1 ? 1 : lv < 0.05 ? 0.05 : lv;
          idx[p] = lut[((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)];
        }
      }
    }
    if (!isVideo) sampleCacheKey = key;
    return sampleBuf;
  }

  // Per-frame cached state for Koi, Jellyfish, Fireflies, Lanterns, Campfire
  const koiFish = [0, 1, 2].map(() => ({ cx: 0, cy: 0, ca: 1, sa: 0, invHalfL: 1, maxR2: 0, phase: 0, amp: 0, p0: 1, p1: 3 }));
  const koiLilies = LILY.map(() => ({ x: 0, y: 0, r: 0, r2: 0, rot: 0, flower: 0, fR2: 0, rimR2: 0 }));
  const koiRipples = [0, 1, 2, 3, 4].map(() => ({ x: 0, y: 0, rMin2: 0, rMax2: 0, alpha: 0 }));
  const jellyState = JELLIES.map(() => ({ cx: 0, cy: 0, s: 0.2, pulse: 0, c: 0, bellR2: 0 }));
  const lanternState = Array.from({ length: 14 }, () => ({ x: 0, y: 0, s: 0.03, sw: 0.025, sh: 0.034, gr2: 0.005, invGr: 15, warm: 0 }));
  const fireflyPos = Array.from({ length: 34 }, () => ({ x: 0, y: 0, glow: 0 }));
  const emberPos = Array.from({ length: 32 }, () => ({ x: 0, y: 0, life: 0 }));
  const radarBlips = Array.from({ length: 12 }, () => ({ x: 0, y: 0, glow: 0, hot: 0 }));
  const cyberTraffic = Array.from({ length: 8 }, () => ({ x: 0, y: 0, len: 0.1, dir: 1, col: 2 }));
  const gliderBirds = Array.from({ length: 5 }, () => ({ x: 0, y: 0, g: 12 }));

  // Per-column cached arrays for Aurora, Dunes, Audio Waves
  let layerCols = 0;
  let aurHem = new Float32Array(0);
  let aurFac = new Float32Array(0);
  let aurFar = new Float32Array(0);
  let aurNear = new Float32Array(0);
  let aurGeomKey = "";
  let duneH = new Float32Array(0);
  let duneS = new Float32Array(0);
  let waveY = new Float32Array(0);
  let rainGeomKey = "";
  let retroGeomKey = "";
  let snowGeomKey = "";
  let catGeomKey = "";
  let cyberGeomKey = "";
  let forestGeomKey = "";

  function ensureLayerScratch(cols) {
    if (cols <= layerCols) return;
    layerCols = cols;
    aurHem = new Float32Array(cols * 3);
    aurFac = new Float32Array(cols * 3);
    aurFar = new Float32Array(cols);
    aurNear = new Float32Array(cols);
    duneH = new Float32Array(cols * 3);
    duneS = new Float32Array(cols * 3);
    waveY = new Float32Array(cols * 6);
    aurGeomKey = "";
  }

  const RENDERERS = {
    // ---- 6 music-reactive scenes added 2026-12-12 (AUDIO-SCENES-2026-12-12) ----------------------
    // All take the spectrum from updateSmooth24() in pre(): this.bands (24 smoothed bands), st.smBass,
    // st.beat. Their "· тихий" copies run the same renderer with o.ambient (slow waves, no beat).

    // Equalizer City: building heights follow the spectrum, windows light up with loudness
    city: {
      pal: ["#ffffff", "#ffe08a", "#ff7ac8", "#9b7bff", "#3fd0ff", "#1b1838", "#0c0a1c", "#2a2450"],
      ink: "#06050e",
      inkA: 0.36,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#06051a"], [0.6, "#160f33"], [0.9, "#241640"], [1, "#09071a"]]);
        glow(g, w * 0.8, h * 0.2, h * 0.3, "#ffe08a18");
      },
      pre(t, A, o, st) {
        this.bands = updateSmooth24(t, o, st);
        this.bass = st.smBass;
        this.beat = st.beat;
        this.moonX = o.vx0 + o.vw * 0.82;
        this.moonR2 = (0.045 + 0.02 * this.bass + 0.012 * this.beat) ** 2;
        this.flick = Math.floor(t * 4);
        this.tw = t * 1.8;
        this.tRip = st.pRain * 2;
      },
      f(x, y, t, A, o, i, j) {
        const ground = 0.9;
        const u = (x - o.vx0) / o.vw;
        if (y < ground) {
          const inside = u >= 0 && u < 1;
          const bPos = (inside ? u : wrap(u, 1)) * 24;
          const bIdx = bPos | 0;
          const frac = bPos - bIdx;
          const amp = inside ? this.bands[bIdx] : 0.15 + 0.2 * hash(bIdx, 4);
          const roof = ground - (0.1 + 0.58 * amp + (inside ? 0.04 * this.beat : 0));
          if (frac > 0.1 && frac < 0.9 && y > roof) {
            if (y - roof < o.ch) {
              o.v = 0.95;
              o.c = 2 + (bIdx % 3);
              o.g = 3;
              return;
            }
            o.t = 1;
            const lit = (i & 1) === 0 && (j & 1) === 0 && hash(i, j + this.flick) < 0.18 + 0.7 * amp;
            o.c = lit ? 1 : (bIdx & 1) ? 5 : 7;
            return;
          }
          const mdx = x - this.moonX;
          const mdy = y - 0.2;
          const md2 = mdx * mdx + mdy * mdy;
          if (md2 < this.moonR2) {
            o.t = 1;
            o.c = 1;
            return;
          }
          if (md2 < this.moonR2 * 3.2) {
            o.v = 0.3 + 0.3 * this.beat;
            o.c = 1;
            return;
          }
          const s = hash(i, j);
          if (s > 0.985) {
            o.v = (0.3 + 0.5 * s) * (0.55 + 0.45 * Math.sin(this.tw + s * 70)) + 0.2 * this.beat;
            o.c = s > 0.995 ? 0 : 4;
            o.g = s > 0.995 ? 6 : 1;
          }
          return;
        }
        // Wet street: reflected neon smears
        const ru = wrap(u + 0.004 * Math.sin(y * 120 - this.tRip), 1);
        const amp = this.bands[(ru * 24) | 0];
        const ripple = Math.sin(y * 140 - this.tRip * 3 + x * 9);
        if (ripple > 0.2) {
          o.v = (0.2 + 0.55 * amp) * (1 - (y - ground) * 6);
          o.c = 2 + (((ru * 24) | 0) % 3);
          o.g = 3;
          return;
        }
        o.t = 1;
        o.c = 6;
      },
    },

    // Bass Speaker: a pumping cone (accent colour), surround and frame; beats send shock rings out
    speaker: {
      pal: accentPalette("#ff6b6b"),
      ink: "#07060a",
      inkA: 0.32,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#ff6b6b";
        grad(g, w, h, [[0, "#060508"], [0.5, mixHex("#0b0910", base, 0.12)], [1, "#050407"]]);
        glow(g, w * 0.5, h * 0.52, h * 0.55, base + "20");
      },
      pre(t, A, o, st) {
        this.bands = updateSmooth24(t, o, st);
        this.bass = st.smBass;
        this.beat = st.beat;
        this.cx = o.vcx;
        this.cy = 0.52;
        this.R = 0.3 * (1 + 0.07 * this.bass + 0.05 * this.beat);
        this.invR = 1 / this.R;
        this.pump = st.pTravel * 4;
        this.shock = 0.32 + wrap(st.pRing * 1.3, 1) * 0.6;
      },
      f(x, y, t, A, o, i, j) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        const r = d * this.invR;
        const light = sat(0.5 + (-dx - dy) * this.invR * 0.6);
        if (r < 0.2) {
          o.t = 1;
          o.c = light > 0.62 ? 5 : light > 0.4 ? 4 : 3;
          return;
        }
        if (r < 0.74) {
          const ridge = Math.sin(r * 42 - this.pump);
          o.v = sat(0.25 + 0.3 * (ridge > 0.4 ? 1 : 0) + 0.35 * light + 0.25 * this.bass);
          o.c = ridge > 0.4 ? 3 : 2;
          return;
        }
        if (r < 0.86) {
          o.v = 0.3 + 0.55 * light;
          o.c = light > 0.55 ? 4 : 1;
          o.g = 15;
          return;
        }
        if (r < 1) {
          const screw = Math.abs(Math.abs(dx) - Math.abs(dy)) < o.cw && r > 0.9 && r < 0.96;
          o.t = 1;
          o.c = screw ? 5 : 0;
          return;
        }
        const sr = Math.abs(d - this.R * (1 + this.shock));
        if (sr < o.ch * 0.8) {
          o.v = (0.25 + 0.6 * this.beat) * (1 - this.shock * 0.7);
          o.c = 3;
          o.g = 1;
          return;
        }
        if (((i + j) & 1) === 0 && hash(i, j) > 0.55) {
          o.v = 0.08 + 0.1 * this.bass;
          o.c = 1;
          o.g = 1;
        }
      },
    },

    // Vinyl Groove: a spinning record, glowing label, tonearm and a spectrum ring around the disc
    vinyl: {
      pal: ["#ffffff", "#d9d9e3", "#8a8aa3", "#3b3b4f", "#17171f", "#ff5c8a", "#ffd166", "#5cd1ff"],
      ink: "#050508",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#0a0910"], [0.5, "#120f1c"], [1, "#07060b"]]);
        glow(g, w * 0.46, h * 0.52, h * 0.5, "#ff5c8a12");
      },
      pre(t, A, o, st) {
        this.bands = updateSmooth24(t, o, st);
        this.bass = st.smBass;
        this.beat = st.beat;
        this.cx = o.vcx - 0.04;
        this.cy = 0.52;
        this.R = 0.32;
        this.spin = st.pTravel * 2.2;
        const px = this.cx + this.R * 1.18;
        const py = this.cy - this.R * 0.98;
        const sx = this.cx + this.R * 0.52;
        const sy = this.cy - this.R * 0.22;
        this.arm = { px, py, sx, sy, vx: sx - px, vy: sy - py, len2: (sx - px) ** 2 + (sy - py) ** 2 };
      },
      f(x, y, t, A, o, i, j) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        const a = this.arm;
        const ax = x - a.px;
        const ay = y - a.py;
        const k = sat((ax * a.vx + ay * a.vy) / a.len2);
        const ex = ax - a.vx * k;
        const ey = ay - a.vy * k;
        if (ex * ex + ey * ey < (o.ch * 0.5) ** 2) {
          o.t = 1;
          o.c = 2;
          return;
        }
        if (ax * ax + ay * ay < 0.0011) {
          o.t = 1;
          o.c = 3;
          return;
        }
        const R = this.R;
        if (d < R) {
          if (d < R * 0.05) {
            o.t = 1;
            o.c = 4;
            return;
          }
          if (d < R * 0.33) {
            o.t = 1;
            o.c = this.beat > 0.5 ? 6 : 5;
            return;
          }
          const ang = Math.atan2(dy, dx);
          const sheen = Math.cos(2 * (ang - this.spin));
          if (sheen > 0.9) {
            o.v = 0.25 + (sheen - 0.9) * 5;
            o.c = 1;
            o.g = 2;
            return;
          }
          if (Math.abs(d - R * 0.62) < o.ch * 0.4 || Math.abs(d - R * 0.82) < o.ch * 0.4) {
            o.v = 0.35;
            o.c = 2;
            o.g = 1;
            return;
          }
          if (Math.sin(d * 150) > 0.75) {
            o.v = 0.2;
            o.c = 3;
            o.g = 1;
          }
          return;
        }
        if (d < R + 0.24) {
          const ang = wrap(Math.atan2(dy, dx) + this.spin * 0.15, TWO_PI);
          const bPos = (ang / TWO_PI) * 24;
          const bIdx = bPos | 0;
          const amp = this.bands[bIdx];
          const outer = R + 0.02 + amp * 0.2 + this.beat * 0.03;
          if (d < outer && Math.abs(bPos - bIdx - 0.5) < 0.32) {
            const kk = (d - R) / (outer - R);
            o.v = sat(0.5 + 0.5 * amp);
            o.c = kk > 0.75 ? 5 : 7;
            return;
          }
        }
        const s = hash(i * 11 + 3, j * 7 + 5);
        if (s > 0.99) {
          o.v = 0.2 + 0.3 * this.bass;
          o.c = 2;
          o.g = 1;
        }
      },
    },

    // Oscilloscope: a green CRT trace built from the spectrum, graticule and phosphor glow
    oscillo: {
      pal: ["#eaffea", "#9dff9d", "#39ff6a", "#13a63d", "#0b5a24", "#062b13"],
      ink: "#010703",
      inkA: 0.3,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#020a05"], [0.5, "#04140a"], [1, "#020a05"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.6, "#39ff6a14");
      },
      pre(t, A, o, st) {
        const bands = updateSmooth24(t, o, st);
        this.beat = st.beat;
        this.bass = st.smBass;
        const cols = st.cols || 0;
        if (!this.wy || this.wy.length !== cols) this.wy = new Float32Array(cols);
        const xs = st.X;
        const ph = st.pTravel * 3.2;
        const a1 = (bands[0] + bands[1] + bands[2]) / 3;
        const a2 = (bands[5] + bands[6] + bands[7]) / 3;
        const a3 = (bands[11] + bands[12] + bands[13]) / 3;
        const a4 = (bands[18] + bands[19] + bands[20]) / 3;
        for (let c = 0; c < cols; c++) {
          const x = xs ? xs[c] : c / Math.max(1, cols);
          this.wy[c] = 0.5
            + 0.17 * a1 * Math.sin(x * 4 - ph)
            + 0.08 * a2 * Math.sin(x * 11 + ph * 1.7)
            + 0.04 * a3 * Math.sin(x * 23 - ph * 2.3)
            + 0.025 * a4 * Math.sin(x * 47 + ph * 3.1);
        }
      },
      f(x, y, t, A, o, i, j) {
        const wy = this.wy ? this.wy[i] : 0.5;
        const d = Math.abs(y - wy);
        if (d < o.ch * 0.6) {
          o.v = 1;
          o.c = this.beat > 0.5 ? 0 : 1;
          return;
        }
        if (d < o.ch * 2.4) {
          o.v = (1 - d / (o.ch * 2.4)) * (0.35 + 0.3 * this.bass);
          o.c = 3;
          return;
        }
        const gx = i % 8 === 0;
        const gy = j % 6 === 0;
        if (gx || gy) {
          const axis = Math.abs(y - 0.5) < o.ch * 0.5 || Math.abs(x - o.vcx) < o.cw * 0.5;
          o.v = axis ? 0.5 : 0.3;
          o.c = axis ? 3 : 4;
          o.g = gx && gy ? 5 : 1;
          return;
        }
        if (hash(i, j + Math.floor(t * 20)) > 0.996) {
          o.v = 0.2;
          o.c = 4;
          o.g = 1;
        }
      },
    },

    // Audio Flames: a fire whose tongues follow the spectrum; beats throw sparks up
    flames: {
      pal: ["#fff7d6", "#ffe08a", "#ffb347", "#ff6a2b", "#d83a2a", "#7a1f2a", "#2a0f14"],
      ink: "#0a0405",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#070304"], [0.6, "#140607"], [1, "#2a0c08"]]);
        glow(g, w * 0.5, h * 1.05, h * 0.6, "#ff6a2b30");
      },
      pre(t, A, o, st) {
        this.bands = updateSmooth24(t, o, st);
        this.bass = st.smBass;
        this.beat = st.beat;
        this.flow = st.pRain * 1.4;
        this.tSpark = t * 0.3;
      },
      f(x, y, t, A, o, i, j) {
        const u = sat((x - o.vx0) / o.vw);
        const p = u * 23;
        const i0 = p | 0;
        const fr = p - i0;
        const amp = this.bands[i0] * (1 - fr) + this.bands[i0 < 23 ? i0 + 1 : 23] * fr;
        const H = 0.14 + 0.62 * amp + 0.07 * this.beat;
        const top = 1 - H;
        if (y > top - 0.08) {
          const n = noise(x * 8, y * 6 + this.flow);
          const heat = (y - top) / H + (n - 0.5) * 0.5;
          if (heat > 0.05) {
            o.v = sat(0.3 + 0.7 * heat);
            o.c = heat > 0.9 ? 0 : heat > 0.7 ? 1 : heat > 0.5 ? 2 : heat > 0.32 ? 3 : heat > 0.18 ? 4 : 5;
            return;
          }
        }
        const col = Math.floor(x * 30);
        if (hash(col, 3) > 0.55) {
          const sy = 1 - wrap(this.tSpark * (0.7 + hash(col, 4)) + hash(col, 5), 1.1);
          if (Math.abs(y - sy) < o.ch * 0.6 && sy < top) {
            o.v = 0.35 + 0.6 * this.beat;
            o.c = 1;
            o.g = 1;
            return;
          }
        }
        if (hash(i * 3, j * 5 + 2) > 0.994) {
          o.v = 0.15;
          o.c = 4;
          o.g = 1;
        }
      },
    },

    // Disco Floor: perspective floor tiles flash on beats, a mirror ball throws rotating beams
    disco: {
      pal: ["#ffffff", "#ff5ca8", "#ffd166", "#5ef2b6", "#5cd1ff", "#b388ff", "#1b1430", "#3a2e5c"],
      ink: "#06040c",
      inkA: 0.36,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#07050f"], [0.55, "#120c24"], [0.58, "#1c1236"], [1, "#0a0716"]]);
        glow(g, w * 0.5, h * 0.2, h * 0.35, "#ffffff10");
      },
      pre(t, A, o, st) {
        this.bands = updateSmooth24(t, o, st);
        this.bass = st.smBass;
        this.beat = st.beat;
        if (o.ambient) {
          this.counter = Math.floor(t * 0.8);
        } else {
          if (this.beat > 0.55 && !this.latch) {
            this.counter = (this.counter || 0) + 1;
            this.latch = true;
          } else if (this.beat < 0.25) {
            this.latch = false;
          }
          this.counter = this.counter || 0;
        }
        this.bx = o.vcx;
        this.by = 0.2;
        this.rot = st.pWind * 6;
        this.facet = Math.floor(t * 5);
      },
      f(x, y, t, A, o, i, j) {
        const horizon = 0.56;
        if (y > horizon + 0.02) {
          const z = 1 / (y - horizon + 0.02);
          const fx = (x - this.bx) * z * 0.55;
          const fz = z * 0.9;
          const ix = Math.floor(fx);
          const iz = Math.floor(fz);
          const ex = fx - ix;
          const ez = fz - iz;
          if (ex < 0.07 || ez < 0.07 * z * 0.3) {
            o.v = 0.25;
            o.c = 7;
            return;
          }
          const band = this.bands[((ix & 7) * 3) % 24];
          const lit = hash(ix + 31, iz + this.counter) < 0.2 + 0.55 * band;
          if (lit) {
            o.t = 1;
            o.c = 1 + (((ix * 7 + iz * 13 + this.counter) % 5) + 5) % 5;
            return;
          }
          o.v = 0.12;
          o.c = 6;
          return;
        }
        const dx = x - this.bx;
        const dy = y - this.by;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.0049) {
          o.t = 1;
          o.c = ((i + j + this.facet) & 3) === 0 ? 0 : ((i + j) & 1) ? 7 : 4;
          return;
        }
        if (Math.abs(dx) < o.cw * 0.4 && y < this.by - 0.07) {
          o.v = 0.5;
          o.c = 7;
          o.g = 16;
          return;
        }
        const ang = Math.atan2(dy, dx);
        for (let k = 0; k < 4; k++) {
          const diff = wrap(ang - this.rot - k * (Math.PI / 2) + Math.PI, TWO_PI) - Math.PI;
          if (Math.abs(diff) < 0.035 && dy > 0) {
            o.v = sat((0.3 + 0.55 * this.beat + 0.2 * this.bass) * (1 - Math.sqrt(d2) * 1.1));
            o.c = 1 + k;
            return;
          }
        }
        if (hash(i + this.counter * 3, j) > 0.992) {
          o.v = 0.3 + 0.5 * this.beat;
          o.c = 0;
          o.g = 6;
        }
      },
    },

    // ---- 12 calm scenes added 2026-12-12 (SCENES-2026-12-12) ------------------------------------
    // Rules kept for all of them: per-frame values live in pre(), f() stays O(1) with at most 2-3
    // noise() calls per cell, palette indices stay inside pal.

    // Coral Reef: sun rays through water, swaying kelp, rising bubbles, coral mounds on sand
    coral: {
      pal: ["#eafcff", "#8be9f0", "#3fb6c9", "#1f6f9a", "#ff8fa3", "#ffb86b", "#7ee081", "#0b2e4a"],
      ink: "#04121f",
      inkA: 0.36,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#0d5578"], [0.45, "#08304f"], [1, "#03131f"]]);
        glow(g, w * 0.5, 0, h * 0.7, "#8be9f02a");
      },
      pre(t) {
        this.tRay = t * 0.35;
        this.tKelp = t * 0.9;
        this.tBub = t * 0.11;
      },
      f(x, y, t, A, o, i, j) {
        const floorY = 0.86 + 0.03 * Math.sin(x * 3.3 + 1.2);
        const mound = floorY - 0.13 * sm(0.52, 0.82, noise(x * 4.3, 3.1));
        if (y > mound) {
          if (y < floorY) {
            o.t = 1;
            o.c = noise(x * 11, y * 11) > 0.5 ? 4 : 5;
            return;
          }
          const sand = noise(x * 14, y * 22);
          o.v = 0.16 + sand * 0.22;
          o.c = sand > 0.6 ? 5 : 7;
          return;
        }
        const kx = x * 9 + 0.28 * Math.sin(y * 6 + this.tKelp + x * 3) * (1 - y);
        const kCol = Math.floor(kx);
        const kTop = 0.42 + 0.3 * hash(kCol, 2);
        if (hash(kCol, 1) > 0.62 && y > kTop && Math.abs(kx - kCol - 0.5) < 0.07) {
          o.v = 0.55 + 0.35 * sm(kTop, 0.9, y);
          o.c = 6;
          o.g = 16;
          return;
        }
        const bCol = Math.floor(x * 14);
        if (hash(bCol, 5) > 0.8) {
          const by = 1 - wrap(this.tBub * (0.6 + hash(bCol, 6)) + hash(bCol, 7), 1.15);
          const bx = (bCol + 0.5) / 14 + 0.008 * Math.sin(by * 30 + bCol);
          if (Math.abs(y - by) < o.ch * 0.6 && Math.abs(x - bx) < o.cw * 0.7) {
            o.v = 0.85;
            o.c = 0;
            o.g = 15;
            return;
          }
        }
        const ray = Math.sin((x + y * 0.42) * 11 + Math.sin(this.tRay) * 0.7);
        if (ray > 0.72) {
          const k = (ray - 0.72) * 3.5 * (1 - y) * (0.75 + 0.25 * Math.sin(this.tRay * 1.7 + x * 4));
          if (k > 0.06) {
            o.v = sat(k) * 0.6;
            o.c = 1;
            return;
          }
        }
        if (hash(i * 3 + 1, j * 7 + 2) > 0.992) {
          o.v = 0.3;
          o.c = 1;
          o.g = 1;
        }
      },
    },

    // Thunderstorm: rolling clouds, slanted rain, lightning double-flash over a city
    storm: {
      pal: ["#ffffff", "#d6e4ff", "#8fa8d8", "#4d5f8a", "#2a3352", "#141a2c", "#ffe9a8"],
      ink: "#05070d",
      inkA: 0.4,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#0a0d18"], [0.6, "#121829"], [1, "#07090f"]]);
      },
      pre(t, A, o) {
        const period = 7.3;
        const cycle = Math.floor(t / period);
        const phase = t - cycle * period;
        this.flash = phase < 0.08 ? 1 : phase < 0.14 ? 0.25 : phase < 0.22 ? 0.85 : phase < 0.4 ? 0.2 : 0;
        this.seed = cycle;
        this.boltX = o.vx0 + o.vw * (0.18 + 0.64 * hash(cycle, 1));
        this.tRain = t * 1.9;
        this.tCloud = t * 0.04;
      },
      f(x, y, t, A, o, i, j) {
        const bCol = Math.floor(x * 18);
        const roof = 0.76 + 0.14 * hash(bCol, 3);
        if (y > roof) {
          o.t = 1;
          if ((i & 1) === 0 && hash(i, j) > 0.86 && y > roof + o.ch) {
            o.c = 6;
            return;
          }
          o.c = this.flash > 0.5 ? 4 : 5;
          return;
        }
        if (this.flash > 0.5) {
          const bx = this.boltX + (noise(y * 9, this.seed * 3.7) - 0.5) * 0.16 * y;
          if (Math.abs(x - bx) < o.cw * 0.8) {
            o.v = 1;
            o.c = 0;
            o.g = (j & 1) ? 17 : 18;
            return;
          }
        }
        if (y < 0.5) {
          const c = noise(x * 2.2 + this.tCloud, y * 4.2);
          const d = sm(0.45, 0.8, c) * (1 - y * 1.8);
          if (d > 0.05) {
            o.v = d * (0.5 + 0.5 * this.flash);
            o.c = this.flash > 0.3 ? 1 : 3;
            return;
          }
        }
        const col = Math.floor((x + y * 0.28) * 46);
        if (hash(col, 4) > 0.5) {
          const drop = wrap(y + this.tRain * (0.8 + hash(col, 1) * 0.5) + hash(col, 2), 1);
          if (drop < 0.05) {
            o.v = 0.42 + this.flash * 0.4;
            o.c = 2;
            o.g = 17;
            return;
          }
        }
        if (this.flash > 0.5 && hash(i, j + 7) > 0.7) {
          o.v = 0.12;
          o.c = 1;
        }
      },
    },

    // Mirror Lake: snowy peaks, moon and stars mirrored in rippling water
    lake: {
      pal: ["#ffffff", "#cfe3ff", "#8db3e8", "#4f6fa8", "#2b3f6b", "#121b33", "#ffd9a0"],
      ink: "#050a16",
      inkA: 0.4,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#050814"], [0.5, "#0e1a33"], [0.56, "#0b1528"], [1, "#050a16"]]);
        glow(g, w * 0.7, h * 0.18, h * 0.3, "#ffd9a01c");
      },
      pre(t, A, o) {
        this.moonX = o.vx0 + o.vw * 0.72;
        this.moonY = 0.17;
        this.tRip = t * 2.2;
        this.tw = t * 1.6;
      },
      // Sky above the horizon; reused for the reflection with mirrored coordinates.
      sky(x, y, o, i, j) {
        const ridge = 0.2 + 0.22 * noise(x * 2.3, 4.2) + 0.07 * noise(x * 6.1, 9.3);
        if (y > ridge) {
          o.t = 1;
          o.c = y - ridge < 0.035 && ridge < 0.36 ? 1 : noise(x * 9, y * 14) > 0.62 ? 3 : 4;
          return;
        }
        const dx = x - this.moonX;
        const dy = y - this.moonY;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.0034) {
          o.t = 1;
          o.c = noise(dx * 40, dy * 40) > 0.63 ? 1 : 6;
          return;
        }
        if (d2 < 0.012) {
          o.v = (1 - Math.sqrt(d2) / 0.11) * 0.4;
          o.c = 6;
          return;
        }
        const s = hash(i, j);
        if (s > 0.986) {
          o.v = (0.35 + 0.6 * s) * (0.6 + 0.4 * Math.sin(this.tw + s * 90));
          o.c = s > 0.996 ? 0 : 2;
          o.g = s > 0.996 ? 6 : 1;
        }
      },
      f(x, y, t, A, o, i, j) {
        const horizon = 0.56;
        if (y <= horizon) {
          this.sky(x, y, o, i, j);
          return;
        }
        const depth = y - horizon;
        const xr = x + 0.014 * Math.sin(y * 85 - this.tRip) * depth * 4;
        const jr = Math.max(0, Math.round((2 * horizon - y) / o.ch));
        this.sky(xr, 2 * horizon - y, o, i, jr);
        const dim = 0.62 - depth * 0.6;
        if (o.t) {
          o.t = 0;
          o.v = (o.c === 1 || o.c === 6 ? 0.6 : 0.34) * dim + 0.06;
        } else {
          o.v *= dim;
        }
        if (Math.abs(x - this.moonX) < 0.05 + depth * 0.25 && Math.sin(y * 120 - this.tRip * 1.5 + x * 30) > 0.55) {
          o.v = Math.max(o.v, 0.45 * (1 - depth * 1.6));
          o.c = 6;
          o.g = 3;
        }
      },
    },

    // Desert Night: pyramids under a crescent moon, Milky Way, rippled dunes
    pyramids: {
      pal: ["#fff6dc", "#ffe2a3", "#e8b46a", "#b07a3c", "#6b4423", "#2c1d14", "#9fb8ff"],
      ink: "#0b0806",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#060714"], [0.55, "#141a33"], [0.64, "#2a2230"], [1, "#120c0a"]]);
        glow(g, w * 0.78, h * 0.16, h * 0.26, "#fff6dc18");
      },
      pre(t, A, o) {
        const p = (k, h, s) => ({ cx: o.vx0 + o.vw * k, apex: 0.66 - h, slope: s });
        this.pyr = this.pyr || [];
        this.pyr[0] = p(0.3, 0.3, 1.05);
        this.pyr[1] = p(0.55, 0.21, 1.05);
        this.pyr[2] = p(0.72, 0.12, 1.05);
        this.moonX = o.vx0 + o.vw * 0.8;
        this.tw = t * 1.4;
        this.tSand = t * 0.05;
      },
      f(x, y, t, A, o, i, j) {
        const dune = 0.66 + 0.035 * Math.sin(x * 3.1 + 1) + 0.015 * noise(x * 5, 2);
        for (let k = 0; k < 3; k++) {
          const p = this.pyr[k];
          const half = (y - p.apex) * p.slope * 0.62;
          const dx = x - p.cx;
          if (y >= p.apex && y <= dune + 0.02 && Math.abs(dx) <= half) {
            if (Math.abs(Math.abs(dx) - half) < o.cw * 0.9) {
              o.v = 0.8;
              o.c = 1;
              o.g = dx < 0 ? 17 : 18;
              return;
            }
            o.t = 1;
            o.c = dx > 0 ? 2 : 4;
            return;
          }
        }
        if (y > dune) {
          const ripple = Math.sin(x * 22 + y * 70 + noise(x * 3, y * 6) * 4 + this.tSand);
          o.v = 0.14 + (ripple > 0.6 ? 0.25 : 0) + 0.1 * noise(x * 12, y * 30);
          o.c = ripple > 0.6 ? 3 : 4;
          if (ripple > 0.6) o.g = 3;
          return;
        }
        const mdx = x - this.moonX;
        const mdy = y - 0.16;
        if (mdx * mdx + mdy * mdy < 0.0075) {
          const sx = mdx + 0.04;
          const sy = mdy - 0.016;
          if (sx * sx + sy * sy > 0.0062) {
            o.t = 1;
            o.c = 0;
            return;
          }
        }
        const band = Math.abs(y - (0.62 - (x - o.vx0) * 0.32));
        if (band < 0.11) {
          const n = noise(x * 6, y * 6);
          if (n > 0.55) {
            o.v = (n - 0.55) * (1 - band / 0.11) * 1.4;
            o.c = 6;
            return;
          }
        }
        const s = hash(i, j);
        if (s > 0.983) {
          o.v = (0.3 + 0.6 * s) * (0.65 + 0.35 * Math.sin(this.tw + s * 70));
          o.c = s > 0.995 ? 0 : 6;
          o.g = s > 0.995 ? 6 : 1;
        }
      },
    },

    // Earthrise: the edge of the Earth with oceans, continents, clouds, night lights and atmosphere
    earthrise: {
      pal: ["#ffffff", "#bfe6ff", "#5bb6ff", "#1d6fd1", "#2f8f5b", "#ffd27a", "#0d2340", "#0a1a3a"],
      ink: "#020611",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#020309"], [0.7, "#050a18"], [1, "#081428"]]);
        glow(g, w * 0.5, h * 1.25, h * 0.9, "#5bb6ff2a");
      },
      pre(t, A, o) {
        this.cx = o.vcx;
        this.cy = 1.62;
        this.R = 0.98;
        this.rot = t * 0.012;
        this.cloud = t * 0.02;
        this.tw = t * 1.3;
      },
      f(x, y, t, A, o, i, j) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        const R = this.R;
        if (d < R) {
          const nx = dx / R;
          const ny = dy / R;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          const lum = -0.62 * nx - 0.45 * ny + 0.64 * nz;
          const u = nx / (nz + 0.35) + this.rot * 10;
          const v = ny / (nz + 0.35);
          const land = noise(u * 1.4 + 3, v * 1.9 + 7) > 0.57;
          if (lum < 0.08) {
            if (land && hash(i, j) > 0.93) {
              o.v = 0.7;
              o.c = 5;
              o.g = 1;
              return;
            }
            o.t = 1;
            o.c = 7;
            return;
          }
          const cl = noise(u * 2.6 + this.cloud * 20, v * 3.2);
          if (cl > 0.64) {
            o.v = sat((cl - 0.64) * 3) * (0.5 + lum * 0.5);
            o.c = 0;
            return;
          }
          o.t = 1;
          o.c = land ? 4 : lum > 0.55 ? 2 : lum > 0.3 ? 3 : 6;
          return;
        }
        const rim = d - R;
        if (rim < 0.035) {
          o.v = (1 - rim / 0.035) * 0.75 * sat(0.35 + (-dx / R) * 0.8);
          o.c = rim < 0.012 ? 1 : 2;
          return;
        }
        const s = hash(i, j);
        if (s > 0.984) {
          o.v = (0.3 + 0.65 * s) * (0.6 + 0.4 * Math.sin(this.tw + s * 60));
          o.c = s > 0.996 ? 0 : 1;
          o.g = s > 0.996 ? 6 : 1;
        }
      },
    },

    // Fireworks: rockets climb and burst into fading rings of sparks over a skyline
    fireworks: {
      pal: ["#ffffff", "#ff5c8a", "#ffd166", "#5ef2b6", "#5cd1ff", "#c49bff", "#1a1630", "#ffcf70"],
      ink: "#05040c",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#05040c"], [0.7, "#0e0b1e"], [1, "#07060d"]]);
      },
      pre(t, A, o) {
        this.b = this.b || Array.from({ length: 5 }, () => ({ mode: 0, cx: 0, cy: 0, r: 0, fade: 0, col: 1, ry: 0, drop: 0 }));
        for (let k = 0; k < 5; k++) {
          const period = 2.7 + k * 0.45;
          const tt = t + k * 0.95;
          const cycle = Math.floor(tt / period);
          const phase = tt - cycle * period;
          const seed = cycle * 7 + k;
          const b = this.b[k];
          b.cx = o.vx0 + o.vw * (0.12 + 0.76 * hash(seed, 1));
          b.cy = 0.16 + 0.3 * hash(seed, 2);
          b.col = 1 + Math.floor(hash(seed, 3) * 5);
          if (phase < 0.7) {
            b.mode = 1;
            b.ry = 1 - (1 - b.cy) * (phase / 0.7);
          } else if (phase < 2.5) {
            const p = (phase - 0.7) / 1.8;
            b.mode = 2;
            b.r = 0.05 + 0.2 * sm(0, 0.6, p);
            b.fade = 1 - p;
            b.drop = 0.07 * p * p;
          } else {
            b.mode = 0;
          }
        }
        this.tg = Math.floor(t * 12);
      },
      f(x, y, t, A, o, i, j) {
        const bCol = Math.floor(x * 20);
        const roof = 0.8 + 0.12 * hash(bCol, 9);
        if (y > roof) {
          o.t = 1;
          o.c = (i & 1) === 0 && hash(i, j) > 0.88 && y > roof + o.ch ? 7 : 6;
          return;
        }
        for (let k = 0; k < 5; k++) {
          const b = this.b[k];
          if (b.mode === 1) {
            if (Math.abs(x - b.cx) < o.cw * 0.7 && y > b.ry && y < b.ry + 0.035) {
              o.v = 0.9 - (y - b.ry) * 15;
              o.c = 2;
              o.g = 16;
              return;
            }
          } else if (b.mode === 2) {
            const dx = x - b.cx;
            const dy = y - b.cy - b.drop;
            const d = Math.sqrt(dx * dx + dy * dy * 1.15);
            const band = Math.abs(d - b.r);
            if (band < 0.016) {
              o.v = b.fade * (0.55 + 0.45 * hash(i + this.tg, j));
              o.c = b.col;
              o.g = band < 0.006 ? 6 : -1;
              return;
            }
            if (d < b.r && hash(i + this.tg * 3, j + k) > 0.975) {
              o.v = b.fade * 0.6;
              o.c = b.col;
              o.g = 1;
              return;
            }
          }
        }
        if (hash(i * 5 + 3, j * 9 + 1) > 0.993) {
          o.v = 0.25;
          o.c = 0;
          o.g = 1;
        }
      },
    },

    // Zen Garden (light): raked sand lines and rings around mossy stones
    zen: {
      pal: ["#5c4b36", "#7d6a52", "#9a8870", "#46443f", "#6a6862", "#5d7b4c", "#b8a685"],
      ink: "#2c251c",
      inkA: 0.3,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#f1e8d6"], [1, "#e1d4bc"]]);
        glow(g, w * 0.5, h * 0.45, h * 0.6, "#ffffff40");
      },
      pre(t, A, o) {
        const s = (k, y, r) => ({ x: o.vx0 + o.vw * k, y, r });
        this.stones = this.stones || [];
        this.stones[0] = s(0.3, 0.46, 0.085);
        this.stones[1] = s(0.68, 0.63, 0.062);
        this.stones[2] = s(0.54, 0.27, 0.045);
        this.tr = t * 0.35;
        this.tw = t * 0.12;
      },
      f(x, y, t, A, o) {
        let near = 9;
        let ring = 0;
        for (let k = 0; k < 3; k++) {
          const s = this.stones[k];
          const dx = x - s.x;
          const dy = (y - s.y) * 1.3;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < s.r) {
            o.t = 1;
            o.c = dy < -s.r * 0.45 ? 5 : d < s.r * 0.6 ? 4 : 3;
            return;
          }
          const e = d - s.r;
          if (e < near) {
            near = e;
            ring = e;
          }
        }
        // Spacing is expressed in cells (o.ch) so rings and lines never alias into broken dashes.
        const step = o.ch * 2.6;
        if (near < step * 5.5) {
          const rr = (ring - this.tr * 0.004) / step;
          const df = rr - Math.floor(rr);
          if (df < 0.2 || df > 0.8) {
            o.v = 0.8;
            o.c = near < step * 2 ? 0 : 1;
            o.g = 1;
          }
          return;
        }
        const ly = (y + 0.012 * Math.sin(x * 3 + this.tw)) / (o.ch * 2.5);
        const lf = ly - Math.floor(ly);
        if (lf < 0.22) {
          o.v = 0.74;
          o.c = 2;
          o.g = 3;
        }
      },
    },

    // Topographic: slowly morphing contour lines; index lines brighter; the pointer raises a hill
    topo: {
      pal: accentPalette("#7dd3fc"),
      ink: "#07090f",
      inkA: 0.3,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#7dd3fc";
        grad(g, w, h, [[0, mixHex("#05070c", base, 0.07)], [1, mixHex("#0b0e16", base, 0.16)]]);
      },
      pre(t, A, o, st) {
        this.tz = t * 0.03;
        this.mx = o.vx0 + st.smMx * o.vw;
        this.my = st.smMy;
        this.mAmp = o.mActive ? 0.12 : 0.04;
      },
      f(x, y, t, A, o) {
        const base = noise(x * 1.6 + this.tz, y * 1.6 - this.tz * 0.7);
        let h = base * 0.72 + noise(x * 3.7 - this.tz, y * 3.7) * 0.28;
        const mdx = x - this.mx;
        const mdy = y - this.my;
        h += this.mAmp * Math.exp(-(mdx * mdx + mdy * mdy) * 40);
        // Marching-squares style: the cell is on a contour when the height level changes towards its
        // right or lower neighbour (neighbours estimated from the main octave only: 2 extra noise calls).
        const hr = h + (noise((x + o.cw) * 1.6 + this.tz, y * 1.6 - this.tz * 0.7) - base) * 0.72;
        const hd = h + (noise(x * 1.6 + this.tz, (y + o.ch) * 1.6 - this.tz * 0.7) - base) * 0.72;
        const level = Math.floor(h * 12);
        if (level !== Math.floor(hr * 12) || level !== Math.floor(hd * 12)) {
          const major = level % 4 === 0;
          o.v = major ? 0.9 : 0.62;
          o.c = Math.min(5, 1 + Math.floor(h * 5));
          o.g = major ? 15 : 1;
          return;
        }
        const f = h * 12 - level;
        const dist = f < 0.5 ? f : 1 - f;
        if (h > 0.82 && dist > 0.4) {
          o.v = 0.3;
          o.c = 4;
          o.g = 13;
        }
      },
    },

    // DNA Helix: a rotating double helix with rungs and drifting specks
    helix: {
      pal: accentPalette("#f472b6"),
      ink: "#08060b",
      inkA: 0.3,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#f472b6";
        grad(g, w, h, [[0, mixHex("#060509", base, 0.06)], [1, mixHex("#0c0912", base, 0.14)]]);
        glow(g, w * 0.5, h * 0.5, h * 0.5, base + "14");
      },
      pre(t, A, o, st) {
        this.t = t * 0.8;
        this.y0 = 0.5 + (st.smMy - 0.5) * 0.06;
        this.amp = 0.14;
        this.tg = Math.floor(t * 3);
      },
      f(x, y, t, A, o, i, j) {
        const ph = x * 7 - this.t;
        const sn = Math.sin(ph);
        const z = Math.cos(ph);
        const s1 = this.y0 + this.amp * sn;
        const s2 = this.y0 - this.amp * sn;
        const th = 0.016 + 0.008 * Math.abs(z);
        const d1 = Math.abs(y - s1);
        const d2 = Math.abs(y - s2);
        if (d1 < th && (z >= 0 || d2 >= th)) {
          o.v = 0.55 + 0.4 * (z + 1) / 2;
          o.c = z > 0 ? 4 : 2;
          o.g = z > 0.3 ? 15 : 1;
          return;
        }
        if (d2 < th) {
          o.v = 0.55 + 0.4 * (1 - z) / 2;
          o.c = z < 0 ? 4 : 2;
          o.g = z < -0.3 ? 15 : 1;
          return;
        }
        const rung = ph / (Math.PI / 5);
        const rf = rung - Math.floor(rung);
        if ((rf < 0.06 || rf > 0.94) && y > Math.min(s1, s2) && y < Math.max(s1, s2)) {
          o.v = 0.38;
          o.c = 1;
          o.g = 16;
          return;
        }
        const s = hash(i + this.tg, j * 3 + (i & 7));
        if (s > 0.994) {
          o.v = 0.3;
          o.c = 3;
          o.g = 1;
        }
      },
    },

    // Golden Fields: sunset sun on the horizon, wheat swaying in the wind, birds
    fields: {
      pal: ["#fff3c4", "#ffd27a", "#ffaa5e", "#e0703c", "#a8562e", "#4a2419", "#2b1720"],
      ink: "#1a0d0c",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#2a1638"], [0.32, "#6e3550"], [0.52, "#d8673c"], [0.6, "#ffb26b"], [0.64, "#7a3a26"], [1, "#3a1d16"]]);
        glow(g, w * 0.5, h * 0.58, h * 0.4, "#ffd27a38");
      },
      pre(t, A, o) {
        this.sunX = o.vcx;
        this.tWind = t * 1.3;
        this.tCloud = t * 0.012;
        this.birds = this.birds || [{}, {}, {}, {}];
        for (let k = 0; k < 4; k++) {
          const b = this.birds[k];
          b.x = o.vx0 - 0.1 + wrap(t * 0.025 + k * 0.08, 1.3) * (o.vw + 0.2);
          b.y = 0.27 + k * 0.025 + 0.012 * Math.sin(t * 0.7 + k);
        }
      },
      f(x, y, t, A, o, i, j) {
        const hill = 0.61 + 0.018 * Math.sin(x * 4.2 + 0.6);
        const wheatTop = 0.7 + 0.03 * Math.sin(x * 2.4);
        if (y > wheatTop) {
          const sway = 0.035 * Math.sin(this.tWind + x * 5 + noise(x * 3, 1) * 3) * (y - wheatTop + 0.05) * 4;
          const col = Math.floor((x - sway) * 55);
          const top = wheatTop + 0.1 * hash(col, 2);
          if (hash(col, 1) > 0.3 && y > top) {
            const depth = (y - wheatTop) / (1 - wheatTop);
            o.v = 0.45 + 0.4 * hash(col, 3);
            o.c = depth < 0.35 ? 2 : depth < 0.7 ? 3 : 4;
            o.g = y - top < 0.022 ? 8 : 16;
            return;
          }
          o.t = 1;
          o.c = 5;
          return;
        }
        const sdx = x - this.sunX;
        const sdy = y - 0.585;
        const sd2 = sdx * sdx + sdy * sdy;
        if (y < hill && sd2 < 0.016) {
          o.t = 1;
          o.c = sdy < -0.045 ? 0 : 1;
          return;
        }
        if (y > hill) {
          o.t = 1;
          o.c = 6;
          return;
        }
        for (let k = 0; k < 4; k++) {
          const b = this.birds[k];
          if (Math.abs(x - b.x) < o.cw * 0.9 && Math.abs(y - b.y) < o.ch * 0.6) {
            o.v = 0.8;
            o.c = 6;
            o.g = 12;
            return;
          }
        }
        if (y < 0.48) {
          const n = noise(x * 1.4 + this.tCloud, y * 13);
          if (n > 0.66) {
            o.v = (n - 0.66) * 1.6;
            o.c = y < 0.3 ? 3 : 2;
            o.g = 3;
          }
        }
      },
    },

    // Rainy Window: drops run down the glass in front of blurred city lights
    window: {
      pal: ["#ffffff", "#ffd38a", "#ff8fb1", "#7fd1ff", "#9b8cff", "#3a4a6b", "#1a2236"],
      ink: "#070a12",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#0d1220"], [1, "#151c30"]]);
        glow(g, w * 0.3, h * 0.65, h * 0.35, "#ffd38a14");
        glow(g, w * 0.72, h * 0.55, h * 0.3, "#ff8fb112");
      },
      pre(t, A, o) {
        this.lights = this.lights || Array.from({ length: 9 }, () => ({ x: 0, y: 0, r: 0, c: 1 }));
        for (let k = 0; k < 9; k++) {
          const L = this.lights[k];
          L.x = o.vx0 + o.vw * (0.08 + 0.84 * hash(k, 11)) + 0.01 * Math.sin(t * 0.2 + k);
          L.y = 0.45 + 0.42 * hash(k, 12);
          L.r = 0.05 + 0.06 * hash(k, 13);
          L.c = 1 + (k % 4);
        }
        this.tRun = t;
      },
      f(x, y, t, A, o, i, j) {
        const col = Math.floor(x * 26);
        if (hash(col, 1) > 0.58) {
          const speed = 0.06 + 0.1 * hash(col, 2);
          const head = wrap(this.tRun * speed + hash(col, 3), 1.35) - 0.15;
          const cx = (col + 0.5) / 26 + 0.004 * Math.sin(y * 40 + col);
          if (Math.abs(x - cx) < o.cw * 0.6 && y <= head && y > head - 0.26) {
            const back = head - y;
            o.v = back < 0.015 ? 0.95 : 0.4 * (1 - back / 0.26);
            o.c = back < 0.015 ? 0 : 3;
            o.g = back < 0.015 ? 15 : 16;
            return;
          }
        }
        const dropS = hash(i * 7 + 3, j * 5 + 1);
        if (dropS > 0.986) {
          o.v = 0.6;
          o.c = 0;
          o.g = dropS > 0.994 ? 15 : 1;
          return;
        }
        for (let k = 0; k < 9; k++) {
          const L = this.lights[k];
          const dx = x - L.x;
          const dy = y - L.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < L.r * L.r) {
            const d = Math.sqrt(d2) / L.r;
            o.v = 0.12 + 0.28 * (1 - d) + (d > 0.85 ? 0.12 : 0);
            o.c = L.c;
            return;
          }
        }
        if (y > 0.86) {
          const fog = noise(x * 6, y * 10);
          if (fog > 0.55) {
            o.v = (fog - 0.55) * 0.6;
            o.c = 5;
          }
        }
      },
    },

    // Meteor Shower: streaks across a starry sky over hills with a glowing tent
    meteors: {
      pal: ["#ffffff", "#cfe8ff", "#9ec5ff", "#ffd6a5", "#7a5cff", "#1c1638", "#0c0a1c"],
      ink: "#040309",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#03030a"], [0.6, "#0c0b22"], [1, "#140f26"]]);
        glow(g, w * 0.4, h * 0.35, h * 0.5, "#7a5cff10");
      },
      pre(t, A, o) {
        this.m = this.m || Array.from({ length: 6 }, () => ({ on: false, hx: 0, hy: 0, fade: 0 }));
        const dirX = -0.8;
        const dirY = 0.6;
        this.dx = dirX;
        this.dy = dirY;
        for (let k = 0; k < 6; k++) {
          const period = 3.1 + k * 0.9;
          const tt = t + k * 1.7;
          const cycle = Math.floor(tt / period);
          const phase = tt - cycle * period;
          const m = this.m[k];
          m.on = phase < 0.9;
          if (!m.on) continue;
          const seed = cycle * 13 + k;
          const sx = o.vx0 + o.vw * (0.35 + 0.65 * hash(seed, 1));
          const sy = 0.04 + 0.3 * hash(seed, 2);
          m.hx = sx + dirX * phase * 0.55;
          m.hy = sy + dirY * phase * 0.55;
          m.fade = phase < 0.15 ? phase / 0.15 : 1 - (phase - 0.15) / 0.75;
        }
        this.tentX = o.vx0 + o.vw * 0.62;
        this.tw = t * 1.5;
        this.flick = 0.8 + 0.2 * Math.sin(t * 9) * Math.sin(t * 3.7);
      },
      f(x, y, t, A, o, i, j) {
        const hill = 0.8 + 0.05 * noise(x * 2, 5) + 0.03 * Math.sin(x * 1.3);
        const tdx = x - this.tentX;
        const tentApex = hill - 0.075;
        if (y >= tentApex && y <= hill + 0.01 && Math.abs(tdx) <= (y - tentApex) * 0.75) {
          o.t = 1;
          o.c = 3;
          return;
        }
        if (y > hill) {
          o.t = 1;
          o.c = 5;
          return;
        }
        for (let k = 0; k < 6; k++) {
          const m = this.m[k];
          if (!m.on) continue;
          const px = x - m.hx;
          const py = y - m.hy;
          const along = -(px * this.dx + py * this.dy);
          if (along < -0.01 || along > 0.2) continue;
          const perp = Math.abs(px * this.dy - py * this.dx);
          if (perp < o.ch * 0.55) {
            o.v = sat(m.fade * (1 - Math.max(0, along) / 0.2));
            o.c = along < 0.02 ? 0 : 1;
            o.g = along < 0.015 ? 6 : 17;
            return;
          }
        }
        const tg = Math.abs(tdx) + Math.abs(y - hill) * 1.5;
        if (tg < 0.12) {
          o.v = (1 - tg / 0.12) * 0.22 * this.flick;
          o.c = 3;
          return;
        }
        const band = Math.abs(y - (0.72 - (x - o.vx0) * 0.38));
        if (band < 0.1) {
          const n = noise(x * 7, y * 7);
          if (n > 0.6) {
            o.v = (n - 0.6) * (1 - band / 0.1) * 1.3;
            o.c = 4;
            return;
          }
        }
        const s = hash(i, j);
        if (s > 0.982) {
          o.v = (0.3 + 0.65 * s) * (0.6 + 0.4 * Math.sin(this.tw + s * 80));
          o.c = s > 0.995 ? 0 : 2;
          o.g = s > 0.995 ? 6 : 1;
        }
      },
    },

    custom: {
      pal: ["#262b36", "#3d4659", "#61708c", "#8d9cb8", "#c3cee2", "#eef2f9"],
      ink: "#000000",
      inkA: 0.3,
      bg(g, w, h, pal) {
        const dark = pal?.[0] || "#0b0f16";
        grad(g, w, h, [[0, mixHex("#06070c", dark, 0.38)], [1, "#05060a"]]);
      },
      pre(t, A, o, st) {
        this.buf = sampleCustomGrid(
          o.customSource, st.cols, st.rows, o.cw / o.ch,
          o.customPalRgb, o.customVersion, o.glyphs === "braille", o.customIsVideo,
        );
      },
      f(x, y, t, A, o, i, j, p) {
        const b = this.buf;
        if (!b) {
          const n = noise(x * 5 + t * 0.15, y * 5 - t * 0.05);
          if (n > 0.7) { o.v = (n - 0.7) * 1.8; o.c = 3; }
          return;
        }
        o.v = b.lum[p];
        o.c = b.idx[p];
      },
    },

    // 1. Neon Spectrum (redesigned: viewBox-centered, sleek peak ticks, beat sparks, subtle mist)
    equalizer: {
      pal: ["#00c2ff", "#00f5d4", "#aaff33", "#ffbe0b", "#ff2e88", "#ffffff"],
      ink: "#060812",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#05060c"], [0.68, "#090c18"], [0.86, "#11162a"], [1, "#060810"]]);
        glow(g, w * 0.5, h * 0.86, h * 0.45, "#00f5d41c");
      },
      pre(t, A, o, st) {
        updateEqColumns(st.cols, st.X, A, t, o, st, 0.66, "eq");
        this.sparkY = st.sparkY;
        this.sparkA = st.sparkA;
        this.beat = st.beat;
        this.rowHalf = Math.max(0.011, o.ch * 0.56);
      },
      f(x, y, t, A, o, i) {
        const b = colI0[i];
        if (b < 0) {
          const wy = colF5[i];
          if (Math.abs(y - wy) < this.rowHalf) {
            o.v = 0.24 + 0.28 * this.beat;
            o.c = 1;
            o.g = 14;
          }
          return;
        }
        const baseY = 0.87;
        if (y <= baseY) {
          if (this.sparkA[b] > 0.05 && Math.abs(y - this.sparkY[b]) < this.rowHalf * 1.1) {
            o.v = this.sparkA[b] * 0.95;
            o.c = 5;
            o.g = 6;
            return;
          }
          const peakH = colF2[i];
          if (peakH > 0.02 && Math.abs(y - colF3[i]) < this.rowHalf) {
            o.v = 0.95;
            o.c = 5;
            o.g = 3;
            return;
          }
          const h = colF0[i];
          if (h > 0.01 && y >= colF1[i]) {
            const dy = baseY - y;
            if ((dy * 32) % 1 < 0.22) return;
            const level = sat(dy * 1.52);
            o.c = level > 0.74 ? 4 : level > 0.52 ? 3 : level > 0.32 ? 2 : level > 0.14 ? 1 : 0;
            o.v = 0.58 + 0.42 * level;
            o.t = level > 0.1 ? 1 : 0;
            return;
          }
          if (baseY - y < this.rowHalf * 0.9) {
            o.v = 0.32 + 0.25 * this.beat;
            o.c = 0;
            o.g = 3;
          }
        } else {
          const dy = y - baseY;
          const reflH = colF4[i];
          if (reflH > 0.004 && dy < reflH) {
            o.v = (1 - dy / reflH) * 0.38;
            o.c = dy < reflH * 0.45 ? 1 : 0;
          }
        }
      },
    },

    // 2. Amethyst Pulse EQ (accent-tinted spectrum + waveform ribbon + beat sparks)
    pulse: {
      pal: accentPalette("#c5a3f6"),
      ink: "#09080f",
      inkA: 0.32,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#c5a3f6";
        grad(g, w, h, [
          [0, mixHex("#06060b", base, 0.07)],
          [0.68, mixHex("#0a0913", base, 0.12)],
          [0.86, mixHex("#121022", base, 0.2)],
          [1, mixHex("#07060d", base, 0.09)],
        ]);
        glow(g, w * 0.5, h * 0.86, h * 0.5, base + "24");
      },
      pre(t, A, o, st) {
        updateEqColumns(st.cols, st.X, A, t, o, st, 0.68, "pulse");
        this.sparkY = st.sparkY;
        this.sparkA = st.sparkA;
        this.beat = st.beat;
        this.rowHalf = Math.max(0.011, o.ch * 0.56);
      },
      f(x, y, t, A, o, i) {
        const b = colI0[i];
        if (b < 0) {
          const wy = colF5[i];
          if (Math.abs(y - wy) < this.rowHalf) {
            o.v = 0.26 + 0.3 * this.beat;
            o.c = 2;
            o.g = 14;
          }
          return;
        }
        const baseY = 0.87;
        if (y <= baseY) {
          if (this.sparkA[b] > 0.05 && Math.abs(y - this.sparkY[b]) < this.rowHalf * 1.1) {
            o.v = this.sparkA[b] * 0.95;
            o.c = 5;
            o.g = 6;
            return;
          }
          const peakH = colF2[i];
          if (peakH > 0.02 && Math.abs(y - colF3[i]) < this.rowHalf) {
            o.v = 0.95;
            o.c = 4;
            o.g = 3;
            return;
          }
          const h = colF0[i];
          if (h > 0.01 && y >= colF1[i]) {
            const dy = baseY - y;
            if ((dy * 30) % 1 < 0.22) return;
            const level = sat(dy * 1.48);
            o.c = level > 0.74 ? 4 : level > 0.48 ? 3 : level > 0.22 ? 2 : 1;
            o.v = 0.55 + 0.45 * level;
            o.t = level > 0.12 ? 1 : 0;
            return;
          }
          if (baseY - y < this.rowHalf * 0.9) {
            o.v = 0.3 + 0.25 * this.beat;
            o.c = 2;
            o.g = 3;
          }
        } else {
          const dy = y - baseY;
          const reflH = colF4[i];
          if (reflH > 0.004 && dy < reflH) {
            o.v = (1 - dy / reflH) * 0.36;
            o.c = dy < reflH * 0.45 ? 2 : 1;
          }
        }
      },
    },

    // 3. Harmonic Orb (Punchy 3D sphere + 24 dynamic frequency spikes + beat shock ring)
    orb: {
      pal: accentPalette("#c5a3f6"),
      ink: "#08070f",
      inkA: 0.32,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#c5a3f6";
        grad(g, w, h, [[0, "#05050a"], [0.5, mixHex("#090814", base, 0.14)], [1, "#050509"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.52, base + "26");
      },
      pre(t, A, o, st) {
        this.bands = updateSmooth24(t, o, st);
        const bass = st.smBass;
        const beat = st.beat;
        this.cx = o.vcx + (st.smMx - 0.5) * 0.05;
        this.cy = 0.5 + (st.smMy - 0.5) * 0.035;
        this.R = 0.105 + bass * 0.08 + beat * 0.045;
        this.R2 = this.R * this.R;
        this.invR = 1 / this.R;
        this.bass = bass;
        this.beat = beat;
        this.spin = t * (o.ambient ? 0.24 : 0.48);
        this.ringR = 0.21 + wrap(st.pRing, 0.48);
        this.ringW = Math.max(0.018, o.ch * 0.85);
      },
      f(x, y, t, A, o, i, j) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < this.R2) {
          const nz = Math.sqrt(Math.max(0, 1 - d2 * this.invR * this.invR));
          const ndl = sat((-dx * 0.45 - dy * 0.35) * this.invR + nz * 0.84);
          const swirl = noise(dx * 11 + this.spin, dy * 11 - this.spin * 0.7);
          const v = sat(ndl * (0.64 + 0.5 * swirl) + this.bass * 0.24 + this.beat * 0.22);
          o.v = v;
          o.c = v > 0.82 ? 5 : v > 0.62 ? 4 : v > 0.4 ? 3 : v > 0.22 ? 2 : 1;
          if (v > 0.72) o.t = 1;
          return;
        }
        if (d2 < 0.46) {
          const d = Math.sqrt(d2);
          const ang = wrap(Math.atan2(dy, dx) + this.spin * 0.35, TWO_PI);
          const bPos = (ang / TWO_PI) * 24;
          const bIdx = bPos | 0;
          const bNext = bIdx === 23 ? 0 : bIdx + 1;
          const bands = this.bands;
          const amp = bands[bIdx] * (1 - (bPos - bIdx)) + bands[bNext] * (bPos - bIdx);
          const outer = this.R + 0.03 + amp * 0.32 + this.beat * 0.05;
          if (d < outer) {
            const k = 1 - (d - this.R) / (outer - this.R);
            const rayMask = Math.abs(bPos - bIdx - 0.5) < 0.35 ? 1 : 0.42;
            o.v = sat(k * rayMask * (0.55 + 0.75 * amp + 0.2 * this.beat));
            o.c = k > 0.72 ? 5 : k > 0.45 ? 4 : k > 0.2 ? 3 : 2;
            return;
          }
          const rd = Math.abs(d - this.ringR);
          if (rd < this.ringW) {
            o.v = (1 - rd / this.ringW) * (0.35 + 0.55 * this.bass + 0.35 * this.beat);
            o.c = this.beat > 0.35 ? 4 : 3;
            o.g = 6;
            return;
          }
        }
        const stH = hash(i * 19 + 5, j * 23 + 11);
        if (stH > 0.986) {
          o.v = (0.3 + 0.5 * this.bass) * (0.6 + 0.4 * Math.sin(t * 2 + stH * 60));
          o.c = 3;
          o.g = 1;
        }
      },
    },

    // 4. Audio Waves 3D (6 dramatic perspective frequency ribbons pulsing with beat)
    wave: {
      pal: accentPalette("#5cd1ff"),
      ink: "#060912",
      inkA: 0.34,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#5cd1ff";
        grad(g, w, h, [[0, "#04060c"], [0.55, mixHex("#080c18", base, 0.13)], [1, "#05070e"]]);
        glow(g, w * 0.5, h * 0.64, h * 0.48, base + "1e");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureLayerScratch(cols);
        const bands = updateSmooth24(t, o, st);
        const beat = st.beat;
        const XS = st.X;
        const vx0 = o.vx0;
        const invVw = 1 / Math.max(0.2, o.vw);
        for (let L = 0; L < 6; L++) {
          const off = L * cols;
          const baseLine = 0.32 + L * 0.11;
          const ampScale = (0.16 + L * 0.032) * (1 + 0.25 * beat);
          const speed = t * (o.ambient ? 0.55 + L * 0.12 : 1.25 + L * 0.26);
          for (let i = 0; i < cols; i++) {
            const u = sat((XS[i] - vx0) * invVw);
            const env = Math.sin(u * Math.PI);
            const bPos = u * 21;
            const b0 = bPos | 0;
            const fr = bPos - b0;
            const i0 = (b0 + L * 2) % 24;
            const i1 = (i0 + 1) % 24;
            const band = bands[i0] * (1 - fr) + bands[i1] * fr;
            const ripple = Math.sin(u * (9 + L * 2.2) - speed) * 0.42 + (noise(u * 5 + L * 3, t * 0.75) - 0.5) * 0.55;
            waveY[off + i] = baseLine - env * (band * ampScale + ripple * 0.032);
          }
        }
        this.cols = cols;
        this.beat = beat;
        this.ridgeHi = Math.max(0.012, o.ch * 0.56);
        this.ridgeLo = Math.max(0.016, o.ch * 0.9);
      },
      f(x, y, t, A, o, i) {
        const cols = this.cols;
        for (let L = 5; L >= 0; L--) {
          const wy = waveY[L * cols + i];
          const dy = y - wy;
          if (dy < -this.ridgeHi) continue;
          if (dy < this.ridgeLo) {
            o.v = sat(0.64 + L * 0.07 + 0.2 * this.beat);
            o.c = L >= 4 && this.beat > 0.35 ? 5 : L >= 4 ? 4 : L >= 2 ? 3 : 2;
            o.g = dy < 0.003 ? 14 : 3;
            return;
          }
          if (dy < 0.085) {
            o.v = (1 - dy / 0.085) * (0.2 + L * 0.035 + 0.1 * this.beat);
            o.c = L >= 3 ? 2 : 1;
            return;
          }
        }
      },
    },

    // 5. Bass Tunnel (Monotonic warp surging strongly on kicks + beat brightness flash)
    vortex: {
      pal: accentPalette("#38bdf8"),
      ink: "#040710",
      inkA: 0.34,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#38bdf8";
        grad(g, w, h, [[0, "#04060d"], [0.5, mixHex("#081022", base, 0.14)], [1, "#04060c"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.5, base + "24");
      },
      pre(t, A, o, st) {
        this.bands = updateSmooth24(t, o, st);
        this.cx = o.vcx + (st.smMx - 0.5) * 0.08;
        this.cy = 0.5 + (st.smMy - 0.5) * 0.06;
        this.bass = st.smBass;
        this.mid = st.smMid;
        this.beat = st.beat;
        this.travel = st.pTravel;
        this.twist = t * (o.ambient ? 0.22 : 0.5);
      },
      f(x, y, t, A, o) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.0022) return;
        const d = Math.sqrt(d2);
        const depth = 0.34 / d;
        const ang = Math.atan2(dy, dx);
        const zRing = wrap(depth - this.travel, 1);
        const spoke = Math.abs(Math.sin(ang * 6 + depth * 0.45 + this.twist));
        const bPos = (wrap(ang, TWO_PI) / TWO_PI) * 24;
        const b0 = bPos | 0;
        const b1 = b0 === 23 ? 0 : b0 + 1;
        const bands = this.bands;
        const band = bands[b0] * (1 - (bPos - b0)) + bands[b1] * (bPos - b0);
        const fade = sm(0.05, 0.28, d);
        if (zRing < 0.14 + band * 0.18 + this.beat * 0.08) {
          o.v = sat((0.42 + 0.58 * band + 0.26 * this.bass + 0.25 * this.beat) * fade);
          o.c = band + this.beat * 0.35 > 0.68 ? 5 : band > 0.32 ? 4 : 3;
          return;
        }
        if (spoke > 0.91) {
          o.v = sat((0.36 + 0.55 * this.mid + 0.2 * this.beat) * fade);
          o.c = 2;
          o.g = 1;
        }
      },
    },

    // 6. Cyber Rain (Monotonic rain + building equalizer neon bars + beat reflections)
    rain: {
      pal: ["#8fb4e6", "#d8ecff", "#ffd27a", "#ff4da6", "#00f0ff", "#151f33", "#202f4d"],
      ink: "#09101f",
      inkA: 0.42,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#060b16"], [0.56, "#0e172a"], [0.83, "#182542"], [1, "#09101e"]]);
        glow(g, w * 0.22, h * 0.72, h * 0.42, "#ff4da622");
        glow(g, w * 0.78, h * 0.7, h * 0.42, "#00f0ff1e");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureColumnScratch(cols);
        this.bands = updateSmooth24(t, o, st);
        this.bass = st.smBass;
        this.beat = st.beat;
        this.rainPhase = st.pRain;
        this.windTilt = 0.14 + (st.smMx - 0.5) * 0.12;
        this.splashFrame = Math.floor(t * (o.ambient ? 2.4 : 4.5));
        const gk = `${cols}|${A.toFixed(3)}`;
        if (rainGeomKey !== gk || colScratchOwner !== "rain") {
          rainGeomKey = gk;
          colScratchOwner = "rain";
          const XS = st.X;
          for (let i = 0; i < cols; i++) {
            const x = XS[i];
            const bIdx = Math.floor(x * 7.5);
            const localX = x * 7.5 - bIdx;
            colI0[i] = bIdx;
            colF0[i] = 0.83 - (0.28 + 0.34 * hash(bIdx, 7)); // roof
            colF1[i] = localX;
            colI1[i] = localX > 0.12 && localX < 0.88 && Math.abs((localX * 5) % 1 - 0.5) < 0.28 ? Math.floor(localX * 5) : -1;
            const nh = hash(bIdx, 21);
            colF2[i] = nh > 0.66 ? 3 : nh > 0.33 ? 4 : 2;
            colF3[i] = hash(bIdx, 31) > 0.42 ? colF0[i] + 0.055 : -1;
          }
        }
      },
      f(x, y, t, A, o, i, j) {
        const street = 0.83;
        if (y < street) {
          const slant = (x + y * this.windTilt) * 42;
          const col = Math.floor(slant);
          const frac = slant - col - 0.5;
          if (frac > -0.22 && frac < 0.22) {
            const dropLen = 0.045 + 0.045 * hash(col, 9);
            const lane = wrap(y + this.rainPhase * (0.7 + 0.6 * hash(col, 3)) + hash(col, 5), 1);
            if (lane < dropLen) {
              o.v = (1 - lane / dropLen) * (0.55 + 0.45 * hash(col, 11) + 0.2 * this.beat);
              o.c = hash(col, 13) > 0.78 ? 1 : 0;
              o.g = 17;
              return;
            }
          }
          const by = colF0[i];
          if (y > by) {
            const neonY = colF3[i];
            const bIdx = colI0[i];
            const band = this.bands[Math.abs(bIdx * 3) % 24];
            if (neonY > 0 && Math.abs(y - neonY) < 0.018 + band * 0.014 && colF1[i] > 0.14 && colF1[i] < 0.86) {
              if (band > 0.1) {
                o.t = 1;
                o.c = colF2[i];
                o.v = 0.65 + 0.35 * band;
                return;
              }
            }
            const wx = colI1[i];
            const dy = y - by;
            if (wx >= 0 && dy > 0.025) {
              const wyF = dy * 26;
              const wy = Math.floor(wyF);
              if (Math.abs(wyF - wy - 0.5) < 0.3) {
                const lit = hash(bIdx * 31 + wx, wy * 17 + 3);
                const pulseThreshold = 0.78 - this.bass * 0.08;
                if (lit > pulseThreshold) {
                  o.t = 1;
                  o.c = lit > 0.93 ? 4 : lit > 0.86 ? 3 : 2;
                  return;
                }
              }
            }
            o.t = 1;
            o.c = (bIdx & 1) === 0 ? 5 : 6;
            return;
          }
          const mist = noise(x * 2.4 + t * 0.04, y * 3.2) * 0.7 + noise(x * 4.8 + t * 0.08, y * 6.4) * 0.3;
          if (mist > 0.68) {
            o.v = (mist - 0.68) * 1.1;
            o.c = 0;
          }
          return;
        }
        // Wet neon street reflection + raindrop puddle rings
        const dy = y - street;
        const ripple = Math.sin(x * 42 + t * 2.8 + dy * 90);
        if ((ripple > 0.7 || ripple < -0.7) && hash(i, j) > 0.4) {
          o.v = sm(0.18, 0, dy) * (0.72 + 0.3 * this.bass);
          o.c = hash(i, j + 5) > 0.32 ? colF2[i] : 0;
          o.g = 14;
          return;
        }
        if (hash(i, j + this.splashFrame) > 0.982 - this.bass * 0.01) {
          o.v = 0.72;
          o.c = 1;
          o.g = 15;
        }
      },
    },

    // 7. Aurora (Northern lights curtains flaring with music)
    aurora: {
      pal: ["#c9ffe4", "#62f0aa", "#2fc0a8", "#a27cff", "#ff86cc", "#1c3450", "#0d1a29", "#d3e3f3", "#e8f0ff", "#2a6f72"],
      ink: "#0a1622",
      inkA: 0.45,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#030915"], [0.55, "#0a1d2e"], [0.8, "#10354a"], [1, "#081828"]]);
        glow(g, w * 0.5, h * 0.45, h * 0.9, "#22c49a24");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureLayerScratch(cols);
        const XS = st.X;
        const gk = `${cols}|${A.toFixed(3)}`;
        if (aurGeomKey !== gk) {
          aurGeomKey = gk;
          for (let i = 0; i < cols; i++) {
            const x = XS[i];
            aurFar[i] = 0.66 - 0.15 * tri(x * 1.3 + 0.2) - 0.06 * tri(x * 3.1 + 0.6) - 0.02 * noise(x * 9, 1);
            aurNear[i] = 0.79 - 0.07 * tri(x * 2.2 + 0.5) - 0.03 * noise(x * 12, 2);
          }
        }
        const energyBoost = 1 + 0.45 * (o.e || 0);
        for (let L = 0; L < 3; L++) {
          const C = AUR[L];
          const off = L * cols;
          const x0 = A * C[0];
          const invW = 1 / (A * C[1]);
          const t09 = t * 0.09 + L * 2;
          const t15 = t * 0.15 - L;
          const t18 = t * 0.18 + L;
          const t35 = t * 0.35 - L * 1.7;
          const amp = C[3] * energyBoost;
          for (let i = 0; i < cols; i++) {
            const s = (XS[i] - x0) * invW;
            if (s <= 0 || s >= 1) { aurFac[off + i] = 0; continue; }
            const env = sm(0, 0.18, s) * sm(0, 0.18, 1 - s);
            const ray = 0.45 + 0.55 * noise(s * 60 + L * 9, t18);
            const pulse = 0.7 + 0.3 * Math.sin(s * 7 - t35);
            aurFac[off + i] = env * ray * pulse * amp;
            aurHem[off + i] = C[2] + 0.07 * Math.sin(s * 5.2 + t09) + 0.035 * Math.sin(s * 13 - t15);
          }
        }
        this.cols = cols;
      },
      f(x, y, t, A, o, i, j) {
        const lake = 0.87;
        let yy = y;
        let refl = 1;
        if (y > lake) {
          yy = 1.74 - y + 0.01 * Math.sin(y * 160 + t * 2);
          refl = 0.38;
        } else if (y > aurNear[i]) { o.t = 1; o.c = 6; return; }
        else if (y > aurFar[i]) {
          o.t = 1;
          o.c = y < aurFar[i] + 0.03 && noise(x * 36, y * 36) > 0.35 ? 7 : 5;
          return;
        }
        const cols = this.cols;
        let v = 0;
        let c = 1;
        for (let L = 0; L < 3; L++) {
          const idx = L * cols + i;
          const fac = aurFac[idx];
          if (fac <= 0.01) continue;
          const d = aurHem[idx] - yy;
          if (d < -0.02) continue;
          const rise = d < 0 ? 1 + d * 50 : Math.exp(-d * (2.6 + L * 0.8));
          const I = fac * rise;
          if (I > v) {
            v = I;
            c = d < 0.025 ? 0 : d < 0.08 ? 1 : d < 0.17 ? 2 : L === 1 ? 4 : 3;
          }
        }
        v *= refl;
        if (v > 0.08) {
          o.v = v > 1 ? 1 : v;
          o.c = c;
          if (v > 0.78 && refl === 1 && c === 0) o.t = 1;
          else if (refl < 1) o.g = v > 0.25 ? 14 : -1;
          return;
        }
        if (y > lake) {
          if (noise(x * 14, y * 60 + t * 0.4) > 0.74) { o.v = 0.25; o.c = 9; o.g = 14; }
          return;
        }
        const h = hash(i, j);
        if (h > 0.985) {
          o.v = (h > 0.997 ? 0.9 : 0.35) * (0.6 + 0.4 * Math.sin(t * 2 + h * 90));
          o.c = 8;
          o.g = h > 0.997 ? 6 : 1;
        }
      },
    },

    // 8. Jellyfish (NEW! Bioluminescent pulsing domes + trailing tentacles + rising bubbles)
    jelly: {
      pal: ["#f5a8d9", "#c79ff5", "#f8c8a4", "#fff0fa", "#a5c8f2", "#5a7fc4", "#8e6bd0"],
      ink: "#2b1936",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#123c5c"], [0.42, "#0a223a"], [1, "#040b18"]]);
        glow(g, w * 0.5, 0, h * 0.85, "#4fa0e028");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureParticleGrid(cols * rows);
        const e = st.smEnergy;
        for (let k = 0; k < JELLIES.length; k++) {
          const J = JELLIES[k];
          const js = jellyState[k];
          const pPhase = t * 1.9 + k * 1.9;
          const pulse = Math.sin(pPhase);
          js.cx = o.vx0 + o.vw * J[0] + 0.04 * Math.sin(t * 0.35 + k * 2.1);
          js.cy = 1.25 - wrap(t * J[4] + J[1], 1.55);
          js.s = J[2] * (1 + 0.1 * pulse + 0.08 * e);
          js.pulse = pulse;
          js.c = J[3];
          js.bellR2 = js.s * js.s * 0.55;
        }
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        for (let k = 0; k < 22; k++) {
          const bx = wrap(hash(k, 3) * A + 0.015 * Math.sin(t * 1.5 + k), A);
          const by = 1.05 - wrap(hash(k, 7) + t * (0.07 + 0.06 * hash(k, 9)), 1.12);
          partVal[k] = hash(k, 11);
          putParticle(cols, rows, (bx * invCw) | 0, (by * invCh) | 0, k);
        }
      },
      f(x, y, t, A, o, i, j, p) {
        for (let k = 0; k < jellyState.length; k++) {
          const js = jellyState[k];
          const dx = x - js.cx;
          const dy = y - js.cy;
          if (Math.abs(dx) > js.s * 0.8 || dy < -js.s * 0.7 || dy > js.s * 2.1) continue;
          // Dome bell
          if (dy <= 0.02) {
            const u = dx / (js.s * 0.65);
            const v = dy / (js.s * 0.52);
            const r2 = u * u + v * v;
            if (r2 < 1) {
              o.t = r2 > 0.62 ? 0 : 1;
              o.v = 0.75 + 0.25 * (1 - r2);
              o.c = r2 < 0.28 ? 3 : r2 < 0.62 ? js.c : 4;
              return;
            }
          } else {
            // Trailing undulating tentacles
            const q = dy / (js.s * 1.9);
            if (q < 1) {
              const sway = Math.sin(q * 8 - t * 2.6 + k * 2) * 0.028 * q;
              const tx = (dx - sway) / (js.s * 0.52);
              if (Math.abs(tx) < 0.85) {
                const strand = Math.sin(tx * 15.7);
                if (strand > 0.55) {
                  o.v = (1 - q) * 0.82;
                  o.c = q < 0.45 ? js.c : 6;
                  o.g = 16;
                  return;
                }
              }
            }
          }
        }
        const pk = partGrid[p];
        if (pk >= 0) {
          o.v = 0.55 + 0.35 * partVal[pk];
          o.c = 4;
          o.g = 15;
        }
      },
    },

    // 9. Koi Pond (Upgraded: bottom shadows under fish + cursor ripples + lilies)
    koi: {
      pal: ["#8fe3c0", "#f6f3e8", "#ef7d3a", "#cf3d2e", "#16201c", "#78b858", "#4a8a3c", "#f7b9cd", "#5aa489"],
      ink: "#2a3b2f",
      inkA: 0.42,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#38695a"], [0.5, "#245447"], [1, "#163b32"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.9, "#000c0820");
      },
      pre(t, A, o, st) {
        const e = st.smEnergy;
        for (let k = 0; k < 3; k++) {
          const F = KOI[k];
          const kf = koiFish[k];
          const a = t * F[4] + F[5];
          const cosA = Math.cos(a);
          const sinA = Math.sin(a);
          kf.cx = o.vx0 + o.vw * F[0] + F[2] * cosA;
          kf.cy = F[1] + F[3] * sinA;
          const ang = Math.atan2(F[3] * cosA * F[4], -F[2] * sinA * F[4]);
          kf.ca = Math.cos(ang);
          kf.sa = Math.sin(ang);
          kf.invHalfL = 2 / F[6];
          kf.maxR2 = F[6] * F[6] * 0.42;
          kf.phase = t * 4.4 + k;
          kf.amp = 0.065 + 0.028 * e;
          kf.p0 = KOIP[F[7]][0];
          kf.p1 = KOIP[F[7]][1];
        }
        for (let k = 0; k < LILY.length; k++) {
          const P = LILY[k];
          const kl = koiLilies[k];
          kl.x = o.vx0 + o.vw * P[0];
          kl.y = P[1] + 0.004 * Math.sin(t * 0.5 + k);
          kl.r = P[2];
          kl.r2 = P[2] * P[2];
          kl.rot = P[3];
          kl.flower = P[4];
          kl.fR2 = (P[2] * 0.34) ** 2;
          kl.rimR2 = (P[2] * 0.82) ** 2;
        }
        for (let k = 0; k < 4; k++) {
          const cyc = t * 0.17 + k * 0.27;
          const p = cyc - Math.floor(cyc);
          const n = Math.floor(cyc);
          const kr = koiRipples[k];
          kr.x = o.vx0 + o.vw * hash(k, n + 11);
          kr.y = 0.15 + 0.7 * hash(k, n + 12);
          const r = p * 0.2;
          kr.rMin2 = Math.max(0, r - 0.008) ** 2;
          kr.rMax2 = (r + 0.008) ** 2;
          kr.alpha = (1 - p) * 0.9;
        }
        // Interactive mouse ripple (smoothed coordinates)
        const mp = wrap(t * 0.45, 1);
        const mr = mp * 0.15;
        koiRipples[4].x = st.smMx * A;
        koiRipples[4].y = st.smMy;
        koiRipples[4].rMin2 = Math.max(0, mr - 0.007) ** 2;
        koiRipples[4].rMax2 = (mr + 0.007) ** 2;
        koiRipples[4].alpha = o.mActive ? (1 - mp) * 0.72 : 0;
        this.t04 = t * 0.04;
        this.t02 = t * 0.02;
      },
      f(x, y, t, A, o, i, j) {
        for (let k = 0; k < 3; k++) {
          const kf = koiFish[k];
          const dx = x - kf.cx;
          const dy = y - kf.cy;
          if (dx * dx + dy * dy > kf.maxR2) continue;
          const u = (dx * kf.ca + dy * kf.sa) * kf.invHalfL;
          let v = (-dx * kf.sa + dy * kf.ca) * kf.invHalfL;
          v -= Math.sin(u * 2.4 + kf.phase) * kf.amp * (1 - u);
          const av = v < 0 ? -v : v;
          if (u > -0.72 && u < 1) {
            const q = (u - 0.18) * 1.1627907;
            const q2 = 1 - q * q;
            const w = q2 > 0 ? 0.32 * Math.sqrt(q2) : 0;
            if (av < w) {
              o.t = 1;
              o.c = noise(u * 2.6 + k * 9, v * 5 + k * 3) > 0.56 ? kf.p1 : kf.p0;
              return;
            }
            if (u > 0.2 && u < 0.5 && av < w + 0.12) { o.v = 0.6; o.c = kf.p0; return; }
          }
          if (u <= -0.6 && u > -1.2 && av < 0.04 + (-0.6 - u) * 0.6) { o.v = 0.8; o.c = kf.p0; return; }
          // Soft bottom shadow slightly offset under fish
          const su = ((dx - 0.025) * kf.ca + (dy - 0.03) * kf.sa) * kf.invHalfL;
          const sv = (-(dx - 0.025) * kf.sa + (dy - 0.03) * kf.ca) * kf.invHalfL;
          if (su > -0.8 && su < 0.9 && Math.abs(sv) < 0.28) { o.v = 0.28; o.c = 4; }
        }
        for (let k = 0; k < koiLilies.length; k++) {
          const kl = koiLilies[k];
          const dx = x - kl.x;
          const dy = y - kl.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > kl.r2) continue;
          const aa = wrap(Math.atan2(dy, dx) - kl.rot, TWO_PI);
          if (aa < 0.5 && d2 > kl.r2 * 0.0225) continue;
          if (kl.flower && d2 < kl.fR2) { o.t = 1; o.c = 7; return; }
          o.t = 1;
          o.c = d2 > kl.rimR2 || Math.abs(Math.sin(aa * 4)) < 0.08 ? 6 : 5;
          return;
        }
        for (let k = 0; k < 5; k++) {
          const kr = koiRipples[k];
          if (kr.alpha <= 0.01) continue;
          const dx = x - kr.x;
          const dy = (y - kr.y) * 1.8;
          const d2 = dx * dx + dy * dy;
          if (d2 >= kr.rMin2 && d2 <= kr.rMax2) { o.v = kr.alpha; o.c = 0; return; }
        }
        const wn = noise(x * 2.6 + this.t04, y * 5.5 - this.t02) * 7;
        const diff = wn - Math.round(wn);
        if (diff > -0.04 && diff < 0.04 && hash(i, j >> 1) > 0.5) {
          o.g = 14;
          o.c = 8;
          o.v = 0.45;
        }
      },
    },

    // 10. Black Hole (NEW! Interstellar-style accretion disk + photon ring pulsing with bass)
    blackhole: {
      pal: ["#fff6e0", "#ffd078", "#ff8c38", "#a83828", "#4a1b2c", "#180b18"],
      ink: "#050308",
      inkA: 0.36,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#04020a"], [0.5, "#0a0614"], [1, "#05030a"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.46, "#ff8c3820");
      },
      pre(t, A, o, st) {
        this.cx = o.vcx;
        this.cy = 0.5;
        this.e = st.smEnergy;
        this.spin = t * 0.62;
      },
      f(x, y, t, A, o, i, j) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const r2 = dx * dx + dy * dy;
        const coreR = 0.105;
        // Front horizontal accretion disk (flattened perspective)
        const dyFlat = dy * 3.4;
        const rd2 = dx * dx + dyFlat * dyFlat;
        const inFront = dy > -0.015 && rd2 > 0.0085 && rd2 < 0.135;
        if (inFront) {
          const rd = Math.sqrt(rd2);
          const a = Math.atan2(dyFlat, dx);
          const doppler = 1.15 - 0.5 * (dx / rd);
          const I = (noise(a * 3 - this.spin / rd, rd * 24) * 0.6 + 0.4) * (1 - (rd - 0.09) * 3.6) * doppler * (1 + 0.25 * this.e);
          if (I > 0.12) {
            o.v = I > 1 ? 1 : I;
            o.c = I > 0.78 ? 0 : I > 0.52 ? 1 : I > 0.3 ? 2 : 3;
            if (I > 0.86) o.t = 1;
            return;
          }
        }
        // Event horizon shadow & glowing photon ring
        if (r2 < coreR * coreR) return;
        const r = Math.sqrt(r2);
        if (r < coreR + 0.025 + this.e * 0.008) {
          o.v = 0.85 + 0.15 * this.e;
          o.c = r < coreR + 0.01 ? 0 : 1;
          return;
        }
        // Gravitationally lensed upper/lower halo arch
        if (r < 0.24) {
          const arch = 1 - (r - coreR) / 0.135;
          const swirl = noise(Math.atan2(dy, dx) * 3 - this.spin * 1.4, r * 18);
          const I = arch * arch * (0.5 + 0.7 * swirl) * (1 + 0.3 * this.e);
          if (I > 0.14) {
            o.v = I > 1 ? 1 : I;
            o.c = I > 0.65 ? 1 : I > 0.38 ? 2 : 3;
            return;
          }
        }
        const st = hash(i * 19 + 3, j * 29 + 7);
        if (st > 0.98) {
          o.v = (0.35 + 0.65 * st) * (0.6 + 0.4 * Math.sin(t * 1.8 + st * 80));
          o.c = st > 0.994 ? 0 : 1;
          o.g = st > 0.995 ? 6 : 1;
        }
      },
    },

    // 11. Spiral Galaxy (Upgraded: centered in viewBox + nebulae + shooting meteors)
    galaxy: {
      pal: ["#ffffff", "#e2d4ff", "#b9a3ff", "#6e6eff", "#ff7bd5", "#3c2e78"],
      ink: "#09071a",
      inkA: 0.36,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#040312"], [0.5, "#0b0824"], [1, "#060414"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.56, "#6e6eff22");
      },
      pre(t, A, o) {
        const spin = t * 0.26;
        this.cx = o.vcx;
        this.spin = spin;
        this.dCos = Math.cos(spin * 0.4);
        this.dSin = Math.sin(spin * 0.4);
        // Periodic shooting meteor
        const mCyc = wrap(t * 0.18, 1);
        this.meteorOn = mCyc < 0.22;
        if (this.meteorOn) {
          const mp = mCyc / 0.22;
          const mSeed = Math.floor(t * 0.18);
          this.mx = o.vx0 + o.vw * (0.15 + 0.7 * hash(mSeed, 3)) + mp * 0.38;
          this.my = 0.08 + 0.32 * hash(mSeed, 7) + mp * 0.22;
        }
      },
      f(x, y, t, A, o, i, j) {
        if (this.meteorOn) {
          const mdx = x - this.mx;
          const mdy = y - this.my;
          if (mdx < 0 && mdx > -0.14 && Math.abs(mdy - mdx * 0.58) < 0.012) {
            o.v = sat(1 + mdx / 0.14);
            o.c = 0;
            o.g = 18;
            return;
          }
        }
        const dx = x - this.cx;
        const dy = (y - 0.5) * 1.45;
        const r2 = dx * dx + dy * dy;
        if (r2 < 0.0081) {
          const r = Math.sqrt(r2);
          o.v = 1 - r * 4;
          o.c = r < 0.04 ? 0 : 1;
          if (r < 0.05) o.t = 1;
          return;
        }
        if (r2 < 0.52) {
          const r = Math.sqrt(r2);
          const arm = Math.cos(Math.atan2(dy, dx) * 2 - r * 11 + this.spin);
          const baseInt = (arm * 0.58 + 0.42) * Math.exp(-r * 2.5);
          if (baseInt > 0.09) {
            const dust = noise(dx * 5 + this.dCos, dy * 5 + this.dSin) * 0.68 + noise(dx * 10 + this.dCos + 7, dy * 10 + this.dSin + 3) * 0.32;
            const intensity = baseInt * (0.6 + 0.75 * dust);
            if (intensity > 0.12) {
              const v = intensity * 1.65;
              o.v = v > 1 ? 1 : v;
              o.c = intensity > 0.55 ? 1 : intensity > 0.36 ? 2 : dust > 0.62 ? 4 : intensity > 0.22 ? 3 : 5;
              return;
            }
          }
        }
        const st = hash(i * 17 + 3, j * 31 + 7);
        if (st > 0.976) {
          o.v = (0.4 + 0.6 * st) * (0.55 + 0.45 * Math.sin(t * 2.1 + st * 90));
          o.c = st > 0.992 ? 0 : st > 0.985 ? 2 : 4;
          o.g = st > 0.993 ? 6 : 1;
        }
      },
    },

    // 12. Fireflies (NEW! Dark pine silhouettes + warm drifting fireflies pulsing to melody)
    fireflies: {
      pal: ["#f4ffb0", "#d5e59d", "#74a862", "#2c4c38", "#12261e", "#081410"],
      ink: "#071410",
      inkA: 0.42,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#05110f"], [0.6, "#0b221a"], [1, "#071712"]]);
        glow(g, w * 0.5, h * 0.72, h * 0.55, "#74a86218");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureColumnScratch(cols);
        ensureParticleGrid(cols * rows);
        colScratchOwner = "fireflies";
        const XS = st.X;
        for (let i = 0; i < cols; i++) {
          const x = XS[i];
          colF0[i] = 0.78 - 0.14 * tri(x * 4.2 + 0.3) * (0.4 + 0.6 * hash(Math.floor(x * 4.2), 7));
        }
        const e = o.e || 0;
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        for (let k = 0; k < 34; k++) {
          let fx = wrap(hash(k, 3) * A + 0.08 * Math.sin(t * (0.35 + 0.25 * hash(k, 5)) + k * 2.1), A);
          let fy = 0.18 + 0.68 * hash(k, 7) + 0.06 * Math.cos(t * (0.45 + 0.2 * hash(k, 9)) + k);
          if (o.mActive) {
            fx += (o.mx * A - fx) * 0.04;
            fy += (o.my - fy) * 0.04;
          }
          const blink = 0.35 + 0.65 * Math.max(0, Math.sin(t * (1.8 + hash(k, 13) * 2.2) + k * 4.3));
          partVal[k] = sat(blink * (0.85 + 0.45 * e));
          putParticle(cols, rows, (fx * invCw) | 0, (fy * invCh) | 0, k);
        }
      },
      f(x, y, t, A, o, i, j, p) {
        const pk = partGrid[p];
        if (pk >= 0 && partVal[pk] > 0.18) {
          const g = partVal[pk];
          o.v = g;
          o.c = g > 0.72 ? 0 : 1;
          o.g = g > 0.78 ? 6 : 15;
          return;
        }
        if (y > 0.88) { o.t = 1; o.c = 5; return; }
        if (y > colF0[i]) { o.t = 1; o.c = y > colF0[i] + 0.06 ? 4 : 3; return; }
        const h = hash(i, j);
        if (y < 0.55 && h > 0.99) {
          o.v = 0.35 + 0.3 * Math.sin(t * 1.5 + h * 70);
          o.c = 1;
          o.g = 1;
        }
      },
    },

    // 13. Sky Lanterns (NEW! Warm glowing lanterns rising above reflective lake)
    lanterns: {
      pal: ["#fff3cc", "#ffd080", "#ff9442", "#c84c38", "#3a3878", "#181b44"],
      ink: "#0b0e28",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#080c24"], [0.65, "#141a44"], [0.82, "#1c2254"], [1, "#0b0f2a"]]);
        glow(g, w * 0.5, h * 0.78, h * 0.5, "#ff94421c");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureParticleGrid(cols * rows);
        const e = st.smEnergy;
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        const lake = 0.82;
        for (let k = 0; k < lanternState.length; k++) {
          const ls = lanternState[k];
          const lx = o.vx0 + o.vw * hash(k, 3) + 0.035 * Math.sin(t * 0.5 + k * 2.1);
          const ly = 0.84 - wrap(hash(k, 7) + t * (0.045 + 0.035 * hash(k, 11)), 0.96);
          const s = 0.018 + 0.018 * hash(k, 13);
          const gr = s * 2.3;
          ls.x = lx;
          ls.y = ly;
          ls.s = s;
          ls.sw = s * 0.85;
          ls.sh = s * 1.15;
          ls.gr2 = gr * gr;
          ls.invGr = 1 / gr;
          ls.warm = 0.78 + 0.22 * Math.sin(t * 3.5 + k * 5) + e * 0.18;

          // Splat lantern body + halo into spatial particle grid
          const i0 = Math.max(0, ((lx - gr) * invCw) | 0);
          const i1 = Math.min(cols - 1, ((lx + gr) * invCw) | 0);
          const j0 = Math.max(0, ((ly - gr) * invCh) | 0);
          const j1 = Math.min(rows - 1, ((ly + gr) * invCh) | 0);
          for (let cj = j0; cj <= j1; cj++) {
            for (let ci = i0; ci <= i1; ci++) putParticle(cols, rows, ci, cj, k);
          }
          // Splat lake reflection if lantern is close to the water horizon
          const ry = 2 * lake - ly;
          if (ry >= lake - 0.03 && ry <= 1.04) {
            const ri0 = Math.max(0, ((lx - ls.sw) * invCw) | 0);
            const ri1 = Math.min(cols - 1, ((lx + ls.sw) * invCw) | 0);
            const rj0 = Math.max((lake * invCh) | 0, ((ry - ls.sh - 0.01) * invCh) | 0);
            const rj1 = Math.min(rows - 1, ((ry + ls.sh + 0.01) * invCh) | 0);
            for (let cj = rj0; cj <= rj1; cj++) {
              for (let ci = ri0; ci <= ri1; ci++) putParticle(cols, rows, ci, cj, k);
            }
          }
        }
      },
      f(x, y, t, A, o, i, j, p) {
        const lake = 0.82;
        const isRefl = y > lake;
        const pk = partGrid[p];
        if (pk >= 0) {
          const ls = lanternState[pk];
          const yy = isRefl ? 2 * lake - y + 0.008 * Math.sin(y * 140 + t * 2.2) : y;
          const dx = x - ls.x;
          const dy = yy - ls.y;
          if ((dx < 0 ? -dx : dx) < ls.sw && (dy < 0 ? -dy : dy) < ls.sh) {
            if (isRefl) { o.v = 0.42; o.c = 2; o.g = 14; return; }
            o.t = 1;
            o.c = dy > ls.sh * 0.2 ? 0 : dy > -ls.sh * 0.35 ? 1 : 2;
            return;
          }
          if (!isRefl) {
            const d2 = dx * dx + dy * dy;
            if (d2 < ls.gr2) {
              o.v = sat((1 - Math.sqrt(d2) * ls.invGr) * 0.55 * ls.warm);
              o.c = 2;
              return;
            }
          }
        }
        if (isRefl) {
          if (noise(x * 12, y * 50 + t * 0.5) > 0.76) { o.v = 0.24; o.c = 4; o.g = 14; }
          return;
        }
        const st = hash(i, j);
        if (st > 0.985) {
          o.v = (0.4 + 0.5 * st) * (0.6 + 0.4 * Math.sin(t * 1.7 + st * 75));
          o.c = 0;
          o.g = st > 0.995 ? 6 : 1;
        }
      },
    },

    // 14. Starry Catnap (NEW! Sleeping cat on moonlit hill breathing & twitching ear/tail to music)
    catnap: {
      pal: ["#fff5d6", "#ffc88a", "#e8924f", "#b05e32", "#4a3b7a", "#262254", "#15163a", "#f2a0b4", "#1b1d40"],
      ink: "#090b24",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#070922"], [0.58, "#16184a"], [1, "#0d0f32"]]);
        glow(g, w * 0.24, h * 0.22, h * 0.38, "#fff5d618");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureColumnScratch(cols);
        this.catX = o.vx0 + o.vw * 0.72;
        this.catY = 0.78;
        this.moonX = o.vx0 + o.vw * 0.22;
        this.breath = Math.sin(t * 1.2);
        this.e = st.smEnergy;
        const gk = `${cols}|${A.toFixed(3)}`;
        if (catGeomKey !== gk || colScratchOwner !== "catnap") {
          catGeomKey = gk;
          colScratchOwner = "catnap";
          const XS = st.X;
          for (let i = 0; i < cols; i++) {
            const x = XS[i];
            colF0[i] = 0.8 + 0.03 * Math.sin(x * 3.1 + 2) + 0.015 * noise(x * 6, 3); // far hill
            colF1[i] = 0.85 + 0.018 * Math.sin(x * 2.6 + 1); // near hill
          }
        }
      },
      f(x, y, t, A, o, i, j) {
        // Curled sleeping cat
        const u = (x - this.catX) * 6.2;
        const v = (y - this.catY) * 6.2;
        if (u > -1.35 && u < 1.3 && v > -0.75 && v < 0.8) {
          const yb = (v - 0.58) / (1 + 0.045 * this.breath) + 0.58;
          const hx = u + 0.76;
          const hy = v - 0.22 - 0.012 * this.breath;
          const hd2 = hx * hx + (hy * 1.08) ** 2;
          // Ears (right ear twitches with music energy!)
          if (hy < -0.14 && hy > -0.63) {
            const wEar = 0.19 * (hy + 0.63) * 2.04;
            const twitch = this.e * 0.06 * Math.sin(t * 8);
            const dxL = Math.abs(hx + 0.26);
            const dxR = Math.abs(hx - 0.2 - twitch);
            if (dxL < wEar) { o.t = 1; o.c = dxL < wEar * 0.42 && hy > -0.5 ? 7 : 2; return; }
            if (dxR < wEar) { o.t = 1; o.c = dxR < wEar * 0.42 && hy > -0.5 ? 7 : 2; return; }
          }
          if (hd2 < 0.16) {
            o.t = 1;
            o.c = 2;
            if (Math.abs(hy + 0.03) < 0.055 && (Math.abs(hx + 0.19) < 0.07 || Math.abs(hx - 0.19) < 0.07)) { o.c = 8; o.g = 3; }
            else if (Math.abs(hx) < 0.065 && Math.abs(hy - 0.1) < 0.05) o.c = 7;
            else if (hy > 0.09) o.c = 1;
            return;
          }
          // Swishing tail
          const tv = 0.46 + 0.09 * Math.sin(u * 1.5 + 0.4 + this.e * Math.sin(t * 3.8) * 0.8);
          if (u > -0.4 && u < 1.08 && Math.abs(v - tv) < 0.13) {
            o.t = 1;
            o.c = Math.sin(u * 9) > 0.35 ? 3 : 2;
            return;
          }
          // Curled body
          const q = (u - 0.1) ** 2 + (yb / 0.6) ** 2;
          if (q < 1) {
            o.t = 1;
            o.c = Math.sin(u * 7 + yb * 2.4) > 0.42 || (q > 0.78 && yb > 0.2) ? 3 : 2;
            return;
          }
        }
        // Floating Zzz above cat
        const zCyc = wrap(t * 0.32, 1);
        const zx = this.catX - 0.16 - zCyc * 0.04;
        const zy = this.catY - 0.12 - zCyc * 0.14;
        if (Math.abs(x - zx) < o.cw * 0.7 && Math.abs(y - zy) < o.ch * 0.7) {
          o.v = (1 - zCyc) * 0.85;
          o.c = 0;
          o.g = 23;
          return;
        }
        if (y > colF1[i]) { o.t = 1; o.c = 6; return; }
        if (y > colF0[i]) { o.t = 1; o.c = 5; return; }
        // Crescent moon
        const mdx = x - this.moonX;
        const mdy = y - 0.22;
        if (mdx * mdx + mdy * mdy < 0.0081 && (mdx - 0.038) ** 2 + (mdy + 0.018) ** 2 > 0.0064) {
          o.t = 1;
          o.c = 0;
          return;
        }
        const st = hash(i, j);
        if (st > 0.982) {
          o.v = (0.4 + 0.6 * st) * (0.6 + 0.4 * Math.sin(t * 1.9 + st * 85));
          o.c = st > 0.993 ? 0 : 1;
          o.g = st > 0.994 ? 6 : 1;
        }
      },
    },

    // 15. Pine Campfire (NEW! Cozy forest campfire flames + embers dancing with bass)
    campfire: {
      pal: ["#fff5d0", "#ffd166", "#ff8c38", "#d64528", "#2d4238", "#16241f", "#0b1312"],
      ink: "#0b0e10",
      inkA: 0.4,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#070c12"], [0.65, "#101c1a"], [1, "#18100b"]]);
        glow(g, w * 0.5, h * 0.78, h * 0.52, "#ff8c382c");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureColumnScratch(cols);
        ensureParticleGrid(cols * rows);
        colScratchOwner = "campfire";
        const XS = st.X;
        this.fx = o.vcx;
        this.e = st.smEnergy;
        for (let i = 0; i < cols; i++) {
          const x = XS[i];
          const distCenter = Math.abs(x - this.fx);
          colF0[i] = distCenter < 0.22 ? 0.82 : 0.68 - 0.16 * tri(x * 5.2 + 0.4);
        }
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        for (let k = 0; k < 32; k++) {
          const life = wrap(hash(k, 5) + t * (0.19 + 0.14 * hash(k, 9)), 1);
          const ex = this.fx + (hash(k, 3) - 0.5) * 0.16 + 0.04 * Math.sin(t * 2.5 + k * 2) * life;
          const ey = 0.82 - life * (0.48 + this.e * 0.12);
          partVal[k] = 1 - life;
          putParticle(cols, rows, (ex * invCw) | 0, (ey * invCh) | 0, k);
        }
      },
      f(x, y, t, A, o, i, j, p) {
        // Layered roaring flame
        const dx = x - this.fx;
        const base = 0.86;
        if (y <= base && y > 0.44 && Math.abs(dx) < 0.14) {
          const hNorm = (base - y) / (0.28 + this.e * 0.08);
          if (hNorm >= 0 && hNorm < 1) {
            const sway = (noise(y * 8, t * 4.2) - 0.5) * 0.06 * hNorm;
            const halfW = 0.1 * (1 - hNorm * 0.85) * (0.82 + 0.35 * noise(x * 14, y * 10 + t * 5));
            const adx = Math.abs(dx - sway);
            if (adx < halfW) {
              const core = 1 - adx / halfW;
              o.t = hNorm < 0.65 ? 1 : 0;
              o.v = sat(core * (1 - hNorm * 0.45) + 0.2);
              o.c = hNorm < 0.28 && core > 0.45 ? 0 : hNorm < 0.56 ? 1 : hNorm < 0.8 ? 2 : 3;
              return;
            }
          }
        }
        const pk = partGrid[p];
        if (pk >= 0) {
          o.v = partVal[pk];
          o.c = partVal[pk] > 0.55 ? 1 : 2;
          o.g = 6;
          return;
        }
        if (y > 0.86) { o.t = 1; o.c = 6; return; }
        if (y > colF0[i]) { o.t = 1; o.c = y < colF0[i] + 0.04 ? 4 : 5; return; }
        const st = hash(i, j);
        if (y < 0.5 && st > 0.985) {
          o.v = 0.4 + 0.5 * Math.sin(t * 1.8 + st * 70);
          o.c = 0;
          o.g = 1;
        }
      },
    },

    // 16. Retro Sunset (Centered in viewBox + pulsing synth grid)
    retro: {
      pal: ["#fff3b0", "#ff9e5e", "#ff4d94", "#a83bff", "#00e5ff", "#1c0836", "#36125c"],
      ink: "#120424",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#0b021d"], [0.46, "#2a0944"], [0.6, "#7a1f6e"], [0.62, "#190633"], [1, "#0d0221"]]);
        glow(g, w * 0.5, h * 0.44, h * 0.45, "#ff4d9432");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureColumnScratch(cols);
        this.sunX = o.vcx;
        this.gridShift = t * 1.35;
        this.sunShift = t * 0.35;
        this.e = st.smEnergy;
        const gk = `${cols}|${A.toFixed(3)}|${o.vcx.toFixed(2)}`;
        if (retroGeomKey !== gk || colScratchOwner !== "retro") {
          retroGeomKey = gk;
          colScratchOwner = "retro";
          const XS = st.X;
          for (let i = 0; i < cols; i++) {
            const x = XS[i];
            const tPeak = tri(x * 2.3 + 0.2);
            colF0[i] = 0.6 - (0.05 + 0.13 * tPeak * tPeak + 0.02 * noise(x * 8, 4)) * sm(o.vw * 0.12, o.vw * 0.38, Math.abs(x - o.vcx));
          }
        }
      },
      f(x, y, t, A, o, i, j) {
        const horizon = 0.6;
        if (y > horizon) {
          const depth = (y - horizon) * 2.5;
          const z = 1 / (depth > 0.03 ? depth : 0.03);
          const gx = Math.abs(wrap((x - this.sunX) * z * 0.45, 1) - 0.5);
          const gz = Math.abs(wrap(z * 0.38 - this.gridShift, 1) - 0.5);
          if (gx < 0.055 * (0.6 + depth) || gz < 0.065) {
            o.v = sat((0.35 + 0.65 * depth) * (1 + 0.25 * this.e));
            o.c = gz < 0.065 ? 4 : 2;
            o.g = gx < gz ? 16 : 3;
          }
          return;
        }
        const mtn = colF0[i];
        if (y > mtn) { o.t = 1; o.c = y < mtn + 0.025 ? 3 : 5; return; }
        const dx = x - this.sunX;
        const dy = y - 0.43;
        if (dx * dx + dy * dy < 0.0361) {
          const band = (y - 0.24) * 2.6315789;
          if (band > 0.52 && ((band * 11 + this.sunShift) % 1) < 0.28 * band) return;
          o.t = 1;
          o.c = band < 0.34 ? 0 : band < 0.66 ? 1 : 2;
          return;
        }
        if (y < 0.46) {
          const st = hash(i, j);
          if (st > 0.986) { o.v = 0.55 + 0.45 * Math.sin(t * 2 + st * 70); o.c = 0; o.g = 1; }
        }
      },
    },

    // 17. Digital Rain (2-depth Matrix streams surging with audio energy)
    matrix: {
      pal: accentPalette("#5dff8a"),
      ink: "#030b06",
      inkA: 0.4,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#5dff8a";
        grad(g, w, h, [[0, "#020805"], [1, mixHex("#040c08", base, 0.12)]]);
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureColumnScratch(cols);
        colScratchOwner = "matrix";
        this.glyphStep = Math.floor(t * 7);
        for (let i = 0; i < cols; i++) {
          const speed = 0.38 + 0.68 * hash(i, 7);
          const tail = 0.22 + 0.28 * hash(i, 19);
          colF0[i] = wrap(t * speed + hash(i, 13) * 3.1, 1.45) - 0.15;
          colF1[i] = tail;
          colF2[i] = 1 / tail;
          // Secondary dim background stream
          colF3[i] = wrap(t * (speed * 0.55) + hash(i, 29) * 2.7, 1.45) - 0.15;
        }
      },
      f(x, y, t, A, o, i, j) {
        const dist = colF0[i] - y;
        if (dist >= 0 && dist < colF1[i]) {
          const fade = 1 - dist * colF2[i];
          const v = fade * 1.1;
          o.v = v > 1 ? 1 : v;
          o.c = dist < 0.028 ? 5 : fade > 0.72 ? 4 : fade > 0.45 ? 2 : 1;
          o.g = 1 + ((hash(i * 11 + this.glyphStep + j, j * 7) * 11) | 0);
          return;
        }
        const dist2 = colF3[i] - y;
        if (dist2 >= 0 && dist2 < 0.22) {
          o.v = (1 - dist2 * 4.545) * 0.34;
          o.c = 0;
          o.g = 1 + ((hash(i * 7 + this.glyphStep, j * 13) * 8) | 0);
        }
      },
    },

    // 18. Ember Dunes
    dunes: {
      pal: ["#ffe4b5", "#ffb46b", "#d97a46", "#9a4c44", "#5e2e3e", "#3a1b34", "#ffd9a8"],
      ink: "#2b1534",
      inkA: 0.4,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#24112e"], [0.42, "#542544"], [0.7, "#a85240"], [1, "#6b312d"]]);
        glow(g, w * 0.72, h * 0.36, h * 0.48, "#ffb46b34");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureLayerScratch(cols);
        const XS = st.X;
        for (let L = 0; L < 3; L++) {
          const D = DUNES[L];
          const off = L * cols;
          const shift = t * 0.008 * (L + 1);
          const freq = D[2];
          const phase = D[3];
          const base = D[0];
          const amp = D[1];
          for (let i = 0; i < cols; i++) {
            const x = XS[i] + shift;
            const q = x * freq + phase;
            const p = q - Math.floor(q);
            const crest = p < 0.72 ? (p * 1.3888889) * Math.sqrt(p * 1.3888889) : (1 - p) * 3.5714286;
            duneH[off + i] = base - amp * crest - 0.012 * noise(x * 4 + L * 5, L);
            const sq = (p - 0.72) * 3.5714286;
            duneS[off + i] = sq > 0 ? amp * 2.2 * Math.sqrt(sq) * (1 - sq) : 0;
          }
        }
        this.cols = cols;
        this.sunX = o.vx0 + o.vw * 0.72;
        this.t04 = t * 0.04;
      },
      f(x, y, t, A, o, i, j) {
        const cols = this.cols;
        if (y > 0.56) {
          for (let L = 0; L < 3; L++) {
            const idx = L * cols + i;
            const dy = duneH[idx];
            if (y > dy) { o.t = 1; o.c = y < dy + duneS[idx] ? L + 1 : L + 3; return; }
          }
        }
        const dx = x - this.sunX;
        const dy = y - 0.34;
        const sunD2 = dx * dx + dy * dy;
        if (sunD2 < 0.0121) { o.t = 1; o.c = sunD2 < 0.0049 ? 0 : 1; return; }
        if (y < 0.62) {
          const haze = noise(x * 3 + this.t04, y * 4) * 0.68 + noise(x * 6 + this.t04 + 5, y * 8 + 2) * 0.32;
          if (haze > 0.65) { o.v = (haze - 0.65) * 1.4; o.c = 6; return; }
        }
        if (y < 0.36) {
          const st = hash(i, j);
          if (st > 0.988) { o.v = 0.55 + 0.45 * Math.sin(t * 1.6 + st * 60); o.c = 0; o.g = 1; }
        }
      },
    },

    // 19. Sakura (Light scene: blossom branches + 2-phase fluttering petals with cursor wind)
    sakura: {
      pal: ["#ffd8e6", "#f5a4c2", "#d65282", "#6e4652", "#ffffff", "#f0b8cc"],
      ink: "#8a485f",
      inkA: 0.35,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#f5d7e3"], [0.55, "#fae9f0"], [1, "#fdf4f8"]]);
        glow(g, w * 0.78, h * 0.18, h * 0.55, "#ffffff80");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureColumnScratch(cols);
        colScratchOwner = "sakura";
        ensureParticleGrid(cols * rows);
        const XS = st.X;
        for (let i = 0; i < cols; i++) {
          const sR = A - XS[i];
          const sL = XS[i];
          colF0[i] = 0.006 * Math.sin(t * 0.6 + sR * 3);
          colF1[i] = 0.006 * Math.sin(t * 0.6 + sL * 3);
          colF2[i] = sR >= 0 && sR <= 0.85 ? branchY(sR, 0.85, true) + colF0[i] : -1;
          colF3[i] = sL >= 0 && sL <= 0.55 ? branchY(sL, 0.55, false) + colF1[i] : -1;
        }
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        const windPos = st.pWind;
        for (let k = 0; k < 36; k++) {
          const px = wrap(hash(k, 3) * A + windPos * (0.7 + 0.6 * hash(k, 5)) + 0.045 * Math.sin(t * 1.4 + k), A);
          const py = wrap(hash(k, 7) + t * (0.065 + 0.06 * hash(k, 11)), 1.08) - 0.04;
          partKind[k] = hash(k, 17) > 0.5 ? 1 : 0;
          partVal[k] = Math.sin(t * 4.5 + k * 2) > 0 ? 1 : 0;
          putParticle(cols, rows, (px * invCw) | 0, (py * invCh) | 0, k);
        }
        this.t04 = t * 0.4;
        this.t02 = t * 0.02;
      },
      f(x, y, t, A, o, i, j, p) {
        if (y <= 0.45) {
          const sR = A - x;
          if (sR >= -0.04 && sR <= 0.91) {
            const sway = colF0[i];
            for (let k = 0; k < BRANCH_R.length; k++) {
              const fl = BRANCH_R[k];
              const r = fl[2];
              const ds = sR - fl[0];
              if (ds > r || ds < -r) continue;
              const dy = y - fl[1] - sway;
              if (dy > r || dy < -r) continue;
              const d2 = ds * ds + dy * dy;
              if (d2 > fl[3]) continue;
              const d = Math.sqrt(d2);
              const a = Math.atan2(dy, ds) + fl[4] + Math.sin(this.t04 + fl[5]) * 0.2;
              const petal = r * (0.62 + 0.38 * Math.abs(Math.cos(a * 2.5)));
              if (d < petal) { o.t = 1; o.c = d < r * 0.24 ? 2 : d > petal * 0.75 ? 1 : 0; return; }
            }
            const byR = colF2[i];
            if (byR >= 0 && Math.abs(y - byR) < 0.02 * (1 - sR * 1.1764706) + 0.005) { o.t = 1; o.c = 3; return; }
          }
          if (y <= 0.37 && x <= 0.61) {
            const sway = colF1[i];
            for (let k = 0; k < BRANCH_L.length; k++) {
              const fl = BRANCH_L[k];
              const r = fl[2];
              const ds = x - fl[0];
              if (ds > r || ds < -r) continue;
              const dy = y - fl[1] - sway;
              if (dy > r || dy < -r) continue;
              const d2 = ds * ds + dy * dy;
              if (d2 > fl[3]) continue;
              const d = Math.sqrt(d2);
              const a = Math.atan2(dy, ds) + fl[4] + Math.sin(this.t04 + fl[5]) * 0.2;
              const petal = r * (0.62 + 0.38 * Math.abs(Math.cos(a * 2.5)));
              if (d < petal) { o.t = 1; o.c = d < r * 0.24 ? 2 : d > petal * 0.75 ? 1 : 0; return; }
            }
            const byL = colF3[i];
            if (byL >= 0 && Math.abs(y - byL) < 0.02 * (1 - x * 1.8181818) + 0.005) { o.t = 1; o.c = 3; return; }
          }
        }
        const pk = partGrid[p];
        if (pk >= 0) {
          o.v = 0.88;
          o.c = partKind[pk];
          o.g = partVal[pk] ? 20 : 14;
          return;
        }
        const cloud = noise(x * 2.2 + this.t02, y * 2.8) * 0.7 + noise(x * 4.4 + this.t02, y * 5.6) * 0.3;
        if (cloud > 0.72) { o.v = (cloud - 0.72) * 1.2; o.c = 4; }
      },
    },

    // 20. Snowfall (Upgraded: winter pine trees + warm glowing cabin + chimney smoke + 3-layer snow)
    snow: {
      pal: ["#ffffff", "#dce9f5", "#9eb9d0", "#5a7c99", "#375169", "#ffd584"],
      ink: "#5c7d99",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#bdd4e7"], [0.6, "#dceaf5"], [1, "#eef5fa"]]);
        glow(g, w * 0.5, h * 0.15, h * 0.65, "#ffffff70");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureColumnScratch(cols);
        ensureParticleGrid(cols * rows);
        this.cabX = o.vx0 + o.vw * 0.78;
        this.t = t;
        const gk = `${cols}|${A.toFixed(3)}`;
        if (snowGeomKey !== gk || colScratchOwner !== "snow") {
          snowGeomKey = gk;
          colScratchOwner = "snow";
          const XS = st.X;
          for (let i = 0; i < cols; i++) {
            const x = XS[i];
            colF0[i] = 0.72 - 0.11 * tri(x * 1.4 + 0.3) - 0.03 * noise(x * 7, 2);
            colF1[i] = 0.85 - 0.04 * Math.sin(x * 3.1 + 0.6) - 0.015 * noise(x * 9, 5);
            // Pine tree silhouettes on left & far right
            const pineDist = Math.abs(x - (o.vx0 + o.vw * 0.15));
            colF2[i] = pineDist < 0.2 ? 0.64 + 0.16 * tri(x * 9.5 + 0.4) : 1;
          }
        }
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        const windPos = st.pWind;
        for (let k = 0; k < 56; k++) {
          const layer = k % 3;
          const speed = 0.045 + layer * 0.035 + 0.04 * hash(k, 9);
          const px = wrap(hash(k, 2) * A + windPos * (0.32 + layer * 0.22) + 0.025 * Math.sin(t * 0.9 + k * 1.7), A);
          const py = wrap(hash(k, 5) + t * speed, 1.06) - 0.03;
          partVal[k] = 0.4 + layer * 0.3;
          putParticle(cols, rows, (px * invCw) | 0, (py * invCh) | 0, k);
        }
      },
      f(x, y, t, A, o, i, j, p) {
        const pk = partGrid[p];
        if (pk >= 0) {
          const z = partVal[pk];
          o.v = 0.65 + 0.35 * z;
          o.c = z > 0.65 ? 0 : 1;
          o.g = z > 0.8 ? 6 : 1;
          return;
        }
        // Cozy winter cabin with warm glowing window & rising chimney smoke
        const cdx = x - this.cabX;
        const cBase = 0.85;
        if (y > 0.56 && y < cBase && Math.abs(cdx) < 0.12) {
          if (y > 0.74 && Math.abs(cdx) < 0.075) {
            if (Math.abs(cdx) < 0.024 && y > 0.77 && y < 0.82) { o.t = 1; o.c = 5; return; }
            o.t = 1;
            o.c = 4;
            return;
          }
          // Pitched snow roof
          if (y >= 0.67 && y <= 0.745 && Math.abs(cdx) < (y - 0.665) * 1.15) {
            o.t = 1;
            o.c = y < 0.705 ? 0 : 3;
            return;
          }
          // Rising chimney smoke puff
          if (y < 0.68 && Math.abs(cdx - 0.035 - 0.02 * Math.sin(y * 18 - t * 2)) < 0.018) {
            o.v = sm(0.56, 0.68, y) * 0.55;
            o.c = 1;
            o.g = 14;
            return;
          }
        }
        const ridgeNear = colF1[i];
        if (y > ridgeNear) { o.t = 1; o.c = y < ridgeNear + 0.025 ? 0 : 1; return; }
        if (y > colF2[i]) { o.t = 1; o.c = 3; return; }
        const ridgeFar = colF0[i];
        if (y > ridgeFar) { o.t = 1; o.c = y < ridgeFar + 0.025 ? 0 : 2; }
      },
    },

    // 21. Velvet Waves (Minimal accent-tinted silk waves)
    velvet: {
      pal: accentPalette("#c5a3f6"),
      ink: "#09080f",
      inkA: 0.32,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#c5a3f6";
        grad(g, w, h, [
          [0, mixHex("#06060a", base, 0.08)],
          [0.5, mixHex("#0b0a14", base, 0.14)],
          [1, mixHex("#0f0d1c", base, 0.2)],
        ]);
        glow(g, w * 0.5, h * 0.5, h * 0.6, base + "18");
      },
      pre(t) {
        this.dx1 = t * 0.022;
        this.dy1 = -t * 0.017;
        this.dx2 = 3.7 - t * 0.015;
        this.dy2 = 5.1 + t * 0.02;
        this.tFold = t * 0.28;
      },
      f(x, y, t, A, o) {
        const x1 = x * 1.45;
        const y1 = y * 1.65;
        const w1 = noise(x1 + this.dx1, y1 + this.dy1) * 0.68 + noise(x1 * 2.03 + this.dx1 + 17.1, y1 * 2.03 + this.dy1 + 9.7) * 0.32;
        const w2 = noise(x1 + this.dx2, y1 + this.dy2);
        const fold = Math.sin((x * 2.1 + y * 2.7 + w1 * 2.3 + w2 * 1.5) * 2.5 - this.tFold);
        const ridge = fold < 0 ? -fold : fold;
        if (ridge > 0.78) {
          const k = sm(0.78, 0.99, ridge);
          o.v = k * 0.66;
          o.c = k > 0.84 ? 4 : k > 0.52 ? 3 : 2;
        } else if (w1 > 0.63) {
          o.v = sm(0.63, 0.88, w1) * 0.3;
          o.c = 1;
        }
      },
    },

    // 22. Cyber Radar (Audio-reactive rotating sonar + spectrum ring + frequency blips; calm copy: radar_calm)
    radar: {
      pal: ["#0e3b2e", "#197558", "#24b886", "#34f5a4", "#a8ffdd", "#ffffff", "#ff5c93"],
      ink: "#04120e",
      inkA: 0.36,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#03090a"], [0.5, "#061618"], [1, "#03080a"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.52, "#34f5a41e");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureParticleGrid(cols * rows);
        this.bands = updateSmooth24(t, o, st);
        this.cx = o.vcx + (st.smMx - 0.5) * 0.04;
        this.cy = 0.5 + (st.smMy - 0.5) * 0.03;
        this.maxR = Math.min(0.45, o.vw * 0.44);
        this.maxR2 = this.maxR * this.maxR;
        this.sweep = wrap(t * (o.ambient ? 0.62 : 1.55), TWO_PI);
        this.bass = st.smBass;
        this.beat = st.beat;
        this.ringW = Math.max(0.011, o.ch * 0.6);
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        for (let k = 0; k < radarBlips.length; k++) {
          const ang = wrap(k * (TWO_PI / 12) + 0.16 * Math.sin(t * 0.25 + k * 1.7), TWO_PI);
          const dist = this.maxR * (0.22 + 0.64 * hash(k, 7));
          const delta = wrap(this.sweep - ang, TWO_PI);
          const trail = delta < 2.4 ? 1 - delta / 2.4 : 0;
          const amp = this.bands[(k * 2) % 24];
          const gVal = sat(trail * (0.42 + 0.85 * amp + 0.25 * this.beat));
          const bx = this.cx + Math.cos(ang) * dist;
          const by = this.cy + Math.sin(ang) * dist;
          const bl = radarBlips[k];
          bl.x = bx;
          bl.y = by;
          bl.glow = gVal;
          bl.hot = amp > 0.56 ? 1 : 0;
          if (gVal > 0.18) {
            partVal[k] = gVal;
            partKind[k] = bl.hot;
            putParticle(cols, rows, (bx * invCw) | 0, (by * invCh) | 0, k);
          }
        }
      },
      f(x, y, t, A, o, i, j, p) {
        const pk = partGrid[p];
        if (pk >= 0) {
          o.v = sat(partVal[pk] * 1.15);
          o.c = partKind[pk] ? 6 : 5;
          o.g = partVal[pk] > 0.65 ? 19 : 15;
          return;
        }
        const dx = x - this.cx;
        const dy = y - this.cy;
        const d2 = dx * dx + dy * dy;
        if (d2 > this.maxR2 * 1.08) return;
        const d = Math.sqrt(d2);
        const nr = d / this.maxR;
        const ang = wrap(Math.atan2(dy, dx), TWO_PI);
        const delta = wrap(this.sweep - ang, TWO_PI);
        // Rotating sonar sweep beam + fading phosphor trail
        if (nr <= 1.0 && delta < 0.085) {
          o.v = sat(0.88 + 0.2 * this.beat);
          o.c = delta < 0.032 ? 5 : 4;
          o.g = 11;
          return;
        }
        // Frequency-modulated inner spectrum ring
        const bPos = (ang / TWO_PI) * 24;
        const b0 = bPos | 0;
        const b1 = b0 === 23 ? 0 : b0 + 1;
        const amp = this.bands[b0] * (1 - (bPos - b0)) + this.bands[b1] * (bPos - b0);
        const specR = this.maxR * (0.48 + amp * 0.24 + this.beat * 0.04);
        if (Math.abs(d - specR) < this.ringW) {
          o.v = sat(0.45 + 0.55 * amp + 0.25 * this.beat);
          o.c = amp > 0.62 ? 4 : 3;
          o.g = 6;
          return;
        }
        // Concentric tactical range rings
        const ringMod = Math.abs((nr * 4) - Math.round(nr * 4));
        if (nr <= 1.02 && nr > 0.08 && ringMod < 0.055) {
          o.v = nr > 0.94 ? 0.58 + 0.28 * this.beat : 0.34;
          o.c = nr > 0.94 ? 3 : 2;
          o.g = 1;
          return;
        }
        // Phosphor sweep wedge behind leading beam
        if (nr <= 1.0 && delta < 1.35) {
          const wedge = (1 - delta / 1.35);
          o.v = wedge * wedge * (0.48 + 0.28 * this.bass);
          o.c = wedge > 0.55 ? 3 : 1;
          return;
        }
        // Faint center crosshair
        if (nr <= 1.0 && (Math.abs(dx) < this.ringW * 0.45 || Math.abs(dy) < this.ringW * 0.45)) {
          o.v = 0.22;
          o.c = 1;
          o.g = Math.abs(dx) < Math.abs(dy) ? 16 : 3;
        }
      },
    },

    // 23. Neon Plasma (Audio-reactive demoscene fluid interference contours; calm copy: plasma_calm)
    plasma: {
      pal: accentPalette("#c5a3f6"),
      ink: "#080712",
      inkA: 0.32,
      bg(g, w, h, pal) {
        const base = pal?.[2] || "#c5a3f6";
        grad(g, w, h, [
          [0, "#05050b"],
          [0.5, mixHex("#0b0918", base, 0.16)],
          [1, "#06050d"],
        ]);
        glow(g, w * 0.5, h * 0.5, h * 0.58, base + "24");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureColumnScratch(cols);
        colScratchOwner = "plasma";
        this.bands = updateSmooth24(t, o, st);
        this.bass = st.smBass;
        this.beat = st.beat;
        this.t1 = t * (o.ambient ? 0.34 : 0.72);
        this.t2 = t * (o.ambient ? 0.22 : 0.48);
        this.cx1 = o.vcx + 0.22 * Math.sin(this.t2 * 0.85);
        this.cy1 = 0.5 + 0.16 * Math.cos(this.t2 * 0.65);
        this.cx2 = o.vcx - 0.24 * Math.cos(this.t1 * 0.55);
        this.cy2 = 0.5 + 0.18 * Math.sin(this.t1 * 0.46);
        const XS = st.X;
        for (let i = 0; i < cols; i++) colF0[i] = Math.sin(XS[i] * 4.2 + this.t1);
      },
      f(x, y, t, A, o, i) {
        const dx1 = x - this.cx1;
        const dy1 = y - this.cy1;
        const dx2 = x - this.cx2;
        const dy2 = y - this.cy2;
        const d1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
        const d2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
        const w =
          colF0[i] +
          Math.sin(y * 5.0 - this.t2) +
          Math.sin(d1 * 11.5 - this.t1 * 1.5) +
          Math.cos(d2 * 9.8 + this.t2 * 1.3);
        const u = sat((w + 4) * 0.125);
        const band = this.bands[(u * 23) | 0];
        const q = u * 4.5;
        const f = q - (q | 0);
        // Fast triangle-wave approximation of |sin(u * PI * 4.5)| avoids 11k extra Math.sin/frame
        const iso = 1 - Math.abs(f * 2 - 1);
        if (iso > 0.76) {
          const ridge = sm(0.76, 0.99, iso);
          o.v = sat(ridge * (0.58 + 0.52 * band + 0.26 * this.beat));
          o.c = ridge > 0.82 && (band > 0.52 || this.beat > 0.35) ? 5 : ridge > 0.55 ? 4 : 3;
          if (ridge > 0.88 && band > 0.64) o.t = 1;
          return;
        }
        if (u > 0.44) {
          o.v = sat((u - 0.44) * (0.58 + 0.55 * band));
          o.c = u > 0.72 ? 2 : 1;
        }
      },
    },

    // 24. Moonlit Ocean (Calm: deep sapphire waves, shimmering moon path, distant lighthouse)
    ocean: {
      pal: ["#fff8e6", "#d8eeff", "#7cc4ff", "#3478c6", "#163b72", "#0b1e42", "#ffe08a"],
      ink: "#071326",
      inkA: 0.4,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#040917"], [0.48, "#0a1c3b"], [0.55, "#0e2954"], [1, "#040f24"]]);
        glow(g, w * 0.5, h * 0.24, h * 0.44, "#d8eeff26");
      },
      pre(t, A, o, st) {
        this.moonX = o.vcx + (st.smMx - 0.5) * 0.04;
        this.moonY = 0.24;
        this.lhX = o.vx0 + o.vw * 0.13;
        this.beamSin = Math.sin(t * 0.55);
        this.tWave = t * 0.95;
        this.tCloud = t * 0.03;
      },
      f(x, y, t, A, o, i, j) {
        const horizon = 0.54;
        if (y <= horizon) {
          // Full moon & subtle crater texture
          const mdx = x - this.moonX;
          const mdy = y - this.moonY;
          const md2 = mdx * mdx + mdy * mdy;
          if (md2 < 0.0052) {
            const cr = noise(mdx * 36 + 2, mdy * 36 + 5);
            o.t = 1;
            o.c = cr > 0.62 ? 1 : 0;
            return;
          }
          if (md2 < 0.017) {
            o.v = (1 - Math.sqrt(md2) / 0.13) * 0.42;
            o.c = 1;
            return;
          }
          // Distant lighthouse headland & rotating beam
          const ldx = x - this.lhX;
          if (y > 0.49 && Math.abs(ldx) < 0.075 * (1 + (y - 0.49) * 14)) {
            o.t = 1;
            o.c = 5;
            return;
          }
          if (y > 0.435 && y <= 0.495 && Math.abs(ldx) < 0.011 + (y - 0.435) * 0.08) {
            if (y < 0.452) { o.t = 1; o.c = 6; return; }
            o.t = 1;
            o.c = ((y * 55) | 0) & 1 ? 1 : 4;
            return;
          }
          if (this.beamSin > 0.1 && ldx > 0.012 && ldx < 0.52) {
            const beamY = 0.443 - ldx * 0.16;
            const spread = 0.008 + ldx * 0.07;
            const bd = Math.abs(y - beamY);
            if (bd < spread) {
              o.v = (1 - bd / spread) * (1 - ldx / 0.52) * this.beamSin * 0.65;
              o.c = 6;
              return;
            }
          }
          const cloud = noise(x * 2.1 + this.tCloud, y * 3.8);
          if (y < 0.46 && cloud > 0.72) {
            o.v = (cloud - 0.72) * 1.1;
            o.c = 3;
            return;
          }
          const st = hash(i, j);
          if (st > 0.985) {
            o.v = (0.4 + 0.55 * st) * (0.6 + 0.4 * Math.sin(t * 1.7 + st * 80));
            o.c = 1;
            o.g = st > 0.995 ? 6 : 1;
          }
          return;
        }
        // Moonlit rolling ocean waves below horizon
        const depth = (y - horizon) * 2.1739;
        const mDist = Math.abs(x - this.moonX);
        const pathW = 0.055 + depth * 0.17;
        const shimmer = Math.sin(y * 88 - this.tWave * 2.3 + noise(x * 7, y * 14 - this.tWave * 0.35) * 3.8);
        if (mDist < pathW) {
          const pathFade = 1 - mDist / pathW;
          if (shimmer > 0.15 - pathFade * 0.55) {
            o.v = sat((0.45 + 0.55 * pathFade) * (0.65 + 0.35 * shimmer));
            o.c = pathFade > 0.58 && shimmer > 0.55 ? 0 : 1;
            o.g = shimmer > 0.62 ? 3 : 14;
            return;
          }
        }
        const wave = Math.sin(x * (6.2 - depth * 2.4) + y * 28 - this.tWave + noise(x * 3, y * 6) * 2.2);
        if (wave > 0.48) {
          const k = sm(0.48, 0.98, wave);
          o.v = k * (0.34 + 0.42 * depth);
          o.c = k > 0.72 ? 2 : 3;
          o.g = 14;
        } else if (depth > 0.15 && hash(i, j) > 0.86) {
          o.v = 0.18 * depth;
          o.c = 4;
          o.g = 1;
        }
      },
    },

    // 25. Cyber Skyline (Calm: neon megacity towers, holographic moon, hover traffic, bay reflection)
    cybergrid: {
      pal: ["#fff0ff", "#ff5cd6", "#00f0ff", "#8b5cf6", "#1d1240", "#0e0926", "#ffd166"],
      ink: "#090418",
      inkA: 0.4,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#060314"], [0.48, "#150834"], [0.74, "#2c1058"], [0.76, "#0c0622"], [1, "#060314"]]);
        glow(g, w * 0.5, h * 0.34, h * 0.46, "#ff5cd624");
        glow(g, w * 0.28, h * 0.72, h * 0.34, "#00f0ff1c");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureColumnScratch(cols);
        this.moonX = o.vcx;
        this.rowHalf = Math.max(0.011, o.ch * 0.62);
        const gk = `${cols}|${A.toFixed(3)}`;
        if (cyberGeomKey !== gk || colScratchOwner !== "cybergrid") {
          cyberGeomKey = gk;
          colScratchOwner = "cybergrid";
          const XS = st.X;
          for (let i = 0; i < cols; i++) {
            const x = XS[i];
            const bNear = Math.floor(x * 8.5);
            const lx = x * 8.5 - bNear;
            const bFar = Math.floor(x * 13 + 3.2);
            colI0[i] = bNear;
            colI1[i] = bFar;
            colF0[i] = 0.74 - (0.14 + 0.32 * hash(bNear, 5)); // near roof
            colF1[i] = 0.74 - (0.22 + 0.34 * hash(bFar, 11)); // far roof
            const nh = hash(bNear, 19);
            colF2[i] = nh > 0.62 ? 1 : nh > 0.28 ? 2 : 3;
            colF3[i] = lx;
          }
        }
        // Smooth horizontal hover-traffic lanes
        for (let k = 0; k < cyberTraffic.length; k++) {
          const tr = cyberTraffic[k];
          const dir = (k & 1) === 0 ? 1 : -1;
          const speed = 0.14 + 0.14 * hash(k, 9);
          tr.dir = dir;
          tr.len = 0.08 + 0.08 * hash(k, 13);
          tr.y = 0.36 + 0.3 * hash(k, 3);
          const pos = wrap(hash(k, 7) * (A + 0.4) + t * speed * dir, A + 0.4) - 0.2;
          tr.x = pos;
          tr.col = dir > 0 ? 2 : 1;
        }
      },
      f(x, y, t, A, o, i, j) {
        const bay = 0.74;
        if (y <= bay) {
          // Hover traffic light streaks (confined to mid-sky lanes)
          if (y >= 0.34 && y <= 0.68) {
            for (let k = 0; k < cyberTraffic.length; k++) {
              const tr = cyberTraffic[k];
              if (Math.abs(y - tr.y) < this.rowHalf) {
                const dt = (tr.x - x) * tr.dir;
                if (dt >= 0 && dt < tr.len) {
                  o.v = 1 - dt / tr.len;
                  o.c = dt < 0.016 ? 0 : tr.col;
                  o.g = dt < 0.018 ? 6 : 3;
                  return;
                }
              }
            }
          }
          // Near skyscrapers
          const roofN = colF0[i];
          const lx = colF3[i];
          if (y > roofN && lx > 0.07 && lx < 0.93) {
            if (y < roofN + 0.014) { o.t = 1; o.c = colF2[i]; return; }
            const wx = Math.floor(lx * 6);
            const wy = Math.floor((y - roofN) * 32);
            if (Math.abs((lx * 6) - wx - 0.5) < 0.28 && Math.abs(((y - roofN) * 32) - wy - 0.5) < 0.28) {
              const lit = hash(colI0[i] * 29 + wx, wy * 13 + 7);
              if (lit > 0.74) {
                o.t = 1;
                o.c = lit > 0.92 ? 2 : lit > 0.84 ? 1 : 6;
                return;
              }
            }
            o.t = 1;
            o.c = 5;
            return;
          }
          // Far skyline silhouettes
          if (y > colF1[i]) {
            o.t = 1;
            o.c = 4;
            return;
          }
          // Holographic scanline moon
          const dx = x - this.moonX;
          const dy = y - 0.28;
          if (dx * dx + dy * dy < 0.021) {
            if (((y * 46) % 1) < 0.26) return;
            o.t = 1;
            o.c = y < 0.24 ? 0 : y < 0.32 ? 1 : 3;
            return;
          }
          const st = hash(i, j);
          if (st > 0.986) {
            o.v = 0.45 + 0.45 * Math.sin(t * 1.8 + st * 70);
            o.c = st > 0.994 ? 0 : 2;
            o.g = 1;
          }
          return;
        }
        // Shimmering neon reflections across the dark cyber bay
        const dy = y - bay;
        const rip = Math.sin(x * 34 + t * 2.1 + dy * 75);
        if (Math.abs(rip) > 0.55 && hash(i, j) > 0.35) {
          o.v = sm(0.27, 0, dy) * 0.76;
          o.c = colF2[i];
          o.g = 14;
        }
      },
    },

    // 26. Saturn Rings (Calm: tilted gas giant + Cassini-gap icy rings + orbiting moon)
    rings: {
      pal: ["#fff8e6", "#f7d49c", "#d99b66", "#9a6354", "#8fd3ff", "#c4a8ff", "#3c2b4a"],
      ink: "#090614",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#04030c"], [0.5, "#0d0920"], [1, "#050410"]]);
        glow(g, w * 0.5, h * 0.5, h * 0.52, "#d99b661a");
        glow(g, w * 0.72, h * 0.32, h * 0.36, "#8fd3ff14");
      },
      pre(t, A, o, st) {
        this.cx = o.vcx + (st.smMx - 0.5) * 0.035;
        this.cy = 0.5 + (st.smMy - 0.5) * 0.025;
        this.R = 0.145;
        this.R2 = this.R * this.R;
        this.invR = 1 / this.R;
        this.cosT = 0.9427;
        this.sinT = -0.3335;
        const mAng = t * 0.42;
        const mRx = Math.cos(mAng) * 0.42;
        const mRy = Math.sin(mAng) * 0.125;
        this.moonX = this.cx + mRx * this.cosT + mRy * this.sinT;
        this.moonY = this.cy - mRx * this.sinT + mRy * this.cosT;
        this.moonFront = Math.sin(mAng) > 0;
        this.tBand = t * 0.12;
      },
      f(x, y, t, A, o, i, j) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const d2 = dx * dx + dy * dy;
        // Orbiting moon (in front)
        const mdx = x - this.moonX;
        const mdy = y - this.moonY;
        const md2 = mdx * mdx + mdy * mdy;
        if (this.moonFront && md2 < 0.00058) {
          o.t = 1;
          o.c = mdx < 0 ? 0 : 4;
          return;
        }
        // Tilted ring plane coordinates
        const rx = dx * this.cosT - dy * this.sinT;
        const ry = dx * this.sinT + dy * this.cosT;
        const ryFlat = ry * 3.35;
        const rr2 = rx * rx + ryFlat * ryFlat;
        const inRingBand = rr2 > 0.034 && rr2 < 0.155;
        // Front half of rings (passes over planet)
        if (ry > 0 && inRingBand) {
          const rr = Math.sqrt(rr2);
          if (!(rr > 0.292 && rr < 0.312)) {
            const stripe = 0.55 + 0.45 * Math.sin(rr * 135);
            o.v = sat(stripe * (0.72 + 0.28 * (1 - (rr - 0.185) / 0.21)));
            o.c = rr < 0.25 ? 0 : rr < 0.295 ? 1 : rr < 0.35 ? 4 : 5;
            if (stripe > 0.8 && rr < 0.29) o.t = 1;
            return;
          }
        }
        // Gas giant planet sphere
        if (d2 < this.R2) {
          const nz = Math.sqrt(Math.max(0, 1 - d2 * this.invR * this.invR));
          const ndl = sat((-dx * 0.52 - dy * 0.34) * this.invR + nz * 0.78);
          const band = 0.5 + 0.5 * Math.sin(ry * 52 + noise(rx * 8 + this.tBand, ry * 12) * 1.4);
          // Subtle ring shadow near equator
          const shadow = ry > -0.028 && ry < 0.012 ? 0.62 : 1;
          const lit = ndl * (0.76 + 0.24 * band) * shadow;
          if (lit > 0.08) {
            o.t = lit > 0.35 ? 1 : 0;
            o.v = lit;
            o.c = lit > 0.78 ? 0 : lit > 0.54 ? 1 : lit > 0.32 ? 2 : 3;
          }
          return;
        }
        // Back half of rings (behind planet)
        if (ry <= 0 && inRingBand) {
          const rr = Math.sqrt(rr2);
          if (!(rr > 0.292 && rr < 0.312)) {
            const stripe = 0.55 + 0.45 * Math.sin(rr * 135);
            o.v = sat(stripe * 0.68);
            o.c = rr < 0.28 ? 1 : 4;
            return;
          }
        }
        // Orbiting moon (when behind planet)
        if (!this.moonFront && md2 < 0.00058) {
          o.t = 1;
          o.c = 4;
          return;
        }
        const neb = noise(x * 2.1, y * 2.4);
        if (neb > 0.72) {
          o.v = (neb - 0.72) * 0.95;
          o.c = 6;
          return;
        }
        const st = hash(i * 19 + 5, j * 31 + 11);
        if (st > 0.98) {
          o.v = (0.38 + 0.62 * st) * (0.6 + 0.4 * Math.sin(t * 1.8 + st * 85));
          o.c = st > 0.993 ? 0 : st > 0.987 ? 4 : 5;
          o.g = st > 0.994 ? 6 : 1;
        }
      },
    },

    // 27. Midnight Sakura (Calm dark-mode Japanese moonlit pagoda + luminous pink blossoms)
    cherry_night: {
      pal: ["#fff2f8", "#ffb3d9", "#ff5ca8", "#b83276", "#3d2654", "#1b1332", "#ffdca8"],
      ink: "#0c081c",
      inkA: 0.38,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#07061a"], [0.55, "#140e34"], [0.85, "#211546"], [1, "#0d0924"]]);
        glow(g, w * 0.62, h * 0.26, h * 0.44, "#ffdca822");
        glow(g, w * 0.82, h * 0.18, h * 0.42, "#ff5ca818");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureColumnScratch(cols);
        colScratchOwner = "cherry_night";
        ensureParticleGrid(cols * rows);
        const XS = st.X;
        for (let i = 0; i < cols; i++) {
          const sR = A - XS[i];
          colF0[i] = 0.006 * Math.sin(t * 0.55 + sR * 3);
          colF2[i] = sR >= 0 && sR <= 0.85 ? branchY(sR, 0.85, true) + colF0[i] : -1;
        }
        this.moonX = o.vx0 + o.vw * 0.62;
        this.pagX = o.vx0 + o.vw * 0.2;
        this.t04 = t * 0.36;
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        const windPos = st.pWind;
        for (let k = 0; k < 38; k++) {
          const px = wrap(hash(k, 3) * A + windPos * (0.65 + 0.55 * hash(k, 5)) + 0.04 * Math.sin(t * 1.2 + k), A);
          const py = wrap(hash(k, 7) + t * (0.055 + 0.05 * hash(k, 11)), 1.08) - 0.04;
          partKind[k] = hash(k, 17) > 0.45 ? 1 : 2;
          partVal[k] = Math.sin(t * 4.0 + k * 2.1) > 0 ? 1 : 0;
          putParticle(cols, rows, (px * invCw) | 0, (py * invCh) | 0, k);
        }
      },
      f(x, y, t, A, o, i, j, p) {
        // Moonlit luminous sakura branch at top-right
        if (y <= 0.45) {
          const sR = A - x;
          if (sR >= -0.04 && sR <= 0.91) {
            const sway = colF0[i];
            for (let k = 0; k < BRANCH_R.length; k++) {
              const fl = BRANCH_R[k];
              const r = fl[2];
              const ds = sR - fl[0];
              if (ds > r || ds < -r) continue;
              const dy = y - fl[1] - sway;
              if (dy > r || dy < -r) continue;
              const d2 = ds * ds + dy * dy;
              if (d2 > fl[3]) continue;
              const d = Math.sqrt(d2);
              const a = Math.atan2(dy, ds) + fl[4] + Math.sin(this.t04 + fl[5]) * 0.2;
              const petal = r * (0.62 + 0.38 * Math.abs(Math.cos(a * 2.5)));
              if (d < petal) { o.t = 1; o.c = d < r * 0.25 ? 0 : d > petal * 0.72 ? 2 : 1; return; }
            }
            const byR = colF2[i];
            if (byR >= 0 && Math.abs(y - byR) < 0.02 * (1 - sR * 1.1764706) + 0.005) { o.t = 1; o.c = 4; return; }
          }
        }
        // Glowing drifting pink petals
        const pk = partGrid[p];
        if (pk >= 0) {
          o.v = 0.9;
          o.c = partKind[pk];
          o.g = partVal[pk] ? 20 : 14;
          return;
        }
        // Multi-tier Japanese pagoda silhouette on the left
        const pdx = Math.abs(x - this.pagX);
        if (y > 0.47 && y < 0.87 && pdx < 0.14) {
          if (y < 0.54 && pdx < 0.009) { o.t = 1; o.c = 4; return; }
          const tier = y < 0.63 ? 0 : y < 0.74 ? 1 : 2;
          const tTop = tier === 0 ? 0.54 : tier === 1 ? 0.63 : 0.74;
          const tLocal = y - tTop;
          const eaveW = 0.068 + tier * 0.028;
          if (tLocal < 0.042 && pdx < 0.02 + (tLocal / 0.042) * eaveW) { o.t = 1; o.c = 4; return; }
          if (pdx < 0.036 + tier * 0.014) {
            if (tier === 2 && pdx < 0.015 && y > 0.8 && y < 0.845) { o.t = 1; o.c = 6; return; }
            o.t = 1;
            o.c = 5;
            return;
          }
        }
        // Moonlit hill base
        if (y > 0.86 + 0.018 * Math.sin(x * 3.1 + 1)) { o.t = 1; o.c = 5; return; }
        // Warm luminous moon
        const mdx = x - this.moonX;
        const mdy = y - 0.27;
        const md2 = mdx * mdx + mdy * mdy;
        if (md2 < 0.0115) { o.t = 1; o.c = md2 < 0.007 ? 0 : 6; return; }
        const st = hash(i, j);
        if (st > 0.985) {
          o.v = (0.35 + 0.55 * st) * (0.6 + 0.4 * Math.sin(t * 1.6 + st * 75));
          o.c = 0;
          o.g = st > 0.995 ? 6 : 1;
        }
      },
    },

    // 28. Crystal Prism (Calm minimalist glass prism refracting pastel spectrum rays)
    prism: {
      pal: ["#ffffff", "#ff6b9d", "#ffb347", "#ffe66d", "#5ef2b6", "#5cd1ff", "#b98cff", "#353954"],
      ink: "#070812",
      inkA: 0.34,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#05060b"], [0.5, "#0b0c16"], [1, "#06070d"]]);
        glow(g, w * 0.54, h * 0.52, h * 0.44, "#b98cff16");
      },
      pre(t, A, o, st) {
        this.cx = o.vcx + (st.smMx - 0.5) * 0.03;
        this.cy = 0.52 + (st.smMy - 0.5) * 0.025;
        this.sz = 0.2;
        this.shimmer = t * 1.2;
        this.edgeW = Math.max(0.013, o.ch * 0.65);
      },
      f(x, y, t, A, o, i, j) {
        const dx = x - this.cx;
        const dy = y - this.cy;
        const sz = this.sz;
        const topY = -sz * 0.95;
        const botY = sz * 0.72;
        const halfW = (dy - topY) * 0.64;
        const inTri = dy >= topY && dy <= botY && Math.abs(dx) <= halfW;
        if (inTri) {
          const dLeft = Math.abs(Math.abs(dx) - halfW);
          const dBot = botY - dy;
          if (dLeft < this.edgeW || dBot < this.edgeW) {
            o.v = 0.94;
            o.c = 0;
            o.g = dBot < this.edgeW ? 3 : dx < 0 ? 17 : 18;
            return;
          }
          // Soft internal refracted caustic sheen
          const beamY = -0.02 + dx * 0.14;
          const spread = 0.025 + sat((dx + 0.12) * 3.5) * 0.08;
          const bd = Math.abs(dy - beamY);
          if (bd < spread) {
            const k = 1 - bd / spread;
            o.v = k * 0.45;
            o.c = 1 + (sat((dy - beamY + spread) / (spread * 2)) * 5.99 | 0);
            return;
          }
          if (((i + j) & 3) === 0) { o.v = 0.14; o.c = 7; o.g = 1; }
          return;
        }
        // Incoming pure white beam from left
        if (dx < 0) {
          const inY = this.cy - 0.035 - dx * 0.24;
          const bd = Math.abs(y - inY);
          if (bd < this.edgeW * 1.25) {
            const pulse = 0.78 + 0.22 * Math.sin(dx * 18 - this.shimmer);
            o.v = (1 - bd / (this.edgeW * 1.25)) * pulse;
            o.c = 0;
            o.g = bd < this.edgeW * 0.5 ? 4 : 3;
            return;
          }
        }
        // Refracted 6-band pastel rainbow fan exiting right
        if (dx > 0.04) {
          const ax = x - (this.cx + 0.035);
          const ay = y - (this.cy - 0.01);
          const ang = Math.atan2(ay, ax);
          if (ang >= -0.14 && ang <= 0.34) {
            const u = (ang + 0.14) / 0.48;
            const bIdx = 1 + Math.min(5, (u * 6) | 0);
            const bandFrac = Math.abs((u * 6) - ((u * 6) | 0) - 0.5);
            const distFade = sm(0.95, 0.05, ax);
            const wave = 0.72 + 0.28 * Math.sin(ax * 14 - this.shimmer + bIdx * 0.6);
            o.v = sat((1 - bandFrac * 0.65) * distFade * wave * 0.92);
            o.c = bIdx;
            o.g = bandFrac < 0.25 ? 4 : 3;
            return;
          }
        }
        const st = hash(i * 17 + 9, j * 23 + 3);
        if (st > 0.991) {
          o.v = 0.32 + 0.32 * Math.sin(t * 1.5 + st * 70);
          o.c = 0;
          o.g = 1;
        }
      },
    },

    // 29. Molten Magma (Calm volcanic obsidian plates cracked by glowing magma fissures)
    lava: {
      pal: ["#fff8d6", "#ffd04d", "#ff7722", "#c82818", "#3a161a", "#1a0c10"],
      ink: "#12070a",
      inkA: 0.42,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#14090d"], [0.5, "#230d10"], [1, "#12070a"]]);
        glow(g, w * 0.5, h * 0.55, h * 0.6, "#ff6b2222");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureParticleGrid(cols * rows);
        this.tx = t * 0.055;
        this.ty = -t * 0.04;
        this.pulse = 0.88 + 0.12 * Math.sin(t * 0.8);
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        for (let k = 0; k < 26; k++) {
          const life = wrap(hash(k, 5) + t * (0.09 + 0.07 * hash(k, 9)), 1);
          const ax = wrap(hash(k, 3) * A + 0.04 * Math.sin(t * 1.1 + k * 2), A);
          const ay = 1.04 - life * 1.08;
          partVal[k] = Math.sin(life * Math.PI);
          putParticle(cols, rows, (ax * invCw) | 0, (ay * invCh) | 0, k);
        }
      },
      f(x, y, t, A, o, i, j, p) {
        const pk = partGrid[p];
        if (pk >= 0 && partVal[pk] > 0.15) {
          o.v = partVal[pk] * 0.9;
          o.c = partVal[pk] > 0.6 ? 1 : 2;
          o.g = 6;
          return;
        }
        const wx = x * 2.05 + this.tx;
        const wy = y * 2.05 + this.ty;
        const warp = noise(wx * 0.85, wy * 0.85) * 1.15;
        const n1 = noise(wx + warp, wy - warp * 0.7);
        const f1 = 1 - Math.abs(n1 * 2 - 1);
        const h1 = f1 * f1 * f1;
        let heat = h1;
        if (h1 < 0.46) {
          const n2 = noise(wx * 2.2 - this.ty, wy * 2.2 + this.tx);
          const f2 = 1 - Math.abs(n2 * 2 - 1);
          const h2 = f2 * f2 * f2 * f2 * 0.72;
          if (h2 > heat) heat = h2;
        }
        heat *= this.pulse;
        if (heat > 0.22) {
          o.v = sat(heat * 1.12);
          o.c = heat > 0.78 ? 0 : heat > 0.56 ? 1 : heat > 0.38 ? 2 : 3;
          if (heat > 0.76) o.t = 1;
          return;
        }
        if (n1 > 0.62) {
          o.v = 0.24;
          o.c = 4;
          o.g = 2;
        }
      },
    },

    // 30. Misty Pines (Calm layered Pacific Northwest pine ridges, valley fog, gliding birds)
    forest: {
      pal: ["#e6fff5", "#9be7cf", "#4fa890", "#27665c", "#143d3b", "#0a2124"],
      ink: "#091b1e",
      inkA: 0.4,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#0b1e25"], [0.46, "#163b42"], [0.76, "#285d60"], [1, "#0d2326"]]);
        glow(g, w * 0.72, h * 0.24, h * 0.48, "#9be7cf22");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        ensureColumnScratch(cols);
        this.moonX = o.vx0 + o.vw * 0.72;
        this.fogX = t * 0.05;
        this.rowHalf = Math.max(0.012, o.ch * 0.68);
        this.colHalf = Math.max(0.012, o.cw * 0.75);
        const gk = `${cols}|${A.toFixed(3)}`;
        if (forestGeomKey !== gk || colScratchOwner !== "forest") {
          forestGeomKey = gk;
          colScratchOwner = "forest";
          const XS = st.X;
          for (let i = 0; i < cols; i++) {
            const x = XS[i];
            colF0[i] = 0.54 - 0.14 * tri(x * 1.15 + 0.25) - 0.04 * tri(x * 3.4 + 0.7); // far mountain
            colF1[i] = 0.68 - 0.1 * tri(x * 1.85 + 0.6) - 0.026 * tri(x * 19 + 0.2); // mid pines
            colF2[i] = 0.82 - 0.06 * tri(x * 2.4 + 0.15) - 0.036 * tri(x * 24 + 0.5); // near pines
          }
        }
        for (let k = 0; k < gliderBirds.length; k++) {
          const b = gliderBirds[k];
          b.x = wrap(hash(k, 3) * A + t * (0.042 + 0.018 * hash(k, 7)), A);
          b.y = 0.14 + 0.24 * hash(k, 11) + 0.015 * Math.sin(t * 1.3 + k * 2.1);
          b.g = Math.sin(t * 3.8 + k * 2.3) > 0 ? 12 : 13;
        }
      },
      f(x, y, t, A, o, i) {
        // Near pine silhouette + drifting low mist
        const r2 = colF2[i];
        if (y > r2) {
          o.t = 1;
          o.c = y < r2 + 0.025 ? 4 : 5;
          return;
        }
        const fogLow = noise(x * 2.1 + this.fogX * 1.5, y * 5.2);
        if (y > r2 - 0.11 && fogLow > 0.56) {
          o.v = sm(0.56, 0.92, fogLow) * 0.55;
          o.c = 1;
          o.g = 14;
          return;
        }
        // Mid pine ridge
        const r1 = colF1[i];
        if (y > r1) {
          o.t = 1;
          o.c = y < r1 + 0.025 ? 3 : 4;
          return;
        }
        const fogMid = noise(x * 1.8 - this.fogX, y * 4.5 + 3);
        if (y > r1 - 0.12 && fogMid > 0.58) {
          o.v = sm(0.58, 0.94, fogMid) * 0.45;
          o.c = 0;
          o.g = 14;
          return;
        }
        // Far mountain ridge
        const r0 = colF0[i];
        if (y > r0) {
          o.t = 1;
          o.c = y < r0 + 0.022 ? 2 : 3;
          return;
        }
        // Gliding birds in upper valley sky
        for (let k = 0; k < gliderBirds.length; k++) {
          const b = gliderBirds[k];
          if (Math.abs(x - b.x) < this.colHalf && Math.abs(y - b.y) < this.rowHalf) {
            o.v = 0.85;
            o.c = 2;
            o.g = b.g;
            return;
          }
        }
        // Pale dawn moon
        const mdx = x - this.moonX;
        const mdy = y - 0.22;
        const md2 = mdx * mdx + mdy * mdy;
        if (md2 < 0.0046) { o.t = 1; o.c = 0; return; }
        if (md2 < 0.016) { o.v = (1 - Math.sqrt(md2) / 0.126) * 0.35; o.c = 1; }
      },
    },

    // 31. Pastel Clouds (Calm light scene: sunlit peach/lavender drifting cumulus clouds + gliding birds)
    clouds: {
      pal: ["#ffffff", "#fff2ea", "#ffd4e0", "#c6c2f0", "#8daae0", "#5b72ad"],
      ink: "#6d7fb2",
      inkA: 0.32,
      bg(g, w, h) {
        grad(g, w, h, [[0, "#9ebde8"], [0.42, "#cbbff0"], [0.76, "#f7ced6"], [1, "#ffe5cf"]]);
        glow(g, w * 0.76, h * 0.22, h * 0.48, "#ffffff88");
      },
      pre(t, A, o, st) {
        const cols = st.cols;
        const rows = st.rows;
        ensureParticleGrid(cols * rows);
        this.sunX = o.vx0 + o.vw * 0.76;
        this.sunY = 0.22;
        this.tFar = t * 0.025;
        this.tMid = t * 0.05;
        this.tNear = t * 0.08;
        const invCw = 1 / o.cw;
        const invCh = 1 / o.ch;
        for (let k = 0; k < 4; k++) {
          const bx = wrap(hash(k, 5) * A + t * (0.048 + 0.02 * hash(k, 9)), A);
          const by = 0.18 + 0.28 * hash(k, 13) + 0.016 * Math.sin(t * 1.4 + k * 2.5);
          partKind[k] = Math.sin(t * 4.2 + k * 2.1) > 0 ? 12 : 13;
          putParticle(cols, rows, (bx * invCw) | 0, (by * invCh) | 0, k);
        }
      },
      f(x, y, t, A, o, i, j, p) {
        // Gliding distant birds (O(1) spatial grid lookup)
        const pk = partGrid[p];
        if (pk >= 0) {
          o.v = 0.85;
          o.c = 5;
          o.g = partKind[pk];
          return;
        }
        // Foreground billowy cumulus cloud bank
        if (y > 0.56) {
          const c0 = noise(x * 2.2 - this.tNear, y * 2.8);
          const cNear = c0 > 0.35 ? c0 * 0.65 + noise(x * 4.6 - this.tNear * 1.4, y * 5.2) * 0.35 : c0;
          const rim = 0.74 - cNear * 0.22;
          if (y > rim) {
            o.t = 1;
            o.c = y < rim + 0.05 ? 0 : y < rim + 0.12 ? 1 : 2;
            return;
          }
        }
        // Mid-sky drifting puffy clouds
        if (y > 0.24 && y < 0.76) {
          const m0 = noise(x * 1.9 - this.tMid + 4.2, y * 3.4);
          if (m0 > 0.44) {
            const cMid = m0 * 0.68 + noise(x * 4.1 - this.tMid * 1.2, y * 6.6) * 0.32;
            if (cMid > 0.63) {
              const k = sm(0.63, 0.88, cMid);
              o.t = k > 0.52 ? 1 : 0;
              o.v = 0.55 + 0.45 * k;
              o.c = k > 0.55 ? 0 : 3;
              return;
            }
          }
        }
        // Soft sunlit disc & halo
        const dx = x - this.sunX;
        const dy = y - this.sunY;
        const sd2 = dx * dx + dy * dy;
        if (sd2 < 0.0064) { o.t = 1; o.c = 0; return; }
        if (sd2 < 0.025) { o.v = (1 - Math.sqrt(sd2) / 0.158) * 0.45; o.c = 1; return; }
        // High wispy cirrus trails
        if (y < 0.44) {
          const ci = noise(x * 1.5 - this.tFar, y * 6.2);
          if (ci > 0.7) { o.v = (ci - 0.7) * 1.4; o.c = 0; o.g = 14; }
        }
      },
    },
  };

  // Pure CPU 32-bit software pixel blitter: 1 single dirty-rect putImageData/frame (zero GPU atlas/IPC flood!)
  const stateCache = new WeakMap();
  const previewState = {};
  const glyphMasks = new Map();
  const MAX_MASKS = 12;
  const BG_W = 160;
  const BG_H = 90;
  const cell = {
    v: 0, c: 0, t: 0, g: -1, cw: 0, ch: 0, dt: 0.033, preview: false, ambient: false, e: 0, p: 0,
    vx0: 0, vx1: 1, vw: 1, vcx: 0.5, mx: 0.5, my: 0.5, mActive: false,
    glyphs: "ascii",
    audioBands: null, eqGain: 1, eqLive: false, isPlaying: false, trackMs: 0,
    customSource: null, customPalRgb: null, customVersion: 0, customIsVideo: false,
  };
  const ALPHA = [0.45, 0.65, 0.85, 1];
  const DIM = [0.22, 0.5, 0.66, 1];
  const TILE_GLYPHS = [2, 2, 7, 7, 9, 10, 1, 8];

  function freeCanvas(c) {
    if (!c) return;
    c.width = 0;
    c.height = 0;
  }

  function resolvePalette(id, sc, options) {
    if (id === "custom" && Array.isArray(options?.customPalette) && options.customPalette.length >= 2) {
      return options.customPalette.slice(0, 8);
    }
    if (SCENE_META[id]?.usesAccent && options?.accent) {
      return accentPalette(options.accent);
    }
    return sc.pal;
  }

  // Rasterize font glyphs ONCE into ~3 KB Uint8Array masks (perGlyph for 2D previews + strip for WebGL2 R8 texture)
  function maskFor(glyphs, aw, ah) {
    const key = `${glyphs}|${aw}|${ah}`;
    const existing = glyphMasks.get(key);
    if (existing) return existing;
    if (glyphMasks.size >= MAX_MASKS) glyphMasks.delete(glyphMasks.keys().next().value);
    const chars = GLYPHS[glyphs] || GLYPHS.ascii;
    const count = chars.length;
    const w = count * aw;
    const h = ah;
    const c = makeCanvas(w, h);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#ffffff";
    g.font = `${Math.max(4, Math.round(ah * 0.78))}px "Cascadia Mono", Consolas, Menlo, Monaco, monospace`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (let i = 1; i < count; i++) {
      g.fillText(chars[i], i * aw + aw * 0.5, ah * 0.54);
    }
    const px = g.getImageData(0, 0, w, h).data;
    const cellArea = aw * ah;
    const perGlyph = new Uint8Array(count * cellArea);
    const strip = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        strip[rowOff + x] = px[((rowOff + x) << 2) + 3];
      }
    }
    for (let gi = 1; gi < count; gi++) {
      const base = gi * cellArea;
      const gx = gi * aw;
      for (let y = 0; y < ah; y++) {
        const srcRow = y * w + gx;
        const dstRow = base + y * aw;
        for (let x = 0; x < aw; x++) {
          perGlyph[dstRow + x] = strip[srcRow + x];
        }
      }
    }
    freeCanvas(c);
    const entry = { perGlyph, strip, count, w, h };
    glyphMasks.set(key, entry);
    return entry;
  }

  // Native-resolution WebGL2 1-draw-call ASCII shader (crisp 1:1 / Retina glyphs, ~28 KB/frame upload, <1% GPU)
  const GL_VS = `#version 300 es
out vec2 vUv;
void main() {
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  gl_Position = vec4(x, y, 0.0, 1.0);
  vUv = vec2((x + 1.0) * 0.5, 1.0 - (y + 1.0) * 0.5);
}`;

  const GL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uBg;
uniform sampler2D uGrid;
uniform sampler2D uAtlas;
uniform vec2 uRes;
uniform vec2 uCell;
uniform vec2 uGridSize;
uniform float uGlyphCount;
uniform float uGap;
uniform int uBraille;
uniform vec3 uPal[12];
uniform vec3 uInk;
uniform float uGridLine;
// PERF-2026-12-12: custom image/video sampled on the GPU (no getImageData readback).
// uSrcMode: 0 = CPU glyph grid, 1 = glyphs from uSrc, 2 = HD Braille from uSrc.
uniform sampler2D uSrc;
uniform int uSrcMode;
uniform vec4 uSrcRect;
uniform float uSrcLod;
uniform float uStrength;
uniform int uPalCount;

const float BAYER[16] = float[16](
  0.03125, 0.53125, 0.15625, 0.65625,
  0.78125, 0.28125, 0.90625, 0.40625,
  0.21875, 0.71875, 0.09375, 0.59375,
  0.96875, 0.46875, 0.84375, 0.34375);
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float bayer(ivec2 p) {
  return BAYER[((p.y & 3) << 2) | (p.x & 3)];
}

int nearestPal(vec3 c) {
  int best = 0;
  float bd = 1e9;
  for (int k = 0; k < 12; k++) {
    if (k >= uPalCount) break;
    vec3 d = c - uPal[k];
    float dd = dot(d, d);
    if (dd < bd) { bd = dd; best = k; }
  }
  return best;
}

vec3 srcAt(vec2 gridPos, vec2 gridSize) {
  return textureLod(uSrc, uSrcRect.xy + gridPos / gridSize * uSrcRect.zw, uSrcLod).rgb;
}

void main() {
  vec2 px = vUv * uRes;
  vec2 cellIdx = floor(px / uCell);
  vec2 inCell = px - cellIdx * uCell;
  vec2 gridUv = (cellIdx + 0.5) / uGridSize;
  vec4 cd = texture(uGrid, gridUv);
  vec3 bg = texture(uBg, vUv).rgb;

  if (uGridLine > 0.0) {
    float gx = step(inCell.x, 1.0);
    float gy = step(inCell.y, 1.0);
    float edge = abs(vUv.x - 0.5) * 2.0;
    float lineA = max(gx * (0.015 + 0.032 * edge * edge), gy * 0.014) * uGridLine;
    bg = mix(bg, uPal[2], lineA);
  }

  if (uSrcMode == 1) {
    vec3 s = srcAt(cellIdx + 0.5, uGridSize);
    ivec2 ci = ivec2(cellIdx);
    float lv = clamp(dot(s, LUMA) * 1.12 + (bayer(ci) - 0.5) * 0.085, 0.05, 1.0);
    if (lv < 0.06) {
      fragColor = vec4(bg, 1.0);
      return;
    }
    int sg = lv >= 0.909 ? 11 : 1 + int(lv * 11.0);
    float a = (lv > 0.7 ? 1.0 : lv > 0.45 ? 0.85 : lv > 0.25 ? 0.65 : 0.45) * uStrength;
    vec2 sUv = vec2((float(sg) * uCell.x + inCell.x) / (uGlyphCount * uCell.x), inCell.y / uCell.y);
    float sm = texture(uAtlas, sUv).r;
    fragColor = vec4(mix(bg, uPal[nearestPal(s)], sm * a), 1.0);
    return;
  }

  if (uSrcMode == 2) {
    vec2 f = inCell / uCell;
    int mx = int(clamp(floor(f.x * 2.0), 0.0, 1.0));
    int my = int(clamp(floor(f.y * 4.0), 0.0, 3.0));
    vec2 sub = uGridSize * vec2(2.0, 4.0);
    ivec2 base = ivec2(cellIdx) * ivec2(2, 4);
    vec3 sum = vec3(0.0);
    float lit = 0.0;
    bool mine = false;
    for (int dy = 0; dy < 4; dy++) {
      for (int dx = 0; dx < 2; dx++) {
        ivec2 sp = base + ivec2(dx, dy);
        vec3 s = srcAt(vec2(sp) + 0.5, sub);
        if (dot(s, LUMA) > bayer(sp) * 0.92 + 0.04) {
          sum += s;
          lit += 1.0;
          if (dx == mx && dy == my) mine = true;
        }
      }
    }
    if (!mine) {
      fragColor = vec4(bg, 1.0);
      return;
    }
    vec2 local = fract(vec2(f.x * 2.0, f.y * 4.0));
    float d = length((local - 0.5) * vec2(1.0, 1.12));
    float dotOn = smoothstep(0.45, 0.25, d);
    fragColor = vec4(mix(bg, uPal[nearestPal(sum / lit)], dotOn * 0.95 * uStrength), 1.0);
    return;
  }

  int g = int(floor(cd.r * 255.0 + 0.5));
  if (g == 0) {
    fragColor = vec4(bg, 1.0);
    return;
  }

  int flags = int(floor(cd.g * 255.0 + 0.5));
  int c = clamp(flags & 15, 0, 11);
  vec3 col = uPal[c];

  if (uBraille == 1) {
    vec2 f = inCell / uCell;
    int sx = int(clamp(floor(f.x * 2.0), 0.0, 1.0));
    int sy = int(clamp(floor(f.y * 4.0), 0.0, 3.0));
    vec2 local = fract(vec2(f.x * 2.0, f.y * 4.0));
    float d = length((local - 0.5) * vec2(1.0, 1.12));
    int bi = sy * 2 + sx;
    int bit = (bi == 0) ? 1 : (bi == 1) ? 8 : (bi == 2) ? 2 : (bi == 3) ? 16
            : (bi == 4) ? 4 : (bi == 5) ? 32 : (bi == 6) ? 64 : 128;
    float dotOn = ((g & bit) != 0) ? smoothstep(0.45, 0.25, d) : 0.0;
    fragColor = vec4(mix(bg, col, dotOn * cd.b), 1.0);
    return;
  }

  bool isTile = (flags & 16) != 0;
  vec2 aUv = vec2((float(g) * uCell.x + inCell.x) / (uGlyphCount * uCell.x), inCell.y / uCell.y);
  float ma = texture(uAtlas, aUv).r;

  if (isTile) {
    if (uGap > 0.0 && (inCell.x < uGap || inCell.y < uGap)) {
      fragColor = vec4(bg, 1.0);
      return;
    }
    vec3 outCol = mix(bg, col, cd.b);
    outCol = mix(outCol, uInk, ma * cd.a);
    fragColor = vec4(outCol, 1.0);
    return;
  }

  fragColor = vec4(mix(bg, col, ma * cd.b), 1.0);
}`;

  // PERF-2026-12-12: frosted glass under Spotify panels drawn here instead of CSS backdrop-filter.
  // Pass 1 renders the scene into uScene (mipmapped), pass 2 copies it and blurs inside the panel rectangles.
  const GL_FROST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uScene;
uniform vec2 uRes;
uniform vec4 uRects[8];
uniform float uRadii[8];
uniform int uRectCount;
uniform float uBlurPx;
uniform float uBlurLod;

float roundRectDist(vec2 p, vec4 r, float rad) {
  vec2 c = (r.xy + r.zw) * 0.5;
  vec2 h = (r.zw - r.xy) * 0.5;
  vec2 q = abs(p - c) - h + rad;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;
}

void main() {
  vec2 px = vUv * uRes;
  vec2 tuv = vec2(vUv.x, 1.0 - vUv.y);
  vec3 sharp = textureLod(uScene, tuv, 0.0).rgb;
  float inside = 0.0;
  for (int k = 0; k < 8; k++) {
    if (k >= uRectCount) break;
    inside = max(inside, clamp(0.5 - roundRectDist(px, uRects[k], uRadii[k]), 0.0, 1.0));
  }
  if (inside <= 0.0) {
    fragColor = vec4(sharp, 1.0);
    return;
  }
  vec2 step = uBlurPx / uRes;
  vec3 acc = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
      acc += textureLod(uScene, tuv + vec2(float(x), float(y)) * step, uBlurLod).rgb * w;
    }
  }
  fragColor = vec4(mix(sharp, acc / 16.0, inside), 1.0);
}`;

  function linkProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("Amethyst WebGL2 link error:", gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  // Lazily created on the first frame that needs frosted panels.
  function ensureFrost(gl, glRes, pw, ph) {
    if (!glRes.frost) {
      const prog = linkProgram(gl, GL_VS, GL_FROST_FS);
      if (!prog) {
        glRes.frostBroken = true;
        return null;
      }
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.useProgram(prog);
      gl.uniform1i(gl.getUniformLocation(prog, "uScene"), 4);
      glRes.frost = {
        prog,
        tex,
        fbo: gl.createFramebuffer(),
        w: 0,
        h: 0,
        uRes: gl.getUniformLocation(prog, "uRes"),
        uRects: gl.getUniformLocation(prog, "uRects"),
        uRadii: gl.getUniformLocation(prog, "uRadii"),
        uRectCount: gl.getUniformLocation(prog, "uRectCount"),
        uBlurPx: gl.getUniformLocation(prog, "uBlurPx"),
        uBlurLod: gl.getUniformLocation(prog, "uBlurLod"),
        rectBuf: new Float32Array(32),
        radiusBuf: new Float32Array(8),
      };
    }
    const fr = glRes.frost;
    if (fr.w !== pw || fr.h !== ph) {
      fr.w = pw;
      fr.h = ph;
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, fr.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, pw, ph, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fr.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fr.tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!ok) {
        glRes.frostBroken = true;
        return null;
      }
    }
    return fr;
  }

  function isVideoFrame(s) {
    return typeof VideoFrame === "function" && s instanceof VideoFrame;
  }

  // Uploads a custom image / video frame into a mipmapped texture; returns false if the browser refuses it.
  function uploadCustomSource(gl, glRes, src, key) {
    const [w, h] = sourceSize(src);
    if (!w || !h) return false;
    if (isVideoFrame(src) && glRes.videoFrameBroken) return false;
    try {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, glRes.texSrc);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.generateMipmap(gl.TEXTURE_2D);
    } catch (error) {
      if (isVideoFrame(src)) glRes.videoFrameBroken = true;
      glRes.srcKey = null;
      glRes.srcW = 0;
      return false;
    }
    glRes.srcKey = key ?? null;
    glRes.srcW = w;
    glRes.srcH = h;
    return true;
  }

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("Amethyst WebGL2 shader error:", gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function makeGlTex(gl, filter) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  function initGl(gl) {
    const prog = linkProgram(gl, GL_VS, GL_FS);
    if (!prog) return null;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.useProgram(prog);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const texBg = makeGlTex(gl, gl.LINEAR);
    const texGrid = makeGlTex(gl, gl.NEAREST);
    const texAtlas = makeGlTex(gl, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE3);
    const texSrc = makeGlTex(gl, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(prog, "uBg"), 0);
    gl.uniform1i(gl.getUniformLocation(prog, "uGrid"), 1);
    gl.uniform1i(gl.getUniformLocation(prog, "uAtlas"), 2);
    gl.uniform1i(gl.getUniformLocation(prog, "uSrc"), 3);
    return {
      prog,
      vao,
      texBg,
      texGrid,
      texAtlas,
      texSrc,
      srcKey: null,
      srcW: 0,
      srcH: 0,
      videoFrameBroken: false,
      frost: null,
      frostBroken: false,
      frostKey: "",
      lastMode: -1,
      uSrcMode: gl.getUniformLocation(prog, "uSrcMode"),
      uSrcRect: gl.getUniformLocation(prog, "uSrcRect"),
      uSrcLod: gl.getUniformLocation(prog, "uSrcLod"),
      uStrength: gl.getUniformLocation(prog, "uStrength"),
      uPalCount: gl.getUniformLocation(prog, "uPalCount"),
      palBuf: new Float32Array(36),
      uRes: gl.getUniformLocation(prog, "uRes"),
      uCell: gl.getUniformLocation(prog, "uCell"),
      uGridSize: gl.getUniformLocation(prog, "uGridSize"),
      uGlyphCount: gl.getUniformLocation(prog, "uGlyphCount"),
      uGap: gl.getUniformLocation(prog, "uGap"),
      uBraille: gl.getUniformLocation(prog, "uBraille"),
      uPal: gl.getUniformLocation(prog, "uPal"),
      uInk: gl.getUniformLocation(prog, "uInk"),
      uGridLine: gl.getUniformLocation(prog, "uGridLine"),
      gridW: 0,
      gridH: 0,
      atlasKey: "",
    };
  }

  function uploadGlBackground(gl, glRes, sc, pal) {
    const c = makeCanvas(BG_W, BG_H);
    const g = c.getContext("2d", { alpha: false });
    g.globalAlpha = 1;
    sc.bg(g, BG_W, BG_H, pal);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, glRes.texBg);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    freeCanvas(c);
  }

  // Bake scene gradient once into a packed little-endian Uint32Array (0xFFBBGGRR), freeing temp canvas immediately
  function bakeBackground32(st, sc, pal, pw, ph) {
    const c = makeCanvas(BG_W, BG_H);
    const g = c.getContext("2d", { alpha: false, willReadFrequently: true });
    g.globalAlpha = 1;
    sc.bg(g, BG_W, BG_H, pal);
    const src = g.getImageData(0, 0, BG_W, BG_H).data;
    freeCanvas(c);

    const len = pw * ph;
    if (!st.bg32 || st.bg32.length !== len) st.bg32 = new Uint32Array(len);
    const dst = st.bg32;
    const sxScale = (BG_W - 1) / Math.max(1, pw - 1);
    const syScale = (BG_H - 1) / Math.max(1, ph - 1);
    for (let y = 0; y < ph; y++) {
      const fy = y * syScale;
      const y0 = fy | 0;
      const y1 = y0 + 1 < BG_H ? y0 + 1 : y0;
      const wy = fy - y0;
      const iwy = 1 - wy;
      const row0 = y0 * BG_W;
      const row1 = y1 * BG_W;
      const dstRow = y * pw;
      for (let x = 0; x < pw; x++) {
        const fx = x * sxScale;
        const x0 = fx | 0;
        const x1 = x0 + 1 < BG_W ? x0 + 1 : x0;
        const wx = fx - x0;
        const iwx = 1 - wx;
        const p00 = (row0 + x0) << 2;
        const p10 = (row0 + x1) << 2;
        const p01 = (row1 + x0) << 2;
        const p11 = (row1 + x1) << 2;
        const w00 = iwx * iwy;
        const w10 = wx * iwy;
        const w01 = iwx * wy;
        const w11 = wx * wy;
        const r = (src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11) | 0;
        const gg = (src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11) | 0;
        const b = (src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11) | 0;
        dst[dstRow + x] = 0xFF000000 | (b << 16) | (gg << 8) | r;
      }
    }
  }

  function blitCell(u32, bg32, pw, ph, X, Y, aw, ah, gap, mask, cellArea, g, tile, fgR, fgG, fgB, ga256, inkR, inkG, inkB, ia256) {
    const hLim = Y + ah <= ph ? ah : ph - Y;
    const wLim = X + aw <= pw ? aw : pw - X;
    if (hLim <= 0 || wLim <= 0) return;
    if (!g) {
      for (let dy = 0; dy < hLim; dy++) {
        let off = (Y + dy) * pw + X;
        const end = off + wLim;
        for (; off < end; off++) u32[off] = bg32[off];
      }
      return;
    }
    const mBase = g * cellArea;
    if (tile) {
      const ita = 255 - ga256;
      const fgRt = fgR * ga256;
      const fgGt = fgG * ga256;
      const fgBt = fgB * ga256;
      for (let dy = 0; dy < hLim; dy++) {
        let off = (Y + dy) * pw + X;
        let mo = mBase + dy * aw;
        const inGapY = gap && dy < gap;
        for (let dx = 0; dx < wLim; dx++, off++, mo++) {
          const bp = bg32[off];
          if (inGapY || (gap && dx < gap)) {
            u32[off] = bp;
            continue;
          }
          let r = ((bp & 255) * ita + fgRt) >> 8;
          let gg = (((bp >>> 8) & 255) * ita + fgGt) >> 8;
          let b = (((bp >>> 16) & 255) * ita + fgBt) >> 8;
          const ma = mask[mo];
          if (ma) {
            const a = (ma * ia256) >> 8;
            const ia = 255 - a;
            r = (r * ia + inkR * a) >> 8;
            gg = (gg * ia + inkG * a) >> 8;
            b = (b * ia + inkB * a) >> 8;
          }
          u32[off] = 0xFF000000 | (b << 16) | (gg << 8) | r;
        }
      }
      return;
    }
    for (let dy = 0; dy < hLim; dy++) {
      let off = (Y + dy) * pw + X;
      let mo = mBase + dy * aw;
      for (let dx = 0; dx < wLim; dx++, off++, mo++) {
        const bp = bg32[off];
        const ma = mask[mo];
        if (!ma) {
          u32[off] = bp;
        } else {
          const a = (ma * ga256) >> 8;
          const ia = 255 - a;
          const r = ((bp & 255) * ia + fgR * a) >> 8;
          const gg = (((bp >>> 8) & 255) * ia + fgG * a) >> 8;
          const b = (((bp >>> 16) & 255) * ia + fgB * a) >> 8;
          u32[off] = 0xFF000000 | (b << 16) | (gg << 8) | r;
        }
      }
    }
  }

  // Crisp pixel-perfect 2x4 subpixel Braille dot rasterizer (0 KB atlas memory!)
  function blitBrailleCell(u32, bg32, pw, ph, X, Y, aw, ah, m, fgR, fgG, fgB, a256) {
    const hLim = Y + ah <= ph ? ah : ph - Y;
    const wLim = X + aw <= pw ? aw : pw - X;
    if (hLim <= 0 || wLim <= 0) return;
    for (let dy = 0; dy < hLim; dy++) {
      let off = (Y + dy) * pw + X;
      const end = off + wLim;
      for (; off < end; off++) u32[off] = bg32[off];
    }
    if (!m) return;
    const ia = 255 - a256;
    const fgRt = fgR * a256;
    const fgGt = fgG * a256;
    const fgBt = fgB * a256;
    const dotW = Math.max(1, (aw - 2) >> 1);
    const dotH = Math.max(1, (ah - 4) >> 2);
    const colX0 = 1;
    const colX1 = Math.min(wLim - dotW, Math.max(colX0 + dotW, aw >> 1));
    for (let sy = 0; sy < 4; sy++) {
      const py0 = Math.floor((sy * ah) / 4);
      const py1 = Math.min(hLim, py0 + dotH);
      for (let sx = 0; sx < 2; sx++) {
        if (!(m & BRAILLE_BITS[(sy << 1) | sx])) continue;
        const px0 = sx === 0 ? colX0 : colX1;
        const px1 = Math.min(wLim, px0 + dotW);
        for (let dy = py0; dy < py1; dy++) {
          let off = (Y + dy) * pw + X + px0;
          for (let dx = px0; dx < px1; dx++, off++) {
            const bp = bg32[off];
            const r = ((bp & 255) * ia + fgRt) >> 8;
            const gg = (((bp >>> 8) & 255) * ia + fgGt) >> 8;
            const b = (((bp >>> 16) & 255) * ia + fgBt) >> 8;
            u32[off] = 0xFF000000 | (b << 16) | (gg << 8) | r;
          }
        }
      }
    }
  }

  function release(ctx) {
    if (ctx) {
      const st = stateCache.get(ctx);
      if (st) {
        if (st.glRes && typeof ctx.deleteTexture === "function") {
          ctx.deleteTexture(st.glRes.texBg);
          ctx.deleteTexture(st.glRes.texGrid);
          ctx.deleteTexture(st.glRes.texAtlas);
          ctx.deleteTexture(st.glRes.texSrc);
          if (st.glRes.frost) {
            ctx.deleteTexture(st.glRes.frost.tex);
            ctx.deleteFramebuffer(st.glRes.frost.fbo);
            ctx.deleteProgram(st.glRes.frost.prog);
          }
          ctx.deleteVertexArray(st.glRes.vao);
          ctx.deleteProgram(st.glRes.prog);
          st.glRes = null;
        }
        st.bg32 = null;
        st.imgData = null;
        st.u32 = null;
        st.grid = null;
        stateCache.delete(ctx);
      }
    }
    previewState.bg32 = null;
    previewState.imgData = null;
    previewState.u32 = null;
    previewState.structKey = "";
    freeCanvas(sampleCanvas);
    sampleCanvas = null;
    sampleCtx = null;
    sampleCacheKey = "";
    sampleBuf = null;
  }

  function draw(ctx, width, height, sceneId, seconds, options = {}) {
    if (!(width > 0 && height > 0) || !ctx) return;
    const isGl = typeof ctx.createShader === "function";
    const pw = Math.max(1, Math.round(width));
    const ph = Math.max(1, Math.round(height));
    const dpr = Number.isFinite(options.dpr) && options.dpr > 0 ? options.dpr : 1;
    const meta = SCENE_META[sceneId];
    const sc = RENDERERS[meta?.renderer || sceneId] || RENDERERS.velvet;
    const isAmbient = Boolean(options.ambient || (meta && !meta.audio));
    const glyphs = GLYPHS[options.glyphs] ? options.glyphs : "ascii";
    const isPreview = Boolean(options.preview);
    const isHdBraille = sceneId === "custom" && glyphs === "braille";
    let baseCss = ph / dpr > 220 ? (SCALES[options.scale] || 14) : Math.max(4, (ph / dpr) / 20);
    let base = baseCss * dpr;
    const maxCells = !isPreview && options.maxCells > 0 ? options.maxCells : 0;
    if (maxCells > 0 && ph / dpr > 220) {
      const minBase = Math.sqrt((pw * ph) / (0.66 * maxCells));
      if (minBase > base) base = Math.ceil(minBase);
    }
    const ah = Math.max(3, Math.round(base));
    const aw = Math.max(2, Math.round(base * 0.66));
    const cols = Math.ceil(pw / aw);
    const rows = Math.ceil(ph / ah);
    const n = cols * rows;
    const A = pw / ph;
    const gap = aw >= 6 ? Math.max(1, Math.round(dpr)) : 0;
    const strength = Number.isFinite(options.strength) ? sat(options.strength) : 1;

    // Visible center viewBox (in normalized 0..A coords)
    const vb = options.viewBox;
    const vx0 = vb && vb.x1 > vb.x0 ? sat(vb.x0) * A : 0;
    const vx1 = vb && vb.x1 > vb.x0 ? sat(vb.x1) * A : A;
    const vw = Math.max(0.25, vx1 - vx0);
    const vcx = (vx0 + vx1) * 0.5;

    const pal = resolvePalette(sceneId, sc, options);
    const palSig = pal.join(",");
    let st;
    if (isPreview) {
      st = ensureAudioState(previewState);
    } else {
      st = stateCache.get(ctx);
      if (!st) { st = {}; stateCache.set(ctx, st); }
      ensureAudioState(st);
    }

    let glRes = null;
    if (isGl) {
      if (!st.glRes) {
        st.glRes = initGl(ctx);
        if (!st.glRes) throw new Error("Cannot initialize the WebGL scene shaders");
      }
      glRes = st.glRes;
    }

    // Per-canvas dt + smooth followers + strictly monotonic integrated phases
    let dt = 0.033;
    if (isPreview) {
      st.smEnergy = isAmbient ? 0 : (options.energy || 0);
      st.beat = isAmbient ? 0 : st.beat;
      st.smMx = 0.5;
      st.smMy = 0.5;
      st.pTravel = seconds * (isAmbient ? 0.72 : 1.1);
      st.pRing = 0.22;
      st.pRain = seconds * (isAmbient ? 1.45 : 1.8);
      st.pWind = seconds * (isAmbient ? 0.1 : 0.14);
    } else {
      if (st.lastT !== undefined) {
        dt = seconds > st.lastT ? Math.min(0.1, seconds - st.lastT) : 0;
      }
      st.lastT = seconds;
      const targetMx = options.mActive && Number.isFinite(options.mx) ? options.mx : 0.5;
      const targetMy = options.mActive && Number.isFinite(options.my) ? options.my : 0.5;
      const mRate = options.mActive ? 5.5 : 1.6;
      const mMix = 1 - Math.exp(-dt * mRate);
      st.smMx += (targetMx - st.smMx) * mMix;
      st.smMy += (targetMy - st.smMy) * mMix;
      if (isAmbient) {
        st.smEnergy = 0;
        st.beat = 0;
        st.pTravel += dt * 0.68;
        st.pRing += dt * 0.18;
        st.pRain += dt * 1.45;
        st.pWind += dt * (0.09 + (st.smMx - 0.5) * 0.12);
      } else {
        st.smEnergy = options.energy || 0;
        st.pTravel += dt * (0.85 + st.smBass * 1.45 + st.beat * 0.9);
        st.pRing += dt * (0.26 + st.smBass * 0.35 + st.beat * 0.3);
        st.pRain += dt * (1.7 + st.smEnergy * 0.9 + st.smBass * 0.65);
        st.pWind += dt * (0.1 + st.smEnergy * 0.08 + (st.smMx - 0.5) * 0.14);
      }
    }

    const structKey = `${pw}|${ph}|${sceneId}|${glyphs}|${aw}|${ah}|${strength.toFixed(2)}|${palSig}`;
    const fullRedraw = isPreview || st.structKey !== structKey;
    if (fullRedraw) {
      if (!isPreview) {
        st.sparkA.fill(0);
        st.eqPeaks.fill(0);
        st.beat = 0;
      }
      st.structKey = structKey;
      st.cols = cols;
      st.rows = rows;
      const maskEntry = isHdBraille ? null : maskFor(glyphs, aw, ah);
      st.maskEntry = maskEntry;

      if (isGl) {
        ctx.useProgram(glRes.prog);
        ctx.bindVertexArray(glRes.vao);
        uploadGlBackground(ctx, glRes, sc, pal);
        if (!st.grid || st.grid.length !== n * 4) st.grid = new Uint8Array(n * 4);
        st.grid.fill(0);
        if (glRes.gridW !== cols || glRes.gridH !== rows) {
          glRes.gridW = cols;
          glRes.gridH = rows;
          ctx.activeTexture(ctx.TEXTURE1);
          ctx.bindTexture(ctx.TEXTURE_2D, glRes.texGrid);
          ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA, cols, rows, 0, ctx.RGBA, ctx.UNSIGNED_BYTE, st.grid);
        }
        const aKey = isHdBraille ? "" : `${glyphs}|${aw}|${ah}`;
        if (!isHdBraille && glRes.atlasKey !== aKey) {
          glRes.atlasKey = aKey;
          ctx.activeTexture(ctx.TEXTURE2);
          ctx.bindTexture(ctx.TEXTURE_2D, glRes.texAtlas);
          ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.R8, maskEntry.w, maskEntry.h, 0, ctx.RED, ctx.UNSIGNED_BYTE, maskEntry.strip);
        }
        const pBuf = glRes.palBuf;
        for (let pi = 0; pi < 12; pi++) {
          const rgb = hexToRgb(pal[pi < pal.length ? pi : pal.length - 1]);
          pBuf[pi * 3] = rgb[0] / 255;
          pBuf[pi * 3 + 1] = rgb[1] / 255;
          pBuf[pi * 3 + 2] = rgb[2] / 255;
        }
        const inkRgb = hexToRgb(sc.ink || "#101010");
        ctx.uniform2f(glRes.uRes, pw, ph);
        ctx.uniform2f(glRes.uCell, aw, ah);
        ctx.uniform2f(glRes.uGridSize, cols, rows);
        ctx.uniform1f(glRes.uGlyphCount, maskEntry ? maskEntry.count : 24);
        ctx.uniform1f(glRes.uGap, gap);
        ctx.uniform1i(glRes.uBraille, isHdBraille ? 1 : 0);
        ctx.uniform3fv(glRes.uPal, pBuf);
        ctx.uniform3f(glRes.uInk, inkRgb[0] / 255, inkRgb[1] / 255, inkRgb[2] / 255);
        ctx.uniform1f(glRes.uGridLine, !meta?.light && ah >= 10 ? 1.0 : 0.0);
        ctx.uniform1f(glRes.uStrength, strength);
        ctx.uniform1i(glRes.uPalCount, Math.min(12, pal.length));
      } else {
        bakeBackground32(st, sc, pal, pw, ph);
        if (!st.imgData || st.imgData.width !== pw || st.imgData.height !== ph) {
          st.imgData = ctx.createImageData(pw, ph);
          st.u32 = new Uint32Array(st.imgData.data.buffer);
        }
        st.u32.set(st.bg32);
        st.palR = new Uint8Array(pal.length);
        st.palG = new Uint8Array(pal.length);
        st.palB = new Uint8Array(pal.length);
        for (let pi = 0; pi < pal.length; pi++) {
          const rgb = hexToRgb(pal[pi]);
          st.palR[pi] = rgb[0];
          st.palG[pi] = rgb[1];
          st.palB[pi] = rgb[2];
        }
        const inkRgb = hexToRgb(sc.ink || "#101010");
        st.inkR = inkRgb[0];
        st.inkG = inkRgb[1];
        st.inkB = inkRgb[2];
      }

      if (!st.K || st.K.length !== n) {
        st.K = new Int32Array(n);
        st.hBaseTG = new Uint8Array(n);
        st.shade = new Uint8Array(n);
        for (let j = 0, p = 0; j < rows; j++) {
          for (let i = 0; i < cols; i++, p++) {
            const hij = hash(i, j);
            st.hBaseTG[p] = TILE_GLYPHS[(hij * TILE_GLYPHS.length) | 0];
            st.shade[p] = ((p * 2654435761) >>> 0) % 3 === 0 ? 1 : 0;
          }
        }
        st.V = null;
        st.C = null;
        st.T = null;
        st.G = null;
        st.CLS = null;
        st.EX = null;
        st.hSketch = null;
      }
      st.K.fill(-1);
      if (!st.X || st.X.length !== cols) st.X = new Float64Array(cols);
      for (let i = 0; i < cols; i++) st.X[i] = ((i + 0.5) * aw) / ph;
      if (!st.Y || st.Y.length !== rows) st.Y = new Float64Array(rows);
      for (let j = 0; j < rows; j++) st.Y[j] = ((j + 0.5) * ah) / ph;
    }

    cell.cw = aw / ph;
    cell.ch = ah / ph;
    cell.dt = dt;
    cell.preview = isPreview;
    cell.ambient = isAmbient;
    cell.e = isAmbient ? 0 : st.smEnergy;
    cell.p = 0;
    cell.vx0 = vx0;
    cell.vx1 = vx1;
    cell.vw = vw;
    cell.vcx = vcx;
    cell.mx = st.smMx;
    cell.my = st.smMy;
    cell.mActive = Boolean(options.mActive);
    cell.glyphs = glyphs;
    cell.audioBands = isAmbient ? null : (options.audioBands || null);
    cell.eqGain = options.eqGain ?? 1;
    cell.eqLive = !isAmbient && Boolean(options.eqLive);
    cell.isPlaying = !isAmbient && Boolean(options.isPlaying);
    cell.trackMs = isAmbient ? 0 : (options.trackMs || 0);
    cell.customSource = options.customSource || null;
    cell.customPalRgb = options.customPalRgb || null;
    cell.customVersion = options.customVersion || 0;
    cell.customIsVideo = Boolean(options.customIsVideo);

    // PERF-2026-12-12: custom image/video goes straight into a GL texture; glyphs and palette are chosen in
    // the fragment shader. Calm mode keeps the CPU path (its sketch outlines need neighbouring cells).
    const calm = Boolean(options.calmMode && ph / dpr > 220 && !isPreview);
    let srcMode = 0;
    if (isGl && sceneId === "custom" && !calm && !isPreview && options.gpuSource !== false) {
      const texSrc = options.customTexSource || null;
      const texKey = options.customTexKey ?? null;
      let ready = false;
      if (texSrc && (texKey === null || texKey !== glRes.srcKey)) {
        ready = uploadCustomSource(ctx, glRes, texSrc, texKey);
      } else if (texKey !== null && texKey === glRes.srcKey && glRes.srcW > 0) {
        ready = true;
      }
      if (ready) {
        srcMode = isHdBraille ? 2 : 1;
        const targetAspect = (cols * aw) / (rows * ah);
        const sw = glRes.srcW;
        const sh = glRes.srcH;
        let cw = sw;
        let chh = sh;
        if (sw / sh > targetAspect) cw = sh * targetAspect;
        else chh = sw / targetAspect;
        const perCellX = cw / (cols * (isHdBraille ? 2 : 1));
        const perCellY = chh / (rows * (isHdBraille ? 4 : 1));
        ctx.useProgram(glRes.prog);
        ctx.uniform4f(glRes.uSrcRect, (sw - cw) * 0.5 / sw, (sh - chh) * 0.5 / sh, cw / sw, chh / sh);
        ctx.uniform1f(glRes.uSrcLod, Math.max(0, Math.log2(Math.max(1, perCellX, perCellY))));
      }
    }
    if (!srcMode) sc.pre?.(seconds, A, cell, st);

    const K = st.K;
    const grid = isGl ? st.grid : null;
    const u32 = isGl ? null : st.u32;
    const bg32 = isGl ? null : st.bg32;
    const palR = isGl ? null : st.palR;
    const palG = isGl ? null : st.palG;
    const palB = isGl ? null : st.palB;
    const inkR = isGl ? 0 : st.inkR;
    const inkG = isGl ? 0 : st.inkG;
    const inkB = isGl ? 0 : st.inkB;
    const maxPal = pal.length - 1;
    let dirtyCells = 0;
    let minI = cols;
    let maxI = -1;
    let minJ = rows;
    let maxJ = -1;

    // Fast path for 2x4 Subpixel HD Braille custom image/video
    if (srcMode) {
      // Whole frame is computed by the shader from the uploaded source texture.
    } else if (isHdBraille && sc.buf?.braille) {
      const { mask: bMask, idx } = sc.buf;
      const a256 = (0.95 * strength * 255) | 0;
      for (let j = 0, p = 0; j < rows; j++) {
        const Y = j * ah;
        for (let i = 0; i < cols; i++, p++) {
          const m = bMask[p];
          const c = idx[p] > maxPal ? maxPal : idx[p];
          const kk = m ? (m << 4) | c : 0;
          if (kk === K[p]) continue;
          K[p] = kk;
          dirtyCells++;
          if (isGl) {
            const o4 = p << 2;
            grid[o4] = m;
            grid[o4 + 1] = c;
            grid[o4 + 2] = a256;
            grid[o4 + 3] = 0;
          } else {
            if (i < minI) minI = i;
            if (i > maxI) maxI = i;
            if (j < minJ) minJ = j;
            if (j > maxJ) maxJ = j;
            if (!fullRedraw || m) {
              blitBrailleCell(u32, bg32, pw, ph, i * aw, Y, aw, ah, m, palR[c], palG[c], palB[c], a256);
            }
          }
        }
      }
    } else {
      const XS = st.X;
      const YS = st.Y;
      const glowUp = isAmbient ? 1 : 1 + 0.45 * cell.e + 0.35 * st.beat;
      const mask = isGl ? null : st.maskEntry.perGlyph;
      const cellArea = aw * ah;
      const ia256 = ((sc.inkA || 0.45) * strength * 255) | 0;
      const phase = Math.floor(seconds * 2.2);
      const phase31 = phase * 31;
      const hBaseTG = st.hBaseTG;
      const shadeArr = st.shade;

      if (!calm) {
        for (let j = 0, p = 0; j < rows; j++) {
          const y = YS[j];
          const Y = j * ah;
          for (let i = 0; i < cols; i++, p++) {
            const x = XS[i];
            cell.v = 0; cell.c = 0; cell.t = 0; cell.g = -1;
            sc.f(x, y, seconds, A, cell, i, j, p);

            const tile = cell.t ? 1 : 0;
            const c = cell.c > maxPal ? maxPal : cell.c;
            let g = 0;
            let b = 3;
            if (tile) {
              const gp = cell.g;
              g = gp >= 0
                ? gp
                : hash(i, j + phase31) > 0.88
                  ? TILE_GLYPHS[(hash(i + phase, j) * TILE_GLYPHS.length) | 0]
                  : hBaseTG[p];
            } else {
              const v = cell.v * glowUp;
              if (v >= 0.06) {
                const gp = cell.g;
                g = gp >= 0 ? (v > 0.12 ? gp : 0) : v >= 0.909 ? 11 : 1 + ((v * 11) | 0);
                b = v > 0.7 ? 3 : v > 0.45 ? 2 : v > 0.25 ? 1 : 0;
              }
            }

            const shade = tile ? shadeArr[p] : 0;
            const kk = g ? g | (c << 5) | (tile << 9) | (b << 10) | (shade << 12) | (3 << 13) : 0;
            if (kk === K[p]) continue;
            K[p] = kk;
            dirtyCells++;
            const ga256 = tile
              ? ((shade ? 0.78 : 0.94) * strength * 255) | 0
              : (ALPHA[b] * strength * 255) | 0;
            if (isGl) {
              const o4 = p << 2;
              grid[o4] = g;
              grid[o4 + 1] = c | (tile << 4);
              grid[o4 + 2] = ga256;
              grid[o4 + 3] = ia256;
            } else {
              if (i < minI) minI = i;
              if (i > maxI) maxI = i;
              if (j < minJ) minJ = j;
              if (j > maxJ) maxJ = j;
              if (fullRedraw && !g) continue;
              blitCell(u32, bg32, pw, ph, i * aw, Y, aw, ah, gap, mask, cellArea, g, tile, palR[c], palG[c], palB[c], ga256, inkR, inkG, inkB, ia256);
            }
          }
        }
      } else {
        if (!st.V) {
          st.V = new Float32Array(n);
          st.C = new Uint8Array(n);
          st.T = new Uint8Array(n);
          st.G = new Int8Array(n);
          st.CLS = new Int8Array(n);
          st.EX = new Float64Array(cols);
          st.hSketch = new Float64Array(n);
          for (let j = 0, p = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++, p++) st.hSketch[p] = hash(i * 7 + 3, j * 11 + 5);
          }
        }
        const calmKey = `${vx0.toFixed(2)}|${vx1.toFixed(2)}`;
        if (st.calmKey !== calmKey) {
          st.calmKey = calmKey;
          for (let i = 0; i < cols; i++) st.EX[i] = sm(vw * 0.24, vw * 0.46, Math.abs(XS[i] - vcx));
        }
        const V = st.V;
        const C = st.C;
        const T = st.T;
        const G = st.G;
        const CLS = st.CLS;
        const EX = st.EX;
        const hSketch = st.hSketch;
        const thresh = 0.3 / glowUp;

        for (let j = 0, p = 0; j < rows; j++) {
          const y = YS[j];
          for (let i = 0; i < cols; i++, p++) {
            const x = XS[i];
            cell.v = 0; cell.c = 0; cell.t = 0; cell.g = -1;
            sc.f(x, y, seconds, A, cell, i, j, p);
            V[p] = cell.v; C[p] = cell.c; T[p] = cell.t ? 1 : 0; G[p] = cell.g;
            CLS[p] = cell.t ? cell.c : cell.v > thresh ? 32 + cell.c : -1;
          }
        }

        for (let j = 0, p = 0; j < rows; j++) {
          const Y = j * ah;
          for (let i = 0; i < cols; i++, p++) {
            const ex = EX[i];
            const sketch = ex < 1 && hSketch[p] >= ex;
            let tile = T[p];
            let c = C[p] > maxPal ? maxPal : C[p];
            let g = 0;
            let b = 3;
            let dl = 3;
            if (sketch) {
              tile = 0;
              const me = CLS[p];
              if (me >= 0) {
                const up = j > 0 && CLS[p - cols] !== me;
                const dn = j < rows - 1 && CLS[p + cols] !== me;
                const lf = i > 0 && CLS[p - 1] !== me;
                const rt = i < cols - 1 && CLS[p + 1] !== me;
                c = (me & 31) > maxPal ? maxPal : me & 31;
                const sides = (up ? 1 : 0) + (dn ? 1 : 0) + (lf ? 1 : 0) + (rt ? 1 : 0);
                if (sides > 2) { g = 1; dl = 1; }
                else if (sides) { g = (up && lf) || (dn && rt) ? 17 : (up && rt) || (dn && lf) ? 18 : up || dn ? 3 : 16; dl = 1; }
                else if (me < 32 && ((i + 2 * j) & 3) === 0) { g = 1; b = 2; dl = 0; }
              }
            } else if (tile) {
              const gp = G[p];
              g = gp >= 0
                ? gp
                : hash(i, j + phase31) > 0.88
                  ? TILE_GLYPHS[(hash(i + phase, j) * TILE_GLYPHS.length) | 0]
                  : hBaseTG[p];
            } else {
              const v = V[p] * glowUp;
              if (v >= 0.06) {
                const gp = G[p];
                g = gp >= 0 ? (v > 0.12 ? gp : 0) : v >= 0.909 ? 11 : 1 + ((v * 11) | 0);
                b = v > 0.7 ? 3 : v > 0.45 ? 2 : v > 0.25 ? 1 : 0;
              }
            }
            const shade = tile ? shadeArr[p] : 0;
            const kk = g ? g | (c << 5) | (tile << 9) | (b << 10) | (shade << 12) | (dl << 13) : 0;
            if (kk === K[p]) continue;
            K[p] = kk;
            dirtyCells++;
            const ga256 = tile
              ? ((shade ? 0.78 : 0.94) * strength * 255) | 0
              : (ALPHA[b] * DIM[dl] * strength * 255) | 0;
            if (isGl) {
              const o4 = p << 2;
              grid[o4] = g;
              grid[o4 + 1] = c | (tile << 4);
              grid[o4 + 2] = ga256;
              grid[o4 + 3] = ia256;
            } else {
              if (i < minI) minI = i;
              if (i > maxI) maxI = i;
              if (j < minJ) minJ = j;
              if (j > maxJ) maxJ = j;
              if (fullRedraw && !g) continue;
              blitCell(u32, bg32, pw, ph, i * aw, Y, aw, ah, gap, mask, cellArea, g, tile, palR[c], palG[c], palB[c], ga256, inkR, inkG, inkB, ia256);
            }
          }
        }
      }
    }

    if (isGl) {
      // PERF-2026-12-12: panel rectangles (canvas pixels) that get a blurred copy of the scene.
      const fo = !isPreview && !glRes.frostBroken ? options.frost : null;
      const frostCount = fo && Array.isArray(fo.rects) ? Math.min(8, fo.rects.length >> 2) : 0;
      const frostKey = frostCount ? `${pw}|${ph}|${fo.blurPx}|${fo.rects.join(",")}|${(fo.radii || []).join(",")}` : "";
      const modeChanged = glRes.lastMode !== srcMode;
      const frostChanged = glRes.frostKey !== frostKey;
      if (dirtyCells > 0 || fullRedraw || srcMode || modeChanged || frostChanged) {
        glRes.lastMode = srcMode;
        glRes.frostKey = frostKey;
        const fr = frostCount ? ensureFrost(ctx, glRes, pw, ph) : null;
        ctx.viewport(0, 0, pw, ph);
        ctx.useProgram(glRes.prog);
        ctx.bindVertexArray(glRes.vao);
        ctx.uniform1i(glRes.uSrcMode, srcMode);
        if (!srcMode) {
          ctx.activeTexture(ctx.TEXTURE1);
          ctx.bindTexture(ctx.TEXTURE_2D, glRes.texGrid);
          ctx.texSubImage2D(ctx.TEXTURE_2D, 0, 0, 0, cols, rows, ctx.RGBA, ctx.UNSIGNED_BYTE, grid);
        }
        if (fr) ctx.bindFramebuffer(ctx.FRAMEBUFFER, fr.fbo);
        ctx.drawArrays(ctx.TRIANGLES, 0, 3);
        if (fr) {
          ctx.bindFramebuffer(ctx.FRAMEBUFFER, null);
          ctx.activeTexture(ctx.TEXTURE4);
          ctx.bindTexture(ctx.TEXTURE_2D, fr.tex);
          ctx.generateMipmap(ctx.TEXTURE_2D);
          ctx.useProgram(fr.prog);
          fr.rectBuf.fill(0);
          fr.radiusBuf.fill(0);
          for (let k = 0; k < frostCount * 4; k++) fr.rectBuf[k] = fo.rects[k];
          for (let k = 0; k < frostCount; k++) fr.radiusBuf[k] = Number(fo.radii?.[k]) || 0;
          const blurPx = Math.max(1, Number(fo.blurPx) || 8);
          ctx.uniform2f(fr.uRes, pw, ph);
          ctx.uniform4fv(fr.uRects, fr.rectBuf);
          ctx.uniform1fv(fr.uRadii, fr.radiusBuf);
          ctx.uniform1i(fr.uRectCount, frostCount);
          ctx.uniform1f(fr.uBlurPx, blurPx);
          ctx.uniform1f(fr.uBlurLod, Math.max(0, Math.log2(blurPx)));
          ctx.drawArrays(ctx.TRIANGLES, 0, 3);
        }
      }
    } else if (fullRedraw) {
      ctx.putImageData(st.imgData, 0, 0);
    } else if (dirtyCells > 0 && maxI >= minI && maxJ >= minJ) {
      const dx = minI * aw;
      const dy = minJ * ah;
      const dw = Math.min(pw - dx, (maxI - minI + 1) * aw);
      const dh = Math.min(ph - dy, (maxJ - minJ + 1) * ah);
      ctx.putImageData(st.imgData, 0, 0, dx, dy, dw, dh);
    }
  }

  globalThis.__amethystScenes = {
    list: SCENE_LIST,
    byId: SCENE_META,
    glyphs: [
      ["ascii", "ASCII"],
      ["braille", "Braille HD"],
      ["blocks", "Блоки"],
      ["katakana", "Катакана"],
    ],
    scales: [
      ["fine", "Мелкая"],
      ["normal", "Обычная"],
      ["chunky", "Крупная"],
    ],
    draw,
    release,
    hexToRgb,
    // PERF-2026-12-12: source text used by theme.js to run this engine inside a Worker.
    source: amethystSceneEngine.toString(),
  };
})();
