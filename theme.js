(() => {
  const AMETHYST_VERSION = "1.3.5";
  const UPDATE_MANIFEST_URL = "https://raw.githubusercontent.com/Ontario199/amethyst-spicetify/main/version.json";
  const RELEASES_URL = "https://github.com/Ontario199/amethyst-spicetify/releases/latest";
  const webEdition = location.origin === "https://open.spotify.com";
  const mainViewSelector = webEdition ? "#main-view, .Root__main-view" : ".Root__main-view";
  const topContainerSelector = webEdition ? '[data-testid="root"], .Root__top-container' : ".Root__top-container";
  const storageKey = "amethyst:settings:v1";
  const updateCacheKey = "amethyst:update-check:v1";
  const presetPrefix = "preset:";
  const menuName = "Amethyst · Оформление";
  const validPerfProfiles = new Set(["quality", "balanced", "lite"]);
  const validWallpaperModes = new Set(["media", "ascii"]);
  const validGlyphs = new Set(["ascii", "braille", "blocks", "katakana"]);
  const validGridScales = new Set(["fine", "normal", "chunky"]);

  const defaultSettings = {
    accent: "#c5a3f6",
    autoAccent: true,
    brightness: 0,
    dimming: 35,
    wallpaperBlur: 0,
    motion: true,
    wallpaperPreset: "",
    image: "",
    imageName: "",
    perfProfile: "balanced",
    paused: false,
    recolor: true,
    glassPanels: false,
    frostedCards: true,
    scene: "",
    wallpaperMode: "media",
    glyphs: "ascii",
    gridScale: "normal",
    sceneIntensity: 90,
    calmMode: false,
    audioReactive: true,
    eqGain: 100,
    eqHoldSec: 10,
    favorites: [],
    checkUpdates: true,
  };
  const imageData = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/;
  const mediaTypes = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    webp: "image/webp", avif: "image/avif", bmp: "image/bmp", mp4: "video/mp4", webm: "video/webm",
  };

  const sceneEngine = () => globalThis.__amethystScenes || null;
  const isValidScene = (id) => Boolean(id && sceneEngine()?.byId?.[id]);

  // PERF-2026-12-12: switches to turn the performance changes off one by one (A/B test or quick rollback).
  // DevTools console: localStorage.setItem("amethyst:perf-off", "worker,frost,gpu,glow"), then restart Spotify.
  // Remove with localStorage.removeItem("amethyst:perf-off"). See PERF-CHANGES.md.
  const perfOff = new Set();
  try {
    for (const item of String(localStorage.getItem("amethyst:perf-off") || "").split(",")) {
      if (item.trim()) perfOff.add(item.trim().toLowerCase());
    }
  } catch {
    // storage unavailable: everything stays on
  }

  let settings = { ...defaultSettings };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && /^#[\da-f]{6}$/i.test(saved.accent)) settings.accent = saved.accent;
    if (typeof saved?.autoAccent === "boolean") settings.autoAccent = saved.autoAccent;
    if (Number.isInteger(saved?.brightness) && saved.brightness >= 0 && saved.brightness <= 100) {
      settings.brightness = saved.brightness;
    } else if (saved) {
      settings.brightness = previousInterfaceBrightness(settings.accent);
    }
    if (Number.isInteger(saved?.dimming) && saved.dimming >= 0 && saved.dimming <= 100) {
      settings.dimming = saved.dimming;
    } else if (Number.isInteger(saved?.opacity) && saved.opacity >= 0 && saved.opacity <= 70) {
      settings.dimming = 100 - saved.opacity;
    }
    if (Number.isInteger(saved?.wallpaperBlur) && saved.wallpaperBlur >= 0 && saved.wallpaperBlur <= 20) {
      settings.wallpaperBlur = saved.wallpaperBlur;
    }
    if (saved && typeof saved.motion === "boolean") settings.motion = saved.motion;
    if (typeof saved?.wallpaperPreset === "string" && saved.wallpaperPreset.startsWith(presetPrefix)) {
      settings.wallpaperPreset = saved.wallpaperPreset;
    }
    if (saved && typeof saved.image === "string" && imageData.test(saved.image)) {
      settings.image = saved.image;
      settings.imageName = typeof saved.imageName === "string" ? saved.imageName : "";
    }
    if (validPerfProfiles.has(saved?.perfProfile)) settings.perfProfile = saved.perfProfile;
    if (typeof saved?.paused === "boolean") settings.paused = saved.paused;
    if (typeof saved?.recolor === "boolean") settings.recolor = saved.recolor;
    if (typeof saved?.glassPanels === "boolean") settings.glassPanels = saved.glassPanels;
    if (typeof saved?.frostedCards === "boolean") settings.frostedCards = saved.frostedCards;
    if (typeof saved?.scene === "string" && (!saved.scene || isValidScene(saved.scene))) {
      settings.scene = saved.scene;
    }
    if (validWallpaperModes.has(saved?.wallpaperMode)) settings.wallpaperMode = saved.wallpaperMode;
    if (validGlyphs.has(saved?.glyphs)) settings.glyphs = saved.glyphs;
    if (validGridScales.has(saved?.gridScale)) settings.gridScale = saved.gridScale;
    if (Number.isInteger(saved?.sceneIntensity) && saved.sceneIntensity >= 20 && saved.sceneIntensity <= 100) {
      settings.sceneIntensity = saved.sceneIntensity;
    }
    if (typeof saved?.calmMode === "boolean") settings.calmMode = saved.calmMode;
    if (typeof saved?.audioReactive === "boolean") settings.audioReactive = saved.audioReactive;
    if (Number.isInteger(saved?.eqGain) && saved.eqGain >= 50 && saved.eqGain <= 250) {
      settings.eqGain = saved.eqGain;
    }
    if (Number.isInteger(saved?.eqHoldSec) && saved.eqHoldSec >= 0 && saved.eqHoldSec <= 30) {
      settings.eqHoldSec = saved.eqHoldSec;
    }
    if (Array.isArray(saved?.favorites)) {
      settings.favorites = [...new Set(saved.favorites.filter((id) => typeof id === "string" && isValidScene(id)))];
    }
    if (typeof saved?.checkUpdates === "boolean") settings.checkUpdates = saved.checkUpdates;
  } catch (error) {
    console.warn("Amethyst: could not read settings", error);
  }

  function toSrgb(channel) {
    return Math.round(255 * (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055));
  }

  function toLinear(channel) {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }

  function relativeLuminance(red, green, blue) {
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }

  function accentChannels(accent) {
    return accent.slice(1).match(/../g).map((hex) => Number.parseInt(hex, 16));
  }

  function accentSaturation(rgb) {
    const brightest = Math.max(...rgb);
    return brightest ? (brightest - Math.min(...rgb)) / brightest : 0;
  }

  function previousInterfaceBrightness(accent) {
    const rgb = accentChannels(accent);
    return relativeLuminance(...rgb.map(toLinear)) + 0.10 * accentSaturation(rgb) >= 0.49 ? 100 : 0;
  }

  function activeSceneMeta() {
    return settings.scene ? sceneEngine()?.byId?.[settings.scene] || null : null;
  }

  function hasActiveBackground() {
    return Boolean(activeSceneMeta() || wallpaper);
  }

  function usesAsciiCanvas() {
    if (!sceneEngine()) return false;
    return Boolean(activeSceneMeta() || (wallpaper && settings.wallpaperMode === "ascii"));
  }

  function applyInterfaceBrightness(brightness) {
    const root = document.documentElement;
    root.style.setProperty("--amethyst-interface-brightness", `${brightness}%`);
    root.toggleAttribute("data-amethyst-light-scheme", settings.recolor && brightness >= 48);
    coverGlowStyleEpoch++;
  }

  function applyAccent(accent) {
    const style = document.documentElement.style;
    const rgb = accentChannels(accent);
    const linear = rgb.map(toLinear);
    const luminance = relativeLuminance(...linear);
    const brightest = Math.max(...rgb);
    const tint = brightest ? rgb.map((channel) => Math.round(channel * 255 / brightest)) : [255, 255, 255];

    function lightenTo(minimum) {
      if (luminance >= minimum) return rgb;
      const white = (minimum - luminance) / (1 - luminance);
      return linear.map((channel) => toSrgb(channel * (1 - white) + white));
    }

    function darkenTo(maximum) {
      return luminance > maximum ? linear.map((channel) => toSrgb(channel * maximum / luminance)) : rgb;
    }

    const controlLuminance = Math.max(0.16, luminance);
    style.setProperty("--amethyst-accent", accent);
    style.setProperty("--amethyst-surface-accent", `rgb(${tint.join(", ")})`);
    style.setProperty("--amethyst-surface-saturation", `${accentSaturation(rgb) * 100}%`);
    style.setProperty("--amethyst-control-rgb", lightenTo(0.16).join(", "));
    style.setProperty("--amethyst-label-on-dark-rgb", lightenTo(0.47).join(", "));
    style.setProperty("--amethyst-label-on-light-rgb", darkenTo(0.12).join(", "));
    style.setProperty("--amethyst-accent-ink", controlLuminance > 0.179 ? "#000" : "#fff");
    style.setProperty("--amethyst-dark-glow", `rgb(${darkenTo(0.11).join(", ")})`);
  }

  const wallpaperUpdates = new EventTarget();
  const accentUpdates = new EventTarget();
  const settingsUpdates = new EventTarget();
  let coverGlowStyleEpoch = 0;
  const accentMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const accentTransitionDuration = 650;
  const ACCENT_TRANSITION = false; // set to true to bring back the animated accent change
  let accentTransitionFrame = 0;
  const wallpaperKey = "background";
  let wallpaperDatabase;
  let wallpaper = settings.image ? { url: settings.image, name: settings.imageName } : null;
  let wallpaperBusy = true;
  let wallpaperError = "";
  let wallpaperConversion = null;
  let wallpaperTransmission = 1 - settings.dimming / 100;
  let wallpaperPixels;
  let wallpaperAccent = null;
  let wallpaperPalette = [];
  let wallpaperPaletteRgb = [];
  let wallpaperCustomVersion = 0;
  let pendingWallpaperAccent = null;
  let pendingAccentSamples = 0;
  let lastVideoAccentSample = -Infinity;
  let wallpaperSampleSource;
  let wallpaperSampleTimer = 0;

  // Adaptive frame budget: punchy 24-30fps for Audio scenes, chill 10-24fps low-CPU for Calm scenes (focus does not matter).
  const frameBudget = {
    cost: 4,
    record(ms) {
      if (Number.isFinite(ms) && ms >= 0 && ms < 1000) {
        this.cost += (ms - this.cost) * 0.12;
      }
    },
    // FOCUS-2026-12-12: same frame rate whether or not Spotify has focus (it used to drop to 3-6 fps).
    // A minimized/hidden window still pauses completely (shouldAnimateAscii checks document.hidden).
    gap(isAudio = true) {
      if (!isAudio) {
        if (settings.perfProfile === "quality") {
          return Math.min(160, Math.max(40, this.cost * 3));
        }
        if (settings.perfProfile === "lite") {
          return Math.min(280, Math.max(98, this.cost * 4.5));
        }
        return Math.min(250, Math.max(60, this.cost * 3.5));
      }
      if (settings.perfProfile === "quality") {
        return Math.min(120, Math.max(32, this.cost * 2.5));
      }
      if (settings.perfProfile === "lite") {
        return Math.min(250, Math.max(82, this.cost * 4));
      }
      return Math.min(250, Math.max(41, this.cost * 3));
    },
    maxDpr() {
      return 1;
    },
    maxCells(isGl = false) {
      if (isGl) {
        if (settings.perfProfile === "quality") return 16000;
        if (settings.perfProfile === "lite") return 5500;
        return 11000;
      }
      if (settings.perfProfile === "quality") return 8500;
      if (settings.perfProfile === "lite") return 3200;
      return 6000;
    },
  };

  // Spicetify can expose the methods before Player.origin._state has loaded.
  function isTrackPlaying() {
    try { return Boolean(window.Spicetify?.Player?.isPlaying?.()); }
    catch { return false; }
  }

  function trackPosition() {
    try { return Number(window.Spicetify?.Player?.getProgress?.()) || 0; }
    catch { return 0; }
  }

  // Unified AudioBus: feeds both cover glow and live ASCII scenes from WASAPI / Spotify AudioData / Web Tab Capture.
  const audioUpdates = new EventTarget();
  const audioBus = {
    bands24: new Float32Array(24),
    bands12: new Float32Array(12),
    level: 0,
    bass: 0,
    lastFrameAt: -Infinity,
    lastHeardAt: -Infinity,
    source: "none",
    wasapiAvailable: false,
    pulse: 0,
    energy: 0,
    publish(sourceName, level, bass) {
      const changed = !this.hasRecentSource(sourceName);
      this.level = level;
      this.bass = bass;
      this.lastFrameAt = performance.now();
      this.source = sourceName;
      if (this.level > 0.004) this.lastHeardAt = this.lastFrameAt;
      if (changed) audioUpdates.dispatchEvent(new Event("change"));
    },
    push24(values, sourceName) {
      let sum = 0;
      let bassSum = 0;
      for (let i = 0; i < 24; i++) {
        const v = Math.min(1, Math.max(0, Number(values[i]) || 0));
        this.bands24[i] = v;
        sum += v;
        if (i < 5) bassSum += v;
      }
      for (let i = 0; i < 12; i++) {
        this.bands12[i] = Math.max(this.bands24[i * 2], this.bands24[i * 2 + 1]);
      }
      this.publish(sourceName, sum / 24, bassSum / 5);
    },
    push12(values, sourceName) {
      let sum = 0;
      let bassSum = 0;
      for (let i = 0; i < 12; i++) {
        const v = Math.min(1, Math.max(0, Number(values[i]) || 0));
        this.bands12[i] = v;
        sum += v;
        if (i < 3) bassSum += v;
      }
      for (let i = 0; i < 24; i++) {
        const pos = (i / 23) * 11;
        const i0 = Math.floor(pos);
        const i1 = Math.min(11, i0 + 1);
        const f = pos - i0;
        this.bands24[i] = this.bands12[i0] * (1 - f) + this.bands12[i1] * f;
      }
      this.publish(sourceName, sum / 12, bassSum / 3);
    },
    isLive() {
      const now = performance.now();
      if (now - this.lastFrameAt > 1500) return false;
      return this.level > 0.004 || now - this.lastHeardAt < settings.eqHoldSec * 1000;
    },
    hasRecentSource(sourceName) {
      return this.source === sourceName && performance.now() - this.lastFrameAt < 1500;
    },
    triggerPulse(amount = 0.85) {
      if (!settings.audioReactive || settings.paused || accentMotion.matches) return;
      this.pulse = Math.max(this.pulse, Math.min(1, amount));
      scheduleAscii();
    },
  };

  let nativeHelperConfigPromise = null;
  function getNativeConfig() {
    if (webEdition) return Promise.resolve(null);
    nativeHelperConfigPromise ??= fetch("/amethyst-converter/native.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((config) => {
        if (!config) nativeHelperConfigPromise = null;
        return config;
      });
    return nativeHelperConfigPromise;
  }

  let wasapiAbort = null;
  let wasapiRetryTimer = 0;
  let wasapiRunning = false;

  function stopWasapiStream() {
    clearTimeout(wasapiRetryTimer);
    wasapiRetryTimer = 0;
    wasapiAbort?.abort();
    wasapiAbort = null;
    wasapiRunning = false;
    audioBus.wasapiAvailable = false;
    if (audioBus.source === "wasapi") audioBus.lastFrameAt = -Infinity;
    audioUpdates.dispatchEvent(new Event("change"));
  }

  const wasapiScratch = new Float32Array(24);
  const INV_255 = 1 / 255;

  function parseWasapiFrame(line, out) {
    let idx = 0;
    let num = 0;
    let hasDigit = false;
    for (let i = 1; i < line.length; i++) {
      const code = line.charCodeAt(i);
      if (code >= 48 && code <= 57) {
        num = num * 10 + (code - 48);
        hasDigit = true;
      } else if (hasDigit) {
        if (idx < 24) out[idx++] = num * INV_255;
        num = 0;
        hasDigit = false;
      }
    }
    return idx === 24;
  }

  async function startWasapiStream() {
    if (webEdition || wasapiRunning || document.hidden || accentMotion.matches) return;
    const config = await getNativeConfig();
    if (!config?.port || !config?.token || document.hidden || accentMotion.matches || wasapiRunning) return;
    wasapiRunning = true;
    const controller = new AbortController();
    wasapiAbort = controller;
    const headers = { "X-Amethyst-Token": config.token };
    const endpoint = `http://127.0.0.1:${config.port}`;
    try {
      const healthRes = await fetch(`${endpoint}/health`, { headers, signal: controller.signal, cache: "no-store" });
      if (!healthRes.ok) throw new Error("Helper unavailable");
      const health = await healthRes.json();
      if (!Array.isArray(health?.capabilities) || !health.capabilities.includes("audio")) {
        audioBus.wasapiAvailable = false;
        return;
      }
      audioBus.wasapiAvailable = true;
      audioUpdates.dispatchEvent(new Event("change"));

      const response = await fetch(`${endpoint}/audio/stream`, { headers, signal: controller.signal, cache: "no-store" });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let carry = "";
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        carry += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = carry.indexOf("\n")) >= 0) {
          const line = carry.slice(0, nl).trim();
          carry = carry.slice(nl + 1);
          if (line.length > 2 && line.charCodeAt(0) === 91 && parseWasapiFrame(line, wasapiScratch)) {
            audioBus.push24(wasapiScratch, "wasapi");
          }
        }
      }
    } catch {
      // Fall back silently to Spicetify.getAudioData(); retry later if helper starts up.
    } finally {
      if (wasapiAbort === controller) {
        wasapiAbort = null;
        wasapiRunning = false;
        const retryMs = audioBus.wasapiAvailable ? 4000 : 15000;
        audioBus.wasapiAvailable = false;
        if (audioBus.source === "wasapi") audioBus.lastFrameAt = -Infinity;
        nativeHelperConfigPromise = null;
        audioUpdates.dispatchEvent(new Event("change"));
        if (!document.hidden && !accentMotion.matches) {
          clearTimeout(wasapiRetryTimer);
          wasapiRetryTimer = setTimeout(startWasapiStream, retryMs);
        }
      }
    }
  }

  function applySettings() {
    const root = document.documentElement;
    const active = hasActiveBackground();
    root.dataset.amethystPerf = settings.perfProfile;
    root.toggleAttribute("data-amethyst-recolor-off", !settings.recolor);
    root.toggleAttribute("data-amethyst-paused", settings.paused);
    root.toggleAttribute("data-amethyst-glass", settings.glassPanels && active);
    root.toggleAttribute("data-amethyst-frosted", settings.frostedCards && active);
    if (!usesWallpaperAccent() || !displayedAccent()) refreshAccent();
    applyInterfaceBrightness(settings.brightness);
    applyWallpaperDimming(settings.dimming);
    applyWallpaperBlur(settings.wallpaperBlur);
    const motionState = settings.motion && !settings.paused ? "running" : "paused";
    root.style.setProperty("--amethyst-motion", motionState);
    syncWallpaperDisplay();
    settingsUpdates.dispatchEvent(new Event("change"));
  }

  function applyWallpaperDimming(dimming) {
    document.documentElement.style.setProperty("--amethyst-wallpaper-dimming", dimming / 100);
    wallpaperTransmission = 1 - dimming / 100;
    updateWallpaperContrast();
  }

  function applyWallpaperBlur(blur) {
    const px = Math.max(0, Math.min(20, Math.round(Number(blur) || 0)));
    const root = document.documentElement;
    root.toggleAttribute("data-amethyst-blur", px > 0);
    root.style.setProperty("--amethyst-wallpaper-blur", `${px}px`);
    root.style.setProperty("--amethyst-wallpaper-scale", px > 0 ? (1 + px * 0.004).toFixed(3) : "1");
  }

  function saveSettings(changes) {
    const next = { ...settings, ...changes };
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch (error) {
      console.warn("Amethyst: could not save settings", error);
      return false;
    }
    settings = next;
    return true;
  }

  const contrastCanvas = document.createElement("canvas");
  contrastCanvas.width = 64;
  contrastCanvas.height = 40;
  const contrastContext = contrastCanvas.getContext("2d", { willReadFrequently: true });
  const linearChannel = new Float32Array(256);
  for (let i = 0; i < 256; i++) linearChannel[i] = toLinear(i);
  let wallpaperHost;
  let mainViewEl = null;
  let hostWidth = 0;
  let hostHeight = 0;
  let hostViewBox = { x0: 0, x1: 1 };
  let pointerX = 0.5;
  let pointerY = 0.5;
  let pointerActiveAt = -Infinity;
  let lastPointerAt = 0;
  let hostRect = null;
  let sceneFadeTimer = 0;

  function usesWallpaperAccent() {
    const sc = activeSceneMeta();
    if (sc) return settings.autoAccent && !sc.usesAccent;
    return settings.autoAccent && Boolean(wallpaper);
  }

  function currentAccent() {
    const sc = activeSceneMeta();
    if (sc && settings.autoAccent && !sc.usesAccent) return sc.accent;
    return usesWallpaperAccent() && wallpaperAccent ? wallpaperAccent : settings.accent;
  }

  function displayedAccent() {
    return document.documentElement.style.getPropertyValue("--amethyst-accent");
  }

  function publishAccent(accent) {
    if (displayedAccent() !== accent) applyAccent(accent);
    accentUpdates.dispatchEvent(new Event("change"));
  }

  function stopAccentTransition() {
    cancelAnimationFrame(accentTransitionFrame);
    accentTransitionFrame = 0;
  }

  function refreshAccent(animate = false) {
    stopAccentTransition();
    const target = currentAccent();
    const source = displayedAccent();
    // LOOP-2026-12-12: every step of the old 650 ms transition rewrote custom properties on :root, and each
    // rewrite restyled the whole Spotify document (~20 full style recalcs per scene switch). One step now.
    if (!ACCENT_TRANSITION || !animate || !source || source === target || document.hidden || accentMotion.matches) {
      publishAccent(target);
      return;
    }

    const from = accentChannels(source).map(toLinear);
    const to = accentChannels(target).map(toLinear);
    const start = performance.now();
    let lastUpdate = -Infinity;
    accentUpdates.dispatchEvent(new Event("change"));

    function transition(time) {
      const progress = Math.max(0, Math.min(1, (time - start) / accentTransitionDuration));
      if (progress === 1) {
        accentTransitionFrame = 0;
        publishAccent(target);
        return;
      }

      if (time - lastUpdate >= 32) {
        const mix = progress * progress * (3 - 2 * progress);
        const accent = `#${from.map((channel, index) => toSrgb(channel + (to[index] - channel) * mix)
          .toString(16).padStart(2, "0")).join("")}`;
        if (accent !== displayedAccent()) publishAccent(accent);
        lastUpdate = time;
      }
      accentTransitionFrame = requestAnimationFrame(transition);
    }
    accentTransitionFrame = requestAnimationFrame(transition);
  }

  accentMotion.addEventListener("change", () => {
    if (accentMotion.matches && accentTransitionFrame) refreshAccent();
    if (accentMotion.matches) stopWasapiStream();
    else startWasapiStream();
    scheduleAscii();
  });

  function rgbHex(r, g, b) {
    const ch = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
    return `#${ch(r)}${ch(g)}${ch(b)}`;
  }

  function extractWallpaperPalette(pixels) {
    const bins = new Map();
    for (let offset = 0; offset < pixels.length; offset += 4) {
      if (pixels[offset + 3] < 128) continue;
      const r = pixels[offset];
      const g = pixels[offset + 1];
      const b = pixels[offset + 2];
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      let entry = bins.get(key);
      if (!entry) {
        entry = { r: 0, g: 0, b: 0, n: 0 };
        bins.set(key, entry);
      }
      entry.r += r;
      entry.g += g;
      entry.b += b;
      entry.n++;
    }
    const clusters = [...bins.values()]
      .map((e) => ({ r: e.r / e.n, g: e.g / e.n, b: e.b / e.n, n: e.n }))
      .sort((a, b) => b.n - a.n);
    const picked = [];
    for (const cl of clusters) {
      if (picked.length >= 6) break;
      const distinct = picked.every((p) => Math.hypot(p.r - cl.r, p.g - cl.g, p.b - cl.b) > 38);
      if (distinct) picked.push(cl);
    }
    for (const cl of clusters) {
      if (picked.length >= 6) break;
      if (!picked.includes(cl)) picked.push(cl);
    }
    picked.sort((a, b) =>
      (0.2126 * a.r + 0.7152 * a.g + 0.0722 * a.b) -
      (0.2126 * b.r + 0.7152 * b.g + 0.0722 * b.b));
    return {
      hex: picked.map((p) => rgbHex(p.r, p.g, p.b)),
      rgb: picked.map((p) => [Math.round(p.r), Math.round(p.g), Math.round(p.b)]),
    };
  }

  function extractWallpaperAccent(pixels) {
    const binW = new Float64Array(12);
    const binR = new Float64Array(12);
    const binG = new Float64Array(12);
    const binB = new Float64Array(12);
    let grayTotal = 0;
    let colorWeight = 0;
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const red = pixels[offset];
      const green = pixels[offset + 1];
      const blue = pixels[offset + 2];
      grayTotal += 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      const brightest = red > green ? (red > blue ? red : blue) : (green > blue ? green : blue);
      if (brightest < 36) continue;
      const darkest = red < green ? (red < blue ? red : blue) : (green < blue ? green : blue);
      const delta = brightest - darkest;
      const saturation = delta / brightest;
      if (saturation < 0.16) continue;
      const value = brightest * INV_255;
      let hue;
      if (brightest === red) hue = (green - blue) / delta;
      else if (brightest === green) hue = 2 + (blue - red) / delta;
      else hue = 4 + (red - green) / delta;
      hue = (hue * 60 + 360) % 360;

      const weight = (0.3 + 0.7 * saturation) * (0.35 + 0.65 * value);
      const bi = Math.round(hue / 30) % 12;
      binW[bi] += weight;
      binR[bi] += red * weight;
      binG[bi] += green * weight;
      binB[bi] += blue * weight;
      colorWeight += weight;
    }

    const pixelCount = pixels.length / 4;
    if (colorWeight < pixelCount * 0.035) {
      return hsvToAccent({ hue: 0, saturation: 0, value: Math.max(0.35, Math.min(0.85, grayTotal / (255 * pixelCount))) });
    }

    const hueWeight = (index) => binW[index] + 0.45 * (binW[(index + 11) % 12] + binW[(index + 1) % 12]);
    let dominant = 0;
    let bestW = hueWeight(0);
    for (let index = 1; index < 12; index++) {
      const w = hueWeight(index);
      if (w > bestW) {
        bestW = w;
        dominant = index;
      }
    }
    const prev = (dominant + 11) % 12;
    const next = (dominant + 1) % 12;
    const invW = 1 / bestW;
    const hsv = rgbToHsv(
      (binR[dominant] + 0.45 * (binR[prev] + binR[next])) * invW,
      (binG[dominant] + 0.45 * (binG[prev] + binG[next])) * invW,
      (binB[dominant] + 0.45 * (binB[prev] + binB[next])) * invW,
      0,
    );
    return hsvToAccent({ ...hsv, value: Math.max(0.38, hsv.value) });
  }

  function accentDistance(left, right) {
    const compared = accentChannels(right);
    return Math.hypot(...accentChannels(left).map((channel, index) => channel - compared[index]));
  }

  function updateWallpaperAccent() {
    if (activeSceneMeta() || !wallpaperPixels) return;
    if (!usesWallpaperAccent()) return;
    if (wallpaper?.video) {
      const now = performance.now();
      if (wallpaperAccent && now - lastVideoAccentSample < 600) return;
      lastVideoAccentSample = now;
    }
    const accent = extractWallpaperAccent(wallpaperPixels);
    if (wallpaper?.video && wallpaperAccent) {
      if (accentDistance(accent, wallpaperAccent) < 36) {
        pendingAccentSamples = 0;
        return;
      }
      if (!pendingAccentSamples || accentDistance(accent, pendingWallpaperAccent) > 42) {
        pendingWallpaperAccent = accent;
        pendingAccentSamples = 1;
        return;
      }
      if (++pendingAccentSamples < 3) return;
    }
    pendingAccentSamples = 0;
    if (accent === wallpaperAccent) return;
    wallpaperAccent = accent;
    refreshAccent(true);
  }

  function updateWallpaperContrast() {
    const root = document.documentElement;
    const sc = activeSceneMeta();
    if (sc) {
      const isLight = Boolean(sc.light) && wallpaperTransmission >= 0.48;
      root.toggleAttribute("data-amethyst-light-wallpaper", isLight);
      return;
    }
    if (!wallpaperPixels) return;
    let total = 0;
    for (let offset = 0; offset < wallpaperPixels.length; offset += 4) {
      const channel = (index) => linearChannel[Math.round(wallpaperPixels[offset + index] * wallpaperTransmission)];
      total += relativeLuminance(channel(0), channel(1), channel(2));
    }
    const wasLight = root.hasAttribute("data-amethyst-light-wallpaper");
    const average = total / (wallpaperPixels.length / 4);
    const asciiFactor = settings.wallpaperMode === "ascii" ? 0.55 : 1;
    root.toggleAttribute("data-amethyst-light-wallpaper", average * asciiFactor >= (wasLight ? 0.25 : 0.31));
  }

  function sampleWallpaper() {
    if (activeSceneMeta()) {
      updateWallpaperContrast();
      return;
    }
    const sample = wallpaperSampleSource;
    if (!sample || !contrastContext || document.hidden) return;
    if (sample === wallpaperVideo && (sample.readyState < 2 || (settings.paused && wallpaperPixels))) return;
    const width = sample.naturalWidth || sample.videoWidth;
    const height = sample.naturalHeight || sample.videoHeight;
    if (!width || !height) return;

    const aspect = hostWidth && hostHeight ? hostWidth / hostHeight : width / height;
    const clipWidth = Math.min(width, height * aspect);
    const clipHeight = Math.min(height, width / aspect);
    const { width: sampleWidth, height: sampleHeight } = contrastCanvas;
    const crop = [(width - clipWidth) / 2, (height - clipHeight) / 2, clipWidth, clipHeight];
    // PERF-2026-12-12: video frames are read back in the scene worker (see sampleVideoInWorker).
    if (sample === wallpaperVideo && sampleVideoInWorker(sample, crop, sampleWidth, sampleHeight)) return;
    contrastContext.fillStyle = "#101010";
    contrastContext.fillRect(0, 0, sampleWidth, sampleHeight);
    contrastContext.drawImage(sample, crop[0], crop[1], crop[2], crop[3], 0, 0, sampleWidth, sampleHeight);
    applyWallpaperPixels(contrastContext.getImageData(0, 0, sampleWidth, sampleHeight).data);
  }

  function applyWallpaperPixels(pixels) {
    wallpaperPixels = pixels;
    const extracted = extractWallpaperPalette(wallpaperPixels);
    const sigBefore = wallpaperPalette.join(",");
    wallpaperPalette = extracted.hex;
    wallpaperPaletteRgb = extracted.rgb;
    if (sigBefore !== wallpaperPalette.join(",")) {
      wallpaperCustomVersion++;
      accentUpdates.dispatchEvent(new Event("change"));
      wallpaperUpdates.dispatchEvent(new Event("change"));
      if (usesAsciiCanvas()) renderAsciiFrame();
    }
    updateWallpaperContrast();
    updateWallpaperAccent();
  }

  function startWallpaperSampling() {
    clearInterval(wallpaperSampleTimer);
    wallpaperSourceSeq++;
    workerVideoFrameSent = false;
    workerImageSent = null;
    wallpaperSampleBusy = false;
    wallpaperSampleSource = null;
    wallpaperPixels = null;
    wallpaperAccent = null;
    wallpaperPalette = [];
    wallpaperPaletteRgb = [];
    wallpaperCustomVersion++;
    pendingAccentSamples = 0;
    document.documentElement.removeAttribute("data-amethyst-light-wallpaper");

    if (activeSceneMeta()) {
      updateWallpaperContrast();
      refreshAccent(true);
      return;
    }
    if (usesWallpaperAccent() && contrastContext && displayedAccent()) {
      stopAccentTransition();
      accentUpdates.dispatchEvent(new Event("change"));
    } else {
      refreshAccent();
    }
    if (!wallpaper || !contrastContext) return;
    if (wallpaper.video) {
      wallpaperSampleSource = wallpaperVideo;
      wallpaperSampleTimer = setInterval(sampleWallpaper, 1200);
      return;
    }
    const image = new Image();
    wallpaperSampleSource = image;
    image.addEventListener("load", () => {
      sampleWallpaper();
      if (usesAsciiCanvas()) renderAsciiFrame();
    }, { once: true });
    image.src = wallpaper.url;
  }

  async function wallpaperTransaction(mode, operation) {
    wallpaperDatabase ??= await new Promise((resolve, reject) => {
      const request = indexedDB.open("amethyst-wallpaper", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("media");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return new Promise((resolve, reject) => {
      const transaction = wallpaperDatabase.transaction("media", mode);
      const request = operation(transaction.objectStore("media"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || request.error);
    });
  }

  const wallpaperVideo = document.createElement("video");
  wallpaperVideo.className = "amethyst-wallpaper-video";
  wallpaperVideo.setAttribute("aria-hidden", "true");
  wallpaperVideo.muted = wallpaperVideo.defaultMuted = true;
  wallpaperVideo.autoplay = false;
  wallpaperVideo.loop = wallpaperVideo.playsInline = true;

  // PERF-2026-12-12: the ASCII background renders inside a Worker through an OffscreenCanvas
  // (transferControlToOffscreen), so scene math never competes with Spotify's UI thread.
  // If Worker/OffscreenCanvas is unavailable or the worker fails, the previous main-thread renderer is used.
  const asciiGlAttributes = {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: "low-power",
  };
  let asciiCanvas = createAsciiCanvasElement();
  let asciiMode = "pending"; // "pending" -> "worker" | "main"
  let asciiWorkerInited = false;
  let asciiGl = null;
  let asciiForce2D = false;
  let asciiIsGl = true;
  let asciiContext = null;
  let asciiContextLost = false;
  let asciiWidth = 0;
  let asciiHeight = 0;
  let asciiDpr = 1;
  let asciiRaf = 0;
  let asciiTimer = 0;
  let asciiLastFrame = 0;
  let asciiTime = 0;
  let workerFeedTimer = 0;
  let workerAudioSentAt = 0;
  let workerAudioFrameAt = -Infinity;
  let workerVideoSentAt = 0;
  let workerVideoFrameSent = false;
  let workerImageSent = null;
  let wallpaperSourceSeq = 0;
  let wallpaperSampleBusy = false;

  const sceneWorker = {
    worker: null,
    state: "idle", // idle | starting | ready | failed
    url: "",
    startTimer: 0,
    sampleSeq: 0,
    samples: new Map(),
  };

  function createAsciiCanvasElement() {
    const canvas = document.createElement("canvas");
    canvas.className = "amethyst-ascii-canvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.hidden = true;
    return canvas;
  }

  // Body of the scene Worker. It is serialized with toString(), so it must not use anything from this
  // file's closure: only the engine (self.__amethystScenes, evaluated first in the same blob) and Worker globals.
  // LOOP-2026-12-12: the frame loop (timing, audio energy smoothing, track position) runs here, so the
  // background keeps animating while Spotify's UI thread is busy (navigation, track changes).
  // The page only sends changes: "state", "audio", "pointer", "frame"/"image" and "stop".
  function amethystSceneWorker() {
    "use strict";
    const engine = self.__amethystScenes;
    let canvas = null;
    let ctx = null;
    let lost = false;
    let customId = -1;
    let image = null;
    let frame = null;
    let hasFrame = false;
    let frameSeq = 0;
    let sampleCanvas = null;
    let sampleCtx = null;
    let state = null;
    let dirty = false;
    let seconds = 0;
    let energy = 0;
    let lastTick = 0;
    let cost = 4;
    let raf = 0;
    let timer = 0;
    let errorSent = false;
    let audio = { bands: null, bass: 0, level: 0, live: false, at: -Infinity };
    let track = { ms: 0, at: 0, playing: false };
    let pointer = { x: 0.5, y: 0.5, at: -Infinity };
    const hasRaf = typeof self.requestAnimationFrame === "function";
    const close = (source) => {
      try {
        source?.close?.();
      } catch {
        // already closed
      }
    };
    const post = (message, transfer) => self.postMessage(message, transfer || []);

    function frameGap() {
      const perf = state?.perf;
      if (!state?.isAudio) {
        if (perf === "quality") return Math.min(160, Math.max(40, cost * 3));
        if (perf === "lite") return Math.min(280, Math.max(98, cost * 4.5));
        return Math.min(250, Math.max(60, cost * 3.5));
      }
      if (perf === "quality") return Math.min(120, Math.max(32, cost * 2.5));
      if (perf === "lite") return Math.min(250, Math.max(82, cost * 4));
      return Math.min(250, Math.max(41, cost * 3));
    }

    function cancel() {
      if (raf && hasRaf) self.cancelAnimationFrame(raf);
      clearTimeout(timer);
      raf = 0;
      timer = 0;
    }

    function schedule() {
      if (raf || timer || !state) return;
      if (!dirty && !state.animate) return;
      const run = () => {
        timer = 0;
        if (hasRaf) raf = self.requestAnimationFrame(tick);
        else tick(performance.now());
      };
      const wait = dirty ? 0 : frameGap() - (performance.now() - lastTick);
      if (wait > 20) timer = setTimeout(run, wait - 10);
      else run();
    }

    function resetCustom(id) {
      customId = id;
      close(image);
      image = null;
      close(frame);
      frame = null;
      hasFrame = false;
    }

    function tick(now) {
      raf = 0;
      if (!state || !ctx || lost || !canvas || canvas.width <= 1 || canvas.height <= 1) {
        dirty = false;
        return;
      }
      if (!dirty && state.animate && lastTick && now - lastTick < frameGap() - 6) {
        schedule();
        return;
      }
      const dt = lastTick ? Math.min(0.25, Math.max(0.005, (now - lastTick) / 1000)) : 0.033;
      lastTick = now;
      const live = audio.live && now - audio.at < 1500;
      if (state.animate) {
        if (state.isAudio) {
          const target = state.audioReactive && live ? Math.min(1, audio.bass * 0.72 + audio.level * 0.42) : 0;
          const rate = target > energy ? 5.5 : 2.2;
          energy += (target - energy) * (1 - Math.exp(-dt * rate));
          if (energy < 0.002) energy = 0;
          if (!state.paused) seconds += dt * (1 + 0.42 * energy);
        } else if (!state.paused) {
          seconds += dt;
        }
      }
      dirty = false;
      const options = { ...state.options };
      const useAudio = state.isAudio && state.audioReactive;
      options.energy = useAudio ? energy : 0;
      options.pulse = 0;
      options.audioBands = useAudio ? audio.bands : null;
      options.audioLevel = useAudio ? audio.level : 0;
      options.eqLive = useAudio && live;
      options.isPlaying = useAudio && track.playing;
      options.trackMs = options.isPlaying ? track.ms + (now - track.at) : 0;
      options.mActive = now - pointer.at < 3000;
      options.mx = pointer.x;
      options.my = pointer.y;
      const current = frame;
      frame = null;
      if (options.customIsVideo) {
        options.customSource = current;
        options.customTexSource = current;
        options.customTexKey = hasFrame ? `v${customId}:${frameSeq}` : null;
      } else if (image) {
        options.customSource = image;
        options.customTexSource = image;
        options.customTexKey = `i${customId}`;
      }
      const started = performance.now();
      try {
        engine.draw(ctx, canvas.width, canvas.height, state.sceneId, seconds, options);
      } catch (err) {
        if (!errorSent) {
          errorSent = true;
          post({ t: "error", message: String(err?.message || err) });
        }
      }
      const ms = performance.now() - started;
      cost += (ms - cost) * 0.12;
      close(current);
      if (state.report) post({ t: "frame", ms, at: performance.timeOrigin + now });
      schedule();
    }

    function init(message) {
      canvas = message.canvas;
      try {
        ctx = canvas.getContext("webgl2", message.attrs);
      } catch {
        ctx = null;
      }
      if (!ctx) {
        try {
          ctx = canvas.getContext("2d", { alpha: false });
        } catch {
          ctx = null;
        }
      }
      const isGl = Boolean(ctx && typeof ctx.createShader === "function");
      if (isGl) {
        canvas.addEventListener("webglcontextlost", (event) => {
          event.preventDefault();
          lost = true;
          cancel();
          post({ t: "lost" });
        });
        canvas.addEventListener("webglcontextrestored", () => {
          lost = false;
          engine.release(ctx);
          dirty = true;
          schedule();
          post({ t: "restored" });
        });
      }
      post({ t: "inited", ok: Boolean(ctx), isGl });
    }

    function sample(message) {
      const source = message.source;
      let pixels = null;
      try {
        const { w, h, crop } = message;
        if (!sampleCanvas) {
          sampleCanvas = new OffscreenCanvas(w, h);
          sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
        }
        if (sampleCanvas.width !== w) sampleCanvas.width = w;
        if (sampleCanvas.height !== h) sampleCanvas.height = h;
        sampleCtx.fillStyle = "#101010";
        sampleCtx.fillRect(0, 0, w, h);
        sampleCtx.drawImage(source, crop[0], crop[1], crop[2], crop[3], 0, 0, w, h);
        pixels = sampleCtx.getImageData(0, 0, w, h).data;
      } catch {
        pixels = null;
      }
      close(source);
      post({ t: "sampled", seq: message.seq, pixels }, pixels ? [pixels.buffer] : []);
    }

    self.onmessage = (event) => {
      const message = event.data;
      const now = performance.now();
      switch (message?.t) {
        case "init":
          init(message);
          break;
        case "state":
          state = message.state;
          if (state.customId !== customId) resetCustom(state.customId);
          if (!state.animate) {
            cancel();
            lastTick = 0;
          }
          dirty = true;
          if (timer) {
            clearTimeout(timer);
            timer = 0;
          }
          schedule();
          break;
        case "audio":
          audio = { bands: message.bands, bass: message.bass, level: message.level, live: message.live, at: now };
          if (message.track) track = { ms: message.track.ms, playing: message.track.playing, at: now };
          break;
        case "pointer":
          pointer = message.reset ? { x: pointer.x, y: pointer.y, at: -Infinity } : { x: message.x, y: message.y, at: now };
          break;
        case "frame":
          if (message.customId !== customId) {
            close(message.frame);
            break;
          }
          close(frame);
          frame = message.frame;
          frameSeq++;
          hasFrame = true;
          if (!state?.animate) {
            dirty = true;
            schedule();
          }
          break;
        case "image":
          if (message.customId !== customId) {
            close(message.image);
            break;
          }
          close(image);
          image = message.image;
          dirty = true;
          schedule();
          break;
        case "stop":
          if (state) state.animate = false;
          cancel();
          lastTick = 0;
          break;
        case "size":
          if (canvas) {
            canvas.width = message.w;
            canvas.height = message.h;
            if (ctx && typeof ctx.setTransform === "function") ctx.setTransform(1, 0, 0, 1, 0, 0);
            dirty = true;
            schedule();
          }
          break;
        case "release":
          cancel();
          state = null;
          resetCustom(-1);
          if (canvas && ctx) {
            const isGl = typeof ctx.createShader === "function";
            canvas.width = isGl ? 1 : 0;
            canvas.height = isGl ? 1 : 0;
            engine.release(ctx);
          }
          break;
        case "sample":
          sample(message);
          break;
        default:
          close(message?.frame);
          close(message?.image);
          close(message?.source);
      }
    };
    post({ t: "ready", ok: Boolean(engine?.draw) });
  }

  function startSceneWorker() {
    if (sceneWorker.state !== "idle") return;
    if (perfOff.has("worker")) {
      failSceneWorker("disabled by amethyst:perf-off");
      return;
    }
    const engine = sceneEngine();
    if (!engine?.source || typeof Worker !== "function" || typeof OffscreenCanvas !== "function"
      || typeof HTMLCanvasElement.prototype.transferControlToOffscreen !== "function") {
      failSceneWorker("Worker or OffscreenCanvas is unavailable");
      return;
    }
    try {
      const code = `(${engine.source})();\n(${amethystSceneWorker.toString()})();\n`;
      sceneWorker.url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      const worker = new Worker(sceneWorker.url, { name: "amethyst-scenes" });
      sceneWorker.worker = worker;
      sceneWorker.state = "starting";
      sceneWorker.startTimer = setTimeout(() => failSceneWorker("the worker did not start"), 5000);
      worker.addEventListener("message", (event) => {
        if (worker === sceneWorker.worker) handleSceneWorkerMessage(event.data);
      });
      worker.addEventListener("error", (event) => {
        event.preventDefault?.();
        if (worker === sceneWorker.worker) failSceneWorker(event.message || "worker error");
      });
      worker.addEventListener("messageerror", () => {
        if (worker === sceneWorker.worker) failSceneWorker("worker message error");
      });
    } catch (error) {
      failSceneWorker(error?.message || String(error));
    }
  }

  function failSceneWorker(reason, force2D = false) {
    clearTimeout(sceneWorker.startTimer);
    if (sceneWorker.url) URL.revokeObjectURL(sceneWorker.url);
    sceneWorker.url = "";
    if (sceneWorker.state !== "failed") {
      console.warn("Amethyst: scene worker is off, the background renders on the main thread:", reason);
    }
    try {
      sceneWorker.worker?.terminate();
    } catch {
      // already gone
    }
    sceneWorker.worker = null;
    sceneWorker.state = "failed";
    for (const done of sceneWorker.samples.values()) done(null);
    sceneWorker.samples.clear();
    stopWorkerFeed();
    if (asciiMode !== "main") useMainThreadAscii(force2D);
  }

  function handleSceneWorkerMessage(message) {
    switch (message?.t) {
      case "ready":
        if (!message.ok) {
          failSceneWorker("the scene engine did not load in the worker");
          return;
        }
        clearTimeout(sceneWorker.startTimer);
        URL.revokeObjectURL(sceneWorker.url);
        sceneWorker.url = "";
        sceneWorker.state = "ready";
        if (usesAsciiCanvas() && wallpaperHost) {
          attachAsciiWorker();
        }
        if (wallpaperSampleSource && wallpaperSampleSource === wallpaperVideo) sampleWallpaper();
        break;
      case "inited":
        if (!message.ok) {
          failSceneWorker("the worker could not create a canvas context");
          return;
        }
        asciiWorkerInited = true;
        asciiIsGl = Boolean(message.isGl);
        if (usesAsciiCanvas() && wallpaperHost) {
          resizeAsciiCanvas();
          scheduleAscii();
        }
        scheduleFrostMeasure();
        break;
      case "frame":
        if (Number.isFinite(message.ms)) frameBudget.record(message.ms);
        break;
      case "error":
        failSceneWorker(message.message, asciiIsGl);
        break;
      case "lost":
        asciiContextLost = true;
        stopAscii();
        syncFrostAttribute();
        break;
      case "restored":
        asciiContextLost = false;
        asciiWidth = 0;
        asciiHeight = 0;
        if (usesAsciiCanvas()) {
          resizeAsciiCanvas();
          scheduleAscii();
        }
        scheduleFrostMeasure();
        break;
      case "sampled": {
        const done = sceneWorker.samples.get(message.seq);
        sceneWorker.samples.delete(message.seq);
        done?.(message.pixels || null);
        break;
      }
      default:
        break;
    }
  }

  function attachAsciiWorker() {
    if (asciiMode !== "pending" || sceneWorker.state !== "ready") return;
    let offscreen;
    try {
      offscreen = asciiCanvas.transferControlToOffscreen();
    } catch (error) {
      console.warn("Amethyst: could not hand the background canvas to the worker:", error);
      useMainThreadAscii();
      return;
    }
    asciiMode = "worker";
    asciiWorkerInited = false;
    asciiWidth = 0;
    asciiHeight = 0;
    sceneWorker.worker.postMessage({ t: "init", canvas: offscreen, attrs: asciiGlAttributes }, [offscreen]);
  }

  function useMainThreadAscii(force2D = false) {
    if (asciiMode === "main" && (!force2D || asciiForce2D)) return;
    asciiForce2D = force2D;
    if (asciiMode === "worker" || asciiGl) {
      // Neither a transferred canvas nor a WebGL canvas can be reused as a 2D canvas.
      if (asciiGl) sceneEngine()?.release?.(asciiGl);
      const fresh = createAsciiCanvasElement();
      fresh.className = asciiCanvas.className;
      fresh.hidden = asciiCanvas.hidden;
      if (asciiCanvas.isConnected) asciiCanvas.replaceWith(fresh);
      asciiCanvas = fresh;
    }
    asciiMode = "main";
    asciiWorkerInited = false;
    asciiContext = null;
    asciiGl = null;
    asciiContextLost = false;
    asciiWidth = 0;
    asciiHeight = 0;
    syncFrostAttribute();
    if (usesAsciiCanvas() && wallpaperHost) {
      resizeAsciiCanvas();
      scheduleAscii();
    }
  }

  // Returns true when a renderer (worker or main-thread context) is ready to draw.
  function ensureAsciiRenderer() {
    if (asciiMode === "pending") {
      if (sceneWorker.state === "idle") startSceneWorker();
      if (sceneWorker.state === "ready") attachAsciiWorker();
      else if (sceneWorker.state === "failed") useMainThreadAscii();
    }
    if (asciiMode === "main" && !asciiContext) {
      const canvas = asciiCanvas;
      if (!asciiForce2D) {
        try { asciiGl = canvas.getContext("webgl2", asciiGlAttributes); }
        catch { asciiGl = null; }
      }
      asciiIsGl = Boolean(asciiGl);
      asciiContext = asciiGl || canvas.getContext("2d", { alpha: false });
      if (asciiIsGl) {
        canvas.addEventListener("webglcontextlost", (event) => {
          event.preventDefault();
          if (canvas !== asciiCanvas) return;
          asciiContextLost = true;
          stopAscii();
          syncFrostAttribute();
        });
        canvas.addEventListener("webglcontextrestored", () => {
          if (canvas !== asciiCanvas) return;
          asciiContextLost = false;
          sceneEngine()?.release?.(asciiContext);
          if (usesAsciiCanvas()) {
            resizeAsciiCanvas();
            scheduleAscii();
          }
          scheduleFrostMeasure();
        });
      }
      scheduleFrostMeasure();
    }
    if (asciiMode === "main") return Boolean(asciiContext);
    return asciiMode === "worker" && asciiWorkerInited;
  }

  function releaseAsciiCanvas() {
    asciiWidth = 0;
    asciiHeight = 0;
    if (asciiMode === "worker") {
      sceneWorker.worker?.postMessage({ t: "release" });
    } else if (asciiMode === "main" && asciiContext) {
      asciiCanvas.width = asciiIsGl ? 1 : 0;
      asciiCanvas.height = asciiIsGl ? 1 : 0;
      sceneEngine()?.release?.(asciiContext);
    }
  }

  function grabVideoFrame(video) {
    if (typeof VideoFrame !== "function") return null;
    try {
      return new VideoFrame(video);
    } catch {
      return null;
    }
  }

  // PERF-2026-12-12: video frames are measured in the worker, so the UI thread never waits for a GPU readback.
  // Returns false when the worker cannot be used and the caller should sample on the main thread.
  function sampleVideoInWorker(video, crop, w, h) {
    if (sceneWorker.state === "idle") startSceneWorker();
    if (sceneWorker.state === "failed") return false;
    if (sceneWorker.state !== "ready" || wallpaperSampleBusy) return true;
    const seq = ++sceneWorker.sampleSeq;
    const sourceSeq = wallpaperSourceSeq;
    wallpaperSampleBusy = true;
    sceneWorker.samples.set(seq, (pixels) => {
      wallpaperSampleBusy = false;
      if (!pixels || sourceSeq !== wallpaperSourceSeq || wallpaperSampleSource !== video) return;
      applyWallpaperPixels(pixels);
    });
    const send = (source) => {
      const worker = sceneWorker.worker;
      if (!worker) {
        source?.close?.();
        return;
      }
      try {
        worker.postMessage({ t: "sample", seq, source, crop, w, h }, [source]);
      } catch {
        source?.close?.();
        sceneWorker.samples.delete(seq);
        wallpaperSampleBusy = false;
      }
    };
    const frame = grabVideoFrame(video);
    if (frame) {
      send(frame);
    } else {
      createImageBitmap(video).then(send, () => {
        sceneWorker.samples.delete(seq);
        wallpaperSampleBusy = false;
      });
    }
    return true;
  }

  // PERF-2026-12-12: frosted glass under the side panels, player bar and top bar is drawn by the background
  // shader (scenes.js GL_FROST_FS) instead of CSS backdrop-filter, which re-blurred four large areas on every
  // background frame. Active only for the WebGL ASCII background with glass panels outside the Lite profile.
  const frostPanelSelectors = webEdition
    ? [
      "#Desktop_LeftSidebar_Id, .Root__nav-bar",
      '#Desktop_RightSidebar_Id, .Root__right-sidebar, [data-testid="right-sidebar"]',
      '[data-testid="now-playing-bar"], .Root__now-playing-bar',
      "#global-nav-bar, .Root__globalNav",
    ]
    : [".Root__nav-bar", ".Root__right-sidebar", ".Root__now-playing-bar", ".Root__globalNav"];
  const FROST_BLUR_CSS_PX = 8;
  let frostElements = [];
  let frostRects = [];
  let frostRadii = [];
  let frostBlurPx = FROST_BLUR_CSS_PX;
  let frostRaf = 0;
  let frostCheckTimer = 0;
  const frostResizeObserver = new ResizeObserver(() => scheduleFrostMeasure());

  function frostActive() {
    const rendererReady = asciiMode === "worker" ? asciiWorkerInited : asciiMode === "main" && Boolean(asciiContext);
    return Boolean(!perfOff.has("frost") && settings.glassPanels && settings.perfProfile !== "lite" && asciiIsGl && rendererReady
      && !asciiContextLost && usesAsciiCanvas() && wallpaperHost?.isConnected
      && wallpaperHost.matches(topContainerSelector) && asciiCanvas.parentElement === wallpaperHost
      && !asciiCanvas.hidden);
  }

  function syncFrostAttribute() {
    document.documentElement.toggleAttribute("data-amethyst-gl-frost", frostActive() && frostRects.length > 0);
  }

  function scheduleFrostMeasure() {
    if (frostRaf) return;
    frostRaf = requestAnimationFrame(() => {
      frostRaf = 0;
      measureFrost();
    });
  }

  // Called on DOM mutations: only checks (at most every 300 ms) whether a panel element was replaced.
  function scheduleFrostElementCheck() {
    if (frostCheckTimer || !frostActive()) return;
    frostCheckTimer = setTimeout(() => {
      frostCheckTimer = 0;
      const elements = frostPanelSelectors.map((selector) => document.querySelector(selector)).filter(Boolean);
      if (elements.length !== frostElements.length || elements.some((el, index) => el !== frostElements[index])) {
        scheduleFrostMeasure();
      }
    }, 300);
  }

  function measureFrost() {
    const active = frostActive();
    const elements = active
      ? frostPanelSelectors.map((selector) => document.querySelector(selector)).filter(Boolean)
      : [];
    if (elements.length !== frostElements.length || elements.some((el, index) => el !== frostElements[index])) {
      frostResizeObserver.disconnect();
      frostElements = elements;
      for (const el of elements) frostResizeObserver.observe(el);
    }
    const rects = [];
    const radii = [];
    // Same radius as the CSS glass (--amethyst-glass-blur), so switching between the two looks identical.
    const cssBlur = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--amethyst-glass-blur"));
    const blurCss = Number.isFinite(cssBlur) && cssBlur > 0 ? cssBlur : FROST_BLUR_CSS_PX;
    let blurPx = blurCss;
    if (active && asciiWidth > 0 && asciiHeight > 0) {
      const host = wallpaperHost.getBoundingClientRect();
      if (host.width > 0 && host.height > 0) {
        const sx = asciiWidth / host.width;
        const sy = asciiHeight / host.height;
        blurPx = Math.round(blurCss * sx * 100) / 100;
        for (const el of elements) {
          if (rects.length >= 32) break;
          const r = el.getBoundingClientRect();
          const x0 = Math.max(0, Math.round((r.left - host.left) * sx));
          const y0 = Math.max(0, Math.round((r.top - host.top) * sy));
          const x1 = Math.min(asciiWidth, Math.round((r.right - host.left) * sx));
          const y1 = Math.min(asciiHeight, Math.round((r.bottom - host.top) * sy));
          if (x1 - x0 < 2 || y1 - y0 < 2) continue;
          rects.push(x0, y0, x1, y1);
          radii.push(Math.round((Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) * sx));
        }
      }
    }
    const changed = rects.join(",") !== frostRects.join(",")
      || radii.join(",") !== frostRadii.join(",")
      || blurPx !== frostBlurPx;
    frostRects = rects;
    frostRadii = radii;
    frostBlurPx = blurPx;
    syncFrostAttribute();
    if (changed && usesAsciiCanvas()) renderAsciiFrame();
  }

  function measureHost() {
    if (!wallpaperHost) {
      hostRect = null;
      hostWidth = 0;
      hostHeight = 0;
      hostViewBox = { x0: 0, x1: 1 };
      return;
    }
    const bounds = wallpaperHost.getBoundingClientRect();
    hostRect = bounds;
    hostWidth = Math.max(1, Math.round(bounds.width));
    hostHeight = Math.max(1, Math.round(bounds.height));
    if (settings.glassPanels) {
      const mainEl = document.querySelector(mainViewSelector);
      if (mainEl && mainEl !== wallpaperHost && bounds.width > 0) {
        const mb = mainEl.getBoundingClientRect();
        const x0 = Math.max(0, Math.min(0.85, (mb.left - bounds.left) / bounds.width));
        const x1 = Math.max(x0 + 0.15, Math.min(1, (mb.right - bounds.left) / bounds.width));
        hostViewBox = { x0, x1 };
        return;
      }
    }
    hostViewBox = { x0: 0, x1: 1 };
  }

  function resizeAsciiCanvas() {
    if (!wallpaperHost || !usesAsciiCanvas() || asciiContextLost) return;
    if (!ensureAsciiRenderer()) return;
    if (!hostWidth || !hostHeight) measureHost();
    const w = hostWidth;
    const h = hostHeight;
    if (!(w > 0 && h > 0)) return;
    let pw;
    let ph;
    let dpr = 1;
    if (asciiIsGl) {
      // WebGL2 renders at 100% native screen resolution (razor-sharp 1:1 / Retina glyphs!)
      dpr = Math.min(window.devicePixelRatio || 1, settings.perfProfile === "quality" ? 1.5 : 1);
      pw = Math.max(1, Math.round(w * dpr));
      ph = Math.max(1, Math.round(h * dpr));
    } else {
      const maxW = settings.perfProfile === "quality" ? 1280 : settings.perfProfile === "lite" ? 800 : 1120;
      const maxH = settings.perfProfile === "quality" ? 720 : settings.perfProfile === "lite" ? 450 : 630;
      const scale = Math.min(1, maxW / w, maxH / h);
      pw = Math.max(1, Math.round(w * scale));
      ph = Math.max(1, Math.round(h * scale));
    }
    if (asciiWidth !== pw || asciiHeight !== ph || asciiDpr !== dpr) {
      asciiWidth = pw;
      asciiHeight = ph;
      asciiDpr = dpr;
      if (asciiMode === "worker") {
        sceneWorker.worker?.postMessage({ t: "size", w: pw, h: ph });
      } else {
        asciiCanvas.width = pw;
        asciiCanvas.height = ph;
        if (!asciiIsGl) asciiContext.setTransform(1, 0, 0, 1, 0, 0);
      }
      scheduleFrostMeasure();
    }
  }

  function buildAsciiOptions() {
    const sc = activeSceneMeta();
    const isAudioScene = Boolean(sc?.audio);
    const useAudio = isAudioScene && settings.audioReactive;
    const isPlaying = useAudio && !webEdition && isTrackPlaying();
    const trackMs = isPlaying ? trackPosition() : 0;
    return {
      strength: 0.35 + 0.65 * (settings.sceneIntensity / 100),
      glyphs: settings.glyphs,
      scale: settings.gridScale,
      dpr: asciiDpr,
      maxCells: frameBudget.maxCells(asciiIsGl),
      accent: currentAccent(),
      calmMode: settings.calmMode,
      ambient: Boolean(sc && !sc.audio),
      viewBox: hostViewBox,
      mx: pointerX,
      my: pointerY,
      mActive: performance.now() - pointerActiveAt < 3000,
      energy: useAudio ? audioBus.energy : 0,
      pulse: useAudio ? audioBus.pulse : 0,
      audioBands: useAudio ? audioBus.bands24 : null,
      audioLevel: useAudio ? audioBus.level : 0,
      eqGain: settings.eqGain / 100,
      eqLive: useAudio && audioBus.isLive(),
      isPlaying: useAudio && isPlaying,
      trackMs,
      customPalette: wallpaperPalette.length >= 2 ? wallpaperPalette : null,
      customPalRgb: wallpaperPaletteRgb.length >= 2 ? wallpaperPaletteRgb : null,
      customVersion: wallpaperCustomVersion,
      customIsVideo: Boolean(!sc && wallpaper?.video),
      gpuSource: !perfOff.has("gpu"),
      frost: frostRects.length && frostActive()
        ? { rects: frostRects, radii: frostRadii, blurPx: frostBlurPx }
        : null,
    };
  }

  // LOOP-2026-12-12: in worker mode the page only describes what to draw; the worker runs the frame loop.
  function pushWorkerState() {
    const worker = sceneWorker.worker;
    if (!worker || asciiMode !== "worker" || !asciiWorkerInited) return;
    const sc = activeSceneMeta();
    worker.postMessage({
      t: "state",
      state: {
        sceneId: sc ? sc.id : "custom",
        options: buildAsciiOptions(),
        animate: shouldAnimateAscii(),
        isAudio: Boolean(sc?.audio),
        audioReactive: settings.audioReactive,
        paused: settings.paused,
        perf: settings.perfProfile,
        customId: wallpaperSourceSeq,
      },
    });
    feedWorker(true);
    sendWorkerImage();
    if (shouldAnimateAscii() && (sc?.audio || (!sc && wallpaper?.video))) startWorkerFeed();
    else stopWorkerFeed();
  }

  function sendWorkerImage() {
    const source = !activeSceneMeta() ? wallpaperSampleSource : null;
    if (!source || source === wallpaperVideo || source === workerImageSent || !(source.naturalWidth > 0)) return;
    const sourceSeq = wallpaperSourceSeq;
    workerImageSent = source;
    createImageBitmap(source).then((bitmap) => {
      const worker = sceneWorker.worker;
      if (!worker || sourceSeq !== wallpaperSourceSeq) {
        bitmap.close();
        return;
      }
      worker.postMessage({ t: "image", image: bitmap, customId: sourceSeq }, [bitmap]);
    }, () => {
      workerImageSent = null;
    });
  }

  // ~30 Hz feeder for audio scenes (bands, energy inputs, track position) and video wallpapers (frames).
  // It does no drawing; if the UI thread stalls, the worker simply keeps the last values.
  function feedWorker(force = false) {
    const worker = sceneWorker.worker;
    if (!worker || asciiMode !== "worker") return;
    const now = performance.now();
    const sc = activeSceneMeta();
    if (sc?.audio && settings.audioReactive) {
      if (force || audioBus.lastFrameAt !== workerAudioFrameAt || now - workerAudioSentAt > 1000) {
        workerAudioFrameAt = audioBus.lastFrameAt;
        workerAudioSentAt = now;
        const playing = !webEdition && isTrackPlaying();
        worker.postMessage({
          t: "audio",
          bands: audioBus.bands24.slice(),
          bass: audioBus.bass,
          level: audioBus.level,
          live: audioBus.isLive(),
          track: { playing, ms: playing ? trackPosition() : 0 },
        });
      }
    }
    if (!sc && wallpaper?.video && wallpaperSampleSource === wallpaperVideo && wallpaperVideo.readyState >= 2) {
      const needFirst = !workerVideoFrameSent;
      if (needFirst || (!wallpaperVideo.paused && now - workerVideoSentAt >= 55)) {
        workerVideoSentAt = now;
        const customId = wallpaperSourceSeq;
        const frame = grabVideoFrame(wallpaperVideo);
        if (frame) {
          workerVideoFrameSent = true;
          worker.postMessage({ t: "frame", frame, customId }, [frame]);
        } else {
          createImageBitmap(wallpaperVideo).then((bitmap) => {
            if (sceneWorker.worker !== worker) {
              bitmap.close();
              return;
            }
            workerVideoFrameSent = true;
            worker.postMessage({ t: "frame", frame: bitmap, customId }, [bitmap]);
          }, () => {});
        }
      }
    }
  }

  function startWorkerFeed() {
    if (!workerFeedTimer) workerFeedTimer = setInterval(feedWorker, 33);
  }

  function stopWorkerFeed() {
    clearInterval(workerFeedTimer);
    workerFeedTimer = 0;
  }

  function renderAsciiFrame(fromTick = false) {
    const engine = sceneEngine();
    if (!engine || asciiContextLost || asciiCanvas.hidden || !usesAsciiCanvas()) return;
    if (!ensureAsciiRenderer()) return;
    if (!(asciiWidth > 0 && asciiHeight > 0)) resizeAsciiCanvas();
    if (!(asciiWidth > 0 && asciiHeight > 0)) return;
    const sc = activeSceneMeta();
    const sceneId = sc ? sc.id : "custom";
    if (asciiMode === "worker") {
      pushWorkerState();
      return;
    }
    const options = buildAsciiOptions();
    options.customSource = wallpaperSampleSource;
    if (!sc && wallpaperSampleSource) {
      // Main-thread fallback: <video>/<img> are uploaded straight into a GL texture (no getImageData).
      options.customTexSource = wallpaperSampleSource;
      options.customTexKey = wallpaper?.video ? null : `img:${wallpaperSourceSeq}`;
    }
    const t0 = performance.now();
    try {
      engine.draw(asciiContext, asciiWidth, asciiHeight, sceneId, asciiTime, options);
    } catch (error) {
      if (!asciiIsGl) throw error;
      console.warn("Amethyst: switching to 2D scene rendering", error);
      useMainThreadAscii(true);
      return;
    }
    frameBudget.record(performance.now() - t0);
  }

  function stopAscii() {
    cancelAnimationFrame(asciiRaf);
    clearTimeout(asciiTimer);
    asciiRaf = 0;
    asciiTimer = 0;
    if (asciiMode === "worker") {
      stopWorkerFeed();
      sceneWorker.worker?.postMessage({ t: "stop" });
    }
  }

  function shouldAnimateAscii() {
    if (!usesAsciiCanvas() || document.hidden || accentMotion.matches) return false;
    if (settings.paused && audioBus.pulse <= 0) return false;
    if (!activeSceneMeta() && wallpaper && !wallpaper.video && audioBus.pulse <= 0) return false;
    return true;
  }

  function queueNextAscii(gap) {
    if (asciiRaf || asciiTimer || !shouldAnimateAscii()) return;
    if (gap >= 55) {
      asciiTimer = setTimeout(() => {
        asciiTimer = 0;
        if (shouldAnimateAscii()) asciiRaf = requestAnimationFrame(asciiTick);
      }, Math.max(16, gap - 12));
    } else {
      asciiRaf = requestAnimationFrame(asciiTick);
    }
  }

  function asciiTick(now) {
    asciiRaf = 0;
    if (!shouldAnimateAscii()) return;
    const isAudioScene = Boolean(activeSceneMeta()?.audio);
    const gap = frameBudget.gap(isAudioScene);
    if (now - asciiLastFrame >= gap) {
      const dt = Math.min(0.25, Math.max(0.005, (now - asciiLastFrame) / 1000));
      asciiLastFrame = now;
      if (isAudioScene) {
        const targetEnergy = settings.audioReactive && audioBus.isLive()
          ? Math.min(1, audioBus.bass * 0.72 + audioBus.level * 0.42)
          : 0;
        const eRate = targetEnergy > audioBus.energy ? 5.5 : 2.2;
        audioBus.energy += (targetEnergy - audioBus.energy) * (1 - Math.exp(-dt * eRate));
        if (audioBus.energy < 0.002) audioBus.energy = 0;
        if (audioBus.pulse > 0) audioBus.pulse = Math.max(0, audioBus.pulse - dt / 1.6);
        if (!settings.paused) asciiTime += dt * (1 + 0.42 * audioBus.energy);
      } else {
        if (audioBus.pulse > 0) audioBus.pulse = Math.max(0, audioBus.pulse - dt / 1.6);
        if (!settings.paused) asciiTime += dt;
      }
      renderAsciiFrame(true);
    }
    queueNextAscii(gap);
  }

  function scheduleAscii() {
    stopAscii();
    if (!usesAsciiCanvas()) {
      asciiCanvas.hidden = true;
      return;
    }
    asciiCanvas.hidden = false;
    renderAsciiFrame();
    if (asciiMode === "worker") return; // the worker animates on its own (LOOP-2026-12-12)
    if (shouldAnimateAscii()) {
      asciiLastFrame = performance.now();
      queueNextAscii(frameBudget.gap(Boolean(activeSceneMeta()?.audio)));
    }
  }

  function syncWallpaperVideo() {
    const needsVideo = Boolean(wallpaper?.video && !activeSceneMeta());
    wallpaperVideo.classList.toggle("amethyst-video-ascii-source", needsVideo && settings.wallpaperMode === "ascii");
    if (!needsVideo || !wallpaperVideo.isConnected) return;
    const shouldPlay = !document.hidden && !settings.paused && !accentMotion.matches;
    if (shouldPlay) {
      if (wallpaperVideo.paused) wallpaperVideo.play().catch(() => {});
    } else if (!wallpaperVideo.paused) {
      wallpaperVideo.pause();
    }
  }

  const wallpaperResizeObserver = new ResizeObserver((entries) => {
    const rect = entries[0]?.contentRect;
    measureHost();
    if (!settings.glassPanels && rect && rect.width > 0 && rect.height > 0) {
      hostWidth = Math.round(rect.width);
      hostHeight = Math.round(rect.height);
    }
    sampleWallpaper();
    if (usesAsciiCanvas()) {
      resizeAsciiCanvas();
      renderAsciiFrame();
    }
    scheduleFrostMeasure();
  });

  const mainViewResizeObserver = new ResizeObserver(() => {
    measureHost();
    if (usesAsciiCanvas()) renderAsciiFrame();
    scheduleFrostMeasure();
  });

  function desiredBackdropHost() {
    if (!hasActiveBackground()) return null;
    if (settings.glassPanels) {
      return document.querySelector(topContainerSelector) || document.querySelector(mainViewSelector);
    }
    return document.querySelector(mainViewSelector);
  }

  let hostSyncRaf = 0;
  function updateWallpaperHost() {
    const target = desiredBackdropHost();
    if (target !== wallpaperHost) {
      wallpaperResizeObserver.disconnect();
      wallpaperHost = target;
      measureHost();
      if (target) wallpaperResizeObserver.observe(target);
    }
    const nextMain = settings.glassPanels && target ? document.querySelector(mainViewSelector) : null;
    const observeMain = nextMain && nextMain !== target ? nextMain : null;
    if (observeMain !== mainViewEl) {
      mainViewResizeObserver.disconnect();
      mainViewEl = observeMain;
      if (mainViewEl) mainViewResizeObserver.observe(mainViewEl);
      measureHost();
    } else if (settings.glassPanels && target) {
      measureHost();
    }
    const needsVideo = Boolean(wallpaper?.video && !activeSceneMeta());
    if (needsVideo && target) {
      if (wallpaperVideo.parentElement !== target) target.append(wallpaperVideo);
      syncWallpaperVideo();
    } else if (wallpaperVideo.isConnected) {
      wallpaperVideo.pause();
      wallpaperVideo.remove();
    }

    if (usesAsciiCanvas() && target) {
      if (asciiCanvas.parentElement !== target) target.append(asciiCanvas);
      asciiCanvas.hidden = false;
      resizeAsciiCanvas();
      scheduleAscii();
    } else {
      stopAscii();
      asciiCanvas.hidden = true;
      if (asciiCanvas.isConnected) asciiCanvas.remove();
      if (asciiWidth > 0 || asciiHeight > 0) releaseAsciiCanvas();
    }
    scheduleFrostMeasure();
  }

  function scheduleHostCheck() {
    scheduleFrostElementCheck();
    const needsVideo = Boolean(wallpaper?.video && !activeSceneMeta());
    const needsAscii = usesAsciiCanvas();
    if (wallpaperHost?.isConnected
      && (!needsVideo || wallpaperVideo.parentElement === wallpaperHost)
      && (!needsAscii || asciiCanvas.parentElement === wallpaperHost)) {
      return;
    }
    if (hostSyncRaf) return;
    hostSyncRaf = requestAnimationFrame(() => {
      hostSyncRaf = 0;
      updateWallpaperHost();
    });
  }

  function syncWallpaperDisplay() {
    const root = document.documentElement;
    const active = hasActiveBackground();
    const showCssPhoto = Boolean(wallpaper && !wallpaper.video && !activeSceneMeta() && settings.wallpaperMode === "media");
    root.style.setProperty("--amethyst-wallpaper", showCssPhoto ? `url("${wallpaper.url}")` : "none");
    root.toggleAttribute("data-amethyst-wallpaper", active);
    root.toggleAttribute("data-amethyst-glass", settings.glassPanels && active);
    root.toggleAttribute("data-amethyst-frosted", settings.frostedCards && active);
    updateWallpaperHost();
    updateWallpaperContrast();
  }

  const wallpaperObserver = new MutationObserver(scheduleHostCheck);
  wallpaperVideo.addEventListener("loadeddata", () => {
    sampleWallpaper();
    if (usesAsciiCanvas()) scheduleAscii();
  });
  window.addEventListener("pointermove", (event) => {
    if (!usesAsciiCanvas() || settings.paused || document.hidden) return;
    const now = performance.now();
    if (now - lastPointerAt < 32) return;
    lastPointerAt = now;
    // LOOP-2026-12-12: cached host rectangle (measureHost) instead of getBoundingClientRect() on every move,
    // which could force a synchronous layout while Spotify is updating hover styles.
    const rect = hostRect;
    if (rect && rect.width > 0 && rect.height > 0) {
      pointerX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      pointerY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    } else {
      pointerX = Math.max(0, Math.min(1, event.clientX / Math.max(1, window.innerWidth)));
      pointerY = Math.max(0, Math.min(1, event.clientY / Math.max(1, window.innerHeight)));
    }
    pointerActiveAt = now;
    if (asciiMode === "worker") sceneWorker.worker?.postMessage({ t: "pointer", x: pointerX, y: pointerY });
  }, { passive: true });
  window.addEventListener("blur", () => {
    pointerActiveAt = -Infinity;
    if (asciiMode === "worker") sceneWorker.worker?.postMessage({ t: "pointer", reset: true });
    if (usesAsciiCanvas()) scheduleAscii();
  });
  document.addEventListener("mouseleave", () => {
    pointerActiveAt = -Infinity;
    if (asciiMode === "worker") sceneWorker.worker?.postMessage({ t: "pointer", reset: true });
  });
  // The worker needs the new accent for accent-coloured scenes (the main-thread loop read it every frame).
  accentUpdates.addEventListener("change", () => {
    if (asciiMode === "worker" && usesAsciiCanvas() && !asciiCanvas.hidden) pushWorkerState();
  });
  window.addEventListener("resize", () => {
    measureHost();
    sampleWallpaper();
    if (usesAsciiCanvas()) {
      resizeAsciiCanvas();
      renderAsciiFrame();
    }
    scheduleFrostMeasure();
  });
  window.addEventListener("focus", () => {
    if (usesAsciiCanvas()) scheduleAscii();
  });
  document.addEventListener("visibilitychange", () => {
    syncWallpaperVideo();
    if (document.hidden) {
      stopAscii();
      stopWasapiStream();
    } else {
      sampleWallpaper();
      scheduleAscii();
      startWasapiStream();
    }
  });
  wallpaperVideo.addEventListener("error", () => {
    if (!wallpaper?.video) return;
    wallpaperError = "Spotify не смог воспроизвести это видео.";
    wallpaperUpdates.dispatchEvent(new Event("change"));
  });

  function showWallpaper(next) {
    clearTimeout(sceneFadeTimer);
    sceneFadeTimer = 0;
    asciiCanvas.classList.remove("is-fading");
    const previous = wallpaper;
    wallpaper = next;
    if (wallpaper?.video) {
      wallpaperVideo.src = wallpaper.url;
    } else if (previous?.video) {
      wallpaperVideo.removeAttribute("src");
      wallpaperVideo.load();
      wallpaperVideo.remove();
    }
    if (previous?.local && previous !== next) URL.revokeObjectURL(previous.url);
    startWallpaperSampling();
    syncWallpaperDisplay();
    if (hasActiveBackground()) wallpaperObserver.observe(document.body, { childList: true, subtree: true });
    else wallpaperObserver.disconnect();
  }

  function selectScene(sceneId) {
    const normalized = sceneId && isValidScene(sceneId) ? sceneId : "";
    const prevScene = settings.scene;
    if (normalized === prevScene) return true;
    clearTimeout(sceneFadeTimer);
    sceneFadeTimer = 0;

    const commit = () => {
      if (!saveSettings({ scene: normalized, wallpaperPreset: "" })) return false;
      startWallpaperSampling();
      applySettings();
      if (hasActiveBackground()) wallpaperObserver.observe(document.body, { childList: true, subtree: true });
      else wallpaperObserver.disconnect();
      wallpaperUpdates.dispatchEvent(new Event("change"));
      return true;
    };

    const shouldFade = Boolean(
      normalized && prevScene && !accentMotion.matches && !asciiCanvas.hidden && asciiCanvas.isConnected
    );
    if (!shouldFade) {
      asciiCanvas.classList.remove("is-fading");
      return commit();
    }
    asciiCanvas.classList.add("is-fading");
    sceneFadeTimer = setTimeout(() => {
      sceneFadeTimer = 0;
      commit();
      requestAnimationFrame(() => asciiCanvas.classList.remove("is-fading"));
    }, 105);
    return true;
  }

  function createWallpaper(file) {
    return { file, url: URL.createObjectURL(file), name: file.name, video: file.type.startsWith("video/"), local: true };
  }

  async function restoreWallpaper() {
    try {
      const preset = settings.wallpaperPreset
        ? await wallpaperTransaction("readonly", (store) => store.get(settings.wallpaperPreset))
        : undefined;
      const file = preset ? preset.file : await wallpaperTransaction("readonly", (store) => store.get(wallpaperKey));
      if (file !== undefined) showWallpaper(file ? createWallpaper(file) : null);
    } catch (error) {
      console.warn("Amethyst: could not read wallpaper", error);
    } finally {
      wallpaperBusy = false;
      wallpaperUpdates.dispatchEvent(new Event("change"));
    }
  }

  function decodeWallpaper(media) {
    if (!media.video) {
      const image = new Image();
      image.src = media.url;
      return image.decode();
    }
    const video = document.createElement("video");
    video.preload = "auto";
    let timer;
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Video did not load")), 12000);
      video.onloadeddata = () => {
        if (video.videoWidth && video.videoHeight) resolve();
        else reject(new Error("No video track"));
      };
      video.onerror = () => reject(video.error);
      video.src = media.url;
    }).finally(() => {
      clearTimeout(timer);
      video.onloadeddata = video.onerror = null;
      video.removeAttribute("src");
      video.load();
    });
  }

  async function validateWallpaper(file) {
    const media = createWallpaper(file);
    try {
      await decodeWallpaper(media);
      return media;
    } catch (error) {
      URL.revokeObjectURL(media.url);
      throw error;
    }
  }

  function convertWithWorker(file, signal, report) {
    let worker;
    let startupTimer;
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      worker = new Worker("/amethyst-converter/worker.js");
      startupTimer = setTimeout(() => reject(new Error("Video converter did not start")), 30000);
      worker.onerror = (event) => reject(new Error(event.message || "Video converter failed to load"));
      worker.onmessageerror = () => reject(new Error("Could not read the converter response"));
      worker.onmessage = ({ data }) => {
        if (data.type === "done") {
          resolve(new Blob([data.bytes], { type: "video/webm" }));
        } else if (data.type === "error") {
          reject(new Error(data.message));
        } else if (data.type === "ready") {
          clearTimeout(startupTimer);
          report(0, "cpu");
        } else if (data.type === "progress") {
          report(data.progress, "cpu");
        }
      };
      worker.postMessage(file);
    }).finally(() => {
      clearTimeout(startupTimer);
      worker?.terminate();
    });
  }

  async function convertWithNative(file, config, signal, report) {
    const endpoint = `http://127.0.0.1:${config.port}`;
    const id = crypto.randomUUID();
    const headers = { "X-Amethyst-Token": config.token };
    const av1 = wallpaperVideo.canPlayType('video/webm; codecs="av01.0.13M.08"') ? 1 : 0;
    const timer = setInterval(async () => {
      try {
        const response = await fetch(`${endpoint}/progress/${id}`, { headers, signal });
        if (!response.ok) return;
        const { progress, engine } = await response.json();
        if (engine) report(progress, engine);
      } catch {
        // The conversion request handles connection and cancellation errors.
      }
    }, 750);
    try {
      const response = await fetch(`${endpoint}/convert/${id}?av1=${av1}`, {
        method: "POST",
        headers,
        body: file,
        signal,
      });
      if (!response.ok) throw new Error(`Native converter returned HTTP ${response.status}`);
      return await response.blob();
    } finally {
      clearInterval(timer);
    }
  }

  async function convertWallpaperVideo(file) {
    const controller = new AbortController();
    const { signal } = controller;
    const conversion = { controller, progress: null, engine: null };
    wallpaperConversion = conversion;
    wallpaperUpdates.dispatchEvent(new Event("change"));

    function report(progress, engine) {
      if (wallpaperConversion !== conversion || !Number.isFinite(progress)) return;
      const percent = Math.min(95, Math.max(0, Math.floor(progress * 20) * 5));
      if (engine === conversion.engine && percent === conversion.progress) return;
      conversion.progress = percent;
      conversion.engine = engine;
      wallpaperUpdates.dispatchEvent(new Event("change"));
    }

    try {
      const config = await getNativeConfig();
      const canNativeConvert = config && (!Array.isArray(config.capabilities) || config.capabilities.includes("convert"));
      const blob = canNativeConvert
        ? await convertWithNative(file, config, signal, report).catch(() => convertWithWorker(file, signal, report))
        : await convertWithWorker(file, signal, report);
      const name = file.name.replace(/\.[^.]+$/, "") + ".webm";
      return new File([blob], name, { type: "video/webm" });
    } finally {
      wallpaperConversion = null;
      wallpaperUpdates.dispatchEvent(new Event("change"));
    }
  }

  async function changeWallpaper(file) {
    if (wallpaperBusy) return;
    wallpaperError = "";
    const extension = file?.name.split(".").pop().toLowerCase();
    if (file && !Object.hasOwn(mediaTypes, extension)) {
      wallpaperError = "Выбери картинку, GIF, MP4 или WebM.";
      wallpaperUpdates.dispatchEvent(new Event("change"));
      return;
    }
    wallpaperBusy = true;
    wallpaperUpdates.dispatchEvent(new Event("change"));
    let next = null;
    try {
      if (file) {
        const type = mediaTypes[extension];
        if (file.type !== type) file = new File([file], file.name, { type });
        try {
          next = await validateWallpaper(file);
        } catch {
          if (!type.startsWith("video/")) {
            wallpaperError = "Не удалось открыть картинку.";
            return;
          }
          if (webEdition) {
            wallpaperError = "Браузер не смог открыть видео. Попробуй WebM (VP8 или VP9) либо MP4 (H.264).";
            return;
          }
          try {
            file = await convertWallpaperVideo(file);
            next = await validateWallpaper(file);
          } catch (error) {
            if (error.name === "AbortError") {
              wallpaperError = "Конвертация отменена.";
            } else {
              wallpaperError = "Не удалось преобразовать видео в WebM.";
              console.warn("Amethyst: could not convert wallpaper", error);
            }
            return;
          }
        }
      }
      await wallpaperTransaction("readwrite", (store) => store.put(file, wallpaperKey));
      const updates = { wallpaperPreset: "", image: "", imageName: "", scene: "" };
      if (!saveSettings(updates)) {
        throw new Error("Could not save the selected wallpaper");
      }
      showWallpaper(next);
      applySettings();
      wallpaperError = "";
    } catch (error) {
      wallpaperError = "Не удалось сохранить фон.";
      console.warn("Amethyst: could not save wallpaper", error);
    } finally {
      if (next && wallpaper !== next) URL.revokeObjectURL(next.url);
      wallpaperBusy = false;
      wallpaperUpdates.dispatchEvent(new Event("change"));
    }
  }

  function readPresets() {
    const range = IDBKeyRange.bound(presetPrefix, "preset;", false, true);
    return wallpaperTransaction("readonly", (store) => store.getAll(range));
  }

  async function savePreset(name) {
    const {
      accent, autoAccent, brightness, dimming, wallpaperBlur, motion,
      recolor, glassPanels, frostedCards, perfProfile, scene, wallpaperMode,
      glyphs, gridScale, sceneIntensity, calmMode, audioReactive,
    } = settings;
    const current = wallpaper;
    let file = current?.file ?? null;
    if (current && !file) {
      const [header, data] = current.url.split(",");
      const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
      file = new File([bytes], current.name || "Обои", { type: header.slice(5, header.indexOf(";")) });
    }
    const id = presetPrefix + name.normalize("NFC").toLowerCase();
    const preset = {
      id,
      name,
      color: displayedAccent() || accent,
      favorite: false,
      file,
      appearance: {
        accent, autoAccent, brightness, dimming, wallpaperBlur, motion,
        recolor, glassPanels, frostedCards, perfProfile, scene, wallpaperMode,
        glyphs, gridScale, sceneIntensity, calmMode, audioReactive,
      },
    };
    await wallpaperTransaction("readwrite", (store) => store.add(preset, id));
  }

  async function togglePresetFavorite(id) {
    const preset = await wallpaperTransaction("readonly", (store) => store.get(id));
    if (!preset) return;
    preset.favorite = !preset.favorite;
    await wallpaperTransaction("readwrite", (store) => store.put(preset, id));
  }

  async function applyPreset(id) {
    const preset = await wallpaperTransaction("readonly", (store) => store.get(id));
    if (!preset) throw new Error("Preset is missing");
    const next = preset.file ? createWallpaper(preset.file) : null;
    const app = preset.appearance || {};
    const merged = {
      accent: app.accent || settings.accent,
      autoAccent: typeof app.autoAccent === "boolean" ? app.autoAccent : settings.autoAccent,
      brightness: Number.isInteger(app.brightness) ? app.brightness : settings.brightness,
      dimming: Number.isInteger(app.dimming) ? app.dimming : settings.dimming,
      wallpaperBlur: Number.isInteger(app.wallpaperBlur) ? app.wallpaperBlur : 0,
      motion: typeof app.motion === "boolean" ? app.motion : settings.motion,
      recolor: typeof app.recolor === "boolean" ? app.recolor : true,
      glassPanels: typeof app.glassPanels === "boolean" ? app.glassPanels : false,
      frostedCards: typeof app.frostedCards === "boolean" ? app.frostedCards : settings.frostedCards,
      perfProfile: validPerfProfiles.has(app.perfProfile) ? app.perfProfile : settings.perfProfile,
      scene: typeof app.scene === "string" && isValidScene(app.scene) ? app.scene : "",
      wallpaperMode: validWallpaperModes.has(app.wallpaperMode) ? app.wallpaperMode : "media",
      glyphs: validGlyphs.has(app.glyphs) ? app.glyphs : settings.glyphs,
      gridScale: validGridScales.has(app.gridScale) ? app.gridScale : settings.gridScale,
      sceneIntensity: Number.isInteger(app.sceneIntensity) ? app.sceneIntensity : settings.sceneIntensity,
      calmMode: typeof app.calmMode === "boolean" ? app.calmMode : false,
      audioReactive: typeof app.audioReactive === "boolean" ? app.audioReactive : settings.audioReactive,
      wallpaperPreset: id,
      image: "",
      imageName: "",
    };
    if (!saveSettings(merged)) {
      if (next) URL.revokeObjectURL(next.url);
      throw new Error("Could not save the applied preset");
    }
    wallpaperError = "";
    showWallpaper(next);
    applySettings();
    wallpaperUpdates.dispatchEvent(new Event("change"));
  }

  async function deletePreset(id) {
    if (settings.wallpaperPreset === id) {
      await wallpaperTransaction("readwrite", (store) => store.put(wallpaper?.file ?? null, wallpaperKey));
      if (!saveSettings({ wallpaperPreset: "" })) throw new Error("Could not keep the active wallpaper");
    }
    await wallpaperTransaction("readwrite", (store) => store.delete(id));
  }

  // Optional version.json update check (at most once every 6 hours, zero telemetry).
  let availableUpdate = null;
  function compareSemver(left, right) {
    const a = String(left || "0.0.0").replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
    const b = String(right || "0.0.0").replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(a.length, b.length, 3); i++) {
      const da = a[i] || 0;
      const db = b[i] || 0;
      if (da !== db) return da > db ? 1 : -1;
    }
    return 0;
  }

  async function checkForAmethystUpdate(force = false) {
    if (!settings.checkUpdates && !force) return;
    try {
      const cached = JSON.parse(localStorage.getItem(updateCacheKey) || "null");
      if (!force && cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) {
        if (cached.version && compareSemver(cached.version, AMETHYST_VERSION) > 0) {
          availableUpdate = { version: cached.version, notes: cached.notes || "" };
          settingsUpdates.dispatchEvent(new Event("change"));
        }
        return;
      }
    } catch {
      // Ignore corrupt cache
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`, { signal: controller.signal, cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const version = String(data?.version || "").trim();
      const notes = String(data?.notes || "").trim().slice(0, 180);
      if (!/^\d+\.\d+\.\d+/.test(version)) return;
      try {
        localStorage.setItem(updateCacheKey, JSON.stringify({ at: Date.now(), version, notes }));
      } catch {}
      availableUpdate = compareSemver(version, AMETHYST_VERSION) > 0 ? { version, notes } : null;
      settingsUpdates.dispatchEvent(new Event("change"));
    } catch {
      // Offline or unavailable; stay silent.
    } finally {
      clearTimeout(timer);
    }
  }

  function audioStatusLabel() {
    if (accentMotion.matches) return "Анимации отключены в настройках системы";
    if (webEdition) return audioBus.hasRecentSource("web") ? "Захват звука вкладки" : "Не подключён (кнопка вверху)";
    if (audioBus.hasRecentSource("wasapi")) return "WASAPI Live (системный звук)";
    if (audioBus.hasRecentSource("spicetify")) return "Анализ трека Spotify";
    if (audioBus.wasapiAvailable) return "WASAPI готов (ожидание)";
    return "Нет сигнала. Для живого звука включите Live Audio в установщике Amethyst.";
  }

  const wallpaperControls = `
    <div class="amethyst-dropzone" data-dropzone tabindex="0" role="button" aria-label="Выбрать или перетащить файл обоев">
      <div class="amethyst-dropzone-preview" data-preview hidden></div>
      <div class="amethyst-dropzone-hint" data-dropzone-hint>
        <strong>Перетащи файл или нажми</strong>
        <span>PNG, JPG, GIF, WebP, MP4, WebM</span>
      </div>
    </div>
    <div class="amethyst-mode-row" data-mode-row hidden>
      <span>Режим файла</span>
      <div class="amethyst-seg" role="radiogroup" aria-label="Режим отображения файла">
        <button type="button" role="radio" data-wallpaper-mode="media">Картинка</button>
        <button type="button" role="radio" data-wallpaper-mode="ascii">ASCII</button>
      </div>
    </div>
    <label class="amethyst-wallpaper-dimming">
      Затемнение
      <input type="range" min="0" max="100" step="1" data-wallpaper-dimming>
      <output data-dimming-value aria-hidden="true"></output>
    </label>
    <label class="amethyst-wallpaper-dimming">
      Размытие фона
      <input type="range" min="0" max="20" step="1" data-wallpaper-blur>
      <output data-blur-value aria-hidden="true"></output>
    </label>
    <p class="amethyst-wallpaper-status" role="status" aria-live="polite"></p>
    <input type="file" accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.bmp,.mp4,.webm" hidden>
    <div class="amethyst-settings-actions">
      <button type="button" data-action="choose">Выбрать файл</button>
      <button type="button" data-action="pause">Пауза</button>
      <button type="button" data-action="remove">Убрать фон</button>
      <button type="button" data-action="cancel" hidden>Отменить конвертацию</button>
    </div>`;

  function bindWallpaperControls(container, signal) {
    const dropzone = container.querySelector("[data-dropzone]");
    const previewBox = container.querySelector("[data-preview]");
    const dropHint = container.querySelector("[data-dropzone-hint]");
    const modeRow = container.querySelector("[data-mode-row]");
    const modeButtons = [...container.querySelectorAll("[data-wallpaper-mode]")];
    const dimming = container.querySelector("[data-wallpaper-dimming]");
    const dimmingValue = container.querySelector("[data-dimming-value]");
    const blurInput = container.querySelector("[data-wallpaper-blur]");
    const blurValue = container.querySelector("[data-blur-value]");
    const file = container.querySelector('input[type="file"]');
    const status = container.querySelector(".amethyst-wallpaper-status");
    const choose = container.querySelector('[data-action="choose"]');
    const pauseBtn = container.querySelector('[data-action="pause"]');
    const remove = container.querySelector('[data-action="remove"]');
    const cancel = container.querySelector('[data-action="cancel"]');
    let lastPreviewUrl = "";

    function showDimming(value) {
      dimmingValue.textContent = `${value}%`;
      dimming.setAttribute("aria-valuetext", `${value}%`);
      const scrim = previewBox?.querySelector(".amethyst-dropzone-scrim");
      if (scrim) scrim.style.opacity = String(value / 100);
    }

    function showBlur(value) {
      if (!blurInput || !blurValue) return;
      blurValue.textContent = value ? `${value} px` : "0";
      blurInput.setAttribute("aria-valuetext", `${value} px`);
      const media = previewBox?.querySelector("img, video");
      if (media) {
        media.style.filter = value ? `blur(${Math.min(10, value * 0.5)}px)` : "";
        media.style.transform = value ? `scale(${(1 + value * 0.008).toFixed(3)})` : "";
      }
    }

    function syncPreview() {
      if (!previewBox || !dropHint) return;
      const showMedia = Boolean(wallpaper && !activeSceneMeta());
      previewBox.hidden = !showMedia;
      dropHint.hidden = showMedia;
      if (!showMedia) {
        if (lastPreviewUrl) {
          previewBox.replaceChildren();
          lastPreviewUrl = "";
        }
        return;
      }
      if (lastPreviewUrl !== wallpaper.url) {
        lastPreviewUrl = wallpaper.url;
        const el = wallpaper.video ? document.createElement("video") : document.createElement("img");
        el.src = wallpaper.url;
        if (wallpaper.video) {
          el.muted = true;
          el.loop = true;
          el.autoplay = true;
          el.playsInline = true;
        } else {
          el.alt = wallpaper.name || "Обои";
        }
        const scrim = document.createElement("div");
        scrim.className = "amethyst-dropzone-scrim";
        scrim.style.opacity = String(settings.dimming / 100);
        if (settings.wallpaperBlur) {
          el.style.filter = `blur(${Math.min(10, settings.wallpaperBlur * 0.5)}px)`;
          el.style.transform = `scale(${(1 + settings.wallpaperBlur * 0.008).toFixed(3)})`;
        }
        previewBox.replaceChildren(el, scrim);
      }
      const vid = previewBox.querySelector("video");
      if (vid) {
        const visible = container.matches(":popover-open, dialog[open]");
        if (settings.paused || !visible) vid.pause();
        else vid.play().catch(() => {});
      }
    }

    container.addEventListener("toggle", (event) => {
      const vid = previewBox?.querySelector("video");
      if (!vid) return;
      if (event.newState === "open" && !settings.paused) vid.play().catch(() => {});
      else vid.pause();
    }, { signal });

    function sync() {
      const sc = activeSceneMeta();
      const hasAny = hasActiveBackground();
      dimming.value = settings.dimming;
      showDimming(settings.dimming);
      if (blurInput) {
        blurInput.value = settings.wallpaperBlur;
        showBlur(settings.wallpaperBlur);
        blurInput.disabled = wallpaperBusy || !hasAny;
      }
      dimming.disabled = remove.disabled = wallpaperBusy || !hasAny;
      choose.disabled = wallpaperBusy;
      if (pauseBtn) {
        const canPause = Boolean(sc || wallpaper?.video || (wallpaper && settings.wallpaperMode === "ascii"));
        pauseBtn.disabled = wallpaperBusy || !canPause;
        pauseBtn.textContent = settings.paused ? "Продолжить" : "Пауза";
        pauseBtn.setAttribute("aria-pressed", String(settings.paused));
      }
      if (modeRow) {
        modeRow.hidden = !wallpaper || Boolean(sc) || !sceneEngine();
        for (const btn of modeButtons) {
          const active = btn.dataset.wallpaperMode === settings.wallpaperMode;
          btn.setAttribute("aria-checked", String(active));
          btn.classList.toggle("is-active", active);
        }
      }
      cancel.hidden = !wallpaperConversion;
      if (wallpaperConversion) {
        const { progress, engine } = wallpaperConversion;
        const action = engine === "gpu" ? "Конвертация на видеокарте" : "Конвертация в WebM";
        status.textContent = progress === null ? "Подготовка видео…" : `${action}… ${progress}%`;
      } else if (sc) {
        status.textContent = `Сцена: ${sc.name}`;
      } else {
        status.textContent = wallpaperBusy ? "Загрузка…" : wallpaperError || wallpaper?.name || "Картинка, GIF, MP4 или WebM";
      }
      syncPreview();
    }

    if (dropzone) {
      dropzone.addEventListener("click", () => { if (!wallpaperBusy) file.click(); });
      dropzone.addEventListener("keydown", (event) => {
        if ((event.key === "Enter" || event.key === " ") && !wallpaperBusy) {
          event.preventDefault();
          file.click();
        }
      });
      dropzone.addEventListener("dragover", (event) => {
        event.preventDefault();
        dropzone.classList.add("is-dragover");
      });
      dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
      dropzone.addEventListener("drop", (event) => {
        event.preventDefault();
        dropzone.classList.remove("is-dragover");
        const dropped = event.dataTransfer?.files?.[0];
        if (dropped) changeWallpaper(dropped);
      });
    }

    for (const btn of modeButtons) {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.wallpaperMode;
        if (!validWallpaperModes.has(mode) || mode === settings.wallpaperMode) return;
        if (saveSettings({ wallpaperMode: mode })) {
          applySettings();
          wallpaperUpdates.dispatchEvent(new Event("change"));
        }
      });
    }

    choose.addEventListener("click", () => file.click());
    file.addEventListener("change", () => {
      const selected = file.files[0];
      file.value = "";
      if (selected) changeWallpaper(selected);
    });
    pauseBtn?.addEventListener("click", () => {
      if (saveSettings({ paused: !settings.paused })) {
        applySettings();
        wallpaperUpdates.dispatchEvent(new Event("change"));
      }
    });
    remove.addEventListener("click", () => {
      if (activeSceneMeta() && !wallpaper) {
        selectScene("");
      } else {
        changeWallpaper(null);
      }
    });
    cancel.addEventListener("click", () => wallpaperConversion?.controller.abort());
    dimming.addEventListener("input", () => {
      const value = Number(dimming.value);
      showDimming(value);
      applyWallpaperDimming(value);
    });
    dimming.addEventListener("change", () => {
      wallpaperError = saveSettings({ dimming: Number(dimming.value) }) ? "" : "Не удалось сохранить затемнение фона.";
      applyWallpaperDimming(settings.dimming);
      wallpaperUpdates.dispatchEvent(new Event("change"));
    });
    blurInput?.addEventListener("input", () => {
      const value = Number(blurInput.value);
      showBlur(value);
      applyWallpaperBlur(value);
    });
    blurInput?.addEventListener("change", () => {
      wallpaperError = saveSettings({ wallpaperBlur: Number(blurInput.value) }) ? "" : "Не удалось сохранить размытие фона.";
      applyWallpaperBlur(settings.wallpaperBlur);
      wallpaperUpdates.dispatchEvent(new Event("change"));
    });
    wallpaperUpdates.addEventListener("change", sync, { signal });
    settingsUpdates.addEventListener("change", sync, { signal });
    sync();
  }

  const autoAccentControl = `
    <label class="amethyst-auto-accent">
      Цвет из фона
      <input type="checkbox" data-auto-accent>
    </label>`;

  function bindAutoAccent(container, status, redraw, signal) {
    const control = container.querySelector("[data-auto-accent]");
    function sync() {
      control.checked = settings.autoAccent;
      redraw();
    }

    control.addEventListener("change", () => {
      if (!saveSettings({ autoAccent: control.checked })) {
        sync();
        status.textContent = "Не удалось сохранить цветовую схему.";
        status.hidden = false;
        return;
      }

      status.hidden = true;
      wallpaperAccent = null;
      pendingAccentSamples = 0;
      if (usesWallpaperAccent() && wallpaperPixels && !activeSceneMeta()) updateWallpaperAccent();
      else refreshAccent(true);
    });
    accentUpdates.addEventListener("change", sync, { signal });
    sync();
  }

  function openSettings() {
    const dialog = document.createElement("dialog");
    dialog.className = "amethyst-settings";
    dialog.setAttribute("aria-labelledby", "amethyst-settings-title");
    dialog.innerHTML = `
      <div class="amethyst-settings-head">
        <h2 id="amethyst-settings-title">Amethyst</h2>
        <span class="amethyst-version-badge">v${AMETHYST_VERSION}</span>
      </div>
      <div class="amethyst-update-banner" data-update-banner hidden>
        <span data-update-text></span>
        <a href="${RELEASES_URL}" target="_blank" rel="noopener">Открыть релиз</a>
      </div>

      <h3>Оформление</h3>
      <label>Цвет акцента <input type="color"></label>
      ${autoAccentControl}
      <label>Окрашивать весь интерфейс <input type="checkbox" data-recolor></label>
      <label>Стеклянные панели (Glassmorphism) <input type="checkbox" data-glass></label>
      <label>Матовые карточки поверх фона <input type="checkbox" data-frosted></label>
      <label>Движение градиента <input type="checkbox" data-motion></label>

      <h3>Производительность и ASCII</h3>
      <div class="amethyst-settings-row">
        <span>Профиль производительности</span>
        <div class="amethyst-seg" role="radiogroup" aria-label="Профиль производительности">
          <button type="button" role="radio" data-perf="quality">Quality</button>
          <button type="button" role="radio" data-perf="balanced">Balanced</button>
          <button type="button" role="radio" data-perf="lite">Lite</button>
        </div>
      </div>
      <label>Пауза анимации фона <input type="checkbox" data-paused></label>
      <label>Спокойный центр (контур за текстом) <input type="checkbox" data-calm></label>

      <h3>Аудио и эквалайзер</h3>
      <label>Реакция сцен на музыку <input type="checkbox" data-audio-reactive></label>
      <label class="amethyst-range-row">
        Чувствительность
        <input type="range" min="50" max="250" step="10" data-eq-gain>
        <output data-eq-gain-out></output>
      </label>
      <label class="amethyst-range-row">
        Задержка тишины
        <input type="range" min="0" max="30" step="1" data-eq-hold>
        <output data-eq-hold-out></output>
      </label>
      <p class="amethyst-audio-source" data-audio-source></p>

      <h3>Фон</h3>
      <p data-settings-status role="status" hidden></p>
      ${wallpaperControls}

      <h3>Обновления</h3>
      <label>Проверять новые версии Amethyst <input type="checkbox" data-check-updates></label>
      <p class="amethyst-shortcuts-hint">Хоткеи: Ctrl+Alt+W (фон и сцены) · Ctrl+Alt+P (палитра) · Alt+Shift+P (пауза)</p>
      <div class="amethyst-settings-actions">
        <button type="button" data-action="close">Готово</button>
      </div>`;

    const accent = dialog.querySelector('input[type="color"]');
    const recolor = dialog.querySelector("[data-recolor]");
    const glass = dialog.querySelector("[data-glass]");
    const frosted = dialog.querySelector("[data-frosted]");
    const motion = dialog.querySelector("[data-motion]");
    const perfButtons = [...dialog.querySelectorAll("[data-perf]")];
    const paused = dialog.querySelector("[data-paused]");
    const calm = dialog.querySelector("[data-calm]");
    const audioReactive = dialog.querySelector("[data-audio-reactive]");
    const eqGain = dialog.querySelector("[data-eq-gain]");
    const eqGainOut = dialog.querySelector("[data-eq-gain-out]");
    const eqHold = dialog.querySelector("[data-eq-hold]");
    const eqHoldOut = dialog.querySelector("[data-eq-hold-out]");
    const audioSource = dialog.querySelector("[data-audio-source]");
    const checkUpdates = dialog.querySelector("[data-check-updates]");
    const updateBanner = dialog.querySelector("[data-update-banner]");
    const updateText = dialog.querySelector("[data-update-text]");
    const status = dialog.querySelector("[data-settings-status]");
    const done = dialog.querySelector('[data-action="close"]');
    const subscriptions = new AbortController();
    bindWallpaperControls(dialog, subscriptions.signal);

    function syncControls() {
      accent.value = usesWallpaperAccent() ? displayedAccent() || currentAccent() : settings.accent;
      accent.disabled = usesWallpaperAccent();
      recolor.checked = settings.recolor;
      glass.checked = settings.glassPanels;
      frosted.checked = settings.frostedCards;
      motion.checked = settings.motion;
      motion.disabled = hasActiveBackground();
      for (const btn of perfButtons) {
        const active = btn.dataset.perf === settings.perfProfile;
        btn.setAttribute("aria-checked", String(active));
        btn.classList.toggle("is-active", active);
      }
      paused.checked = settings.paused;
      calm.checked = settings.calmMode;
      audioReactive.checked = settings.audioReactive;
      eqGain.value = settings.eqGain;
      eqGainOut.textContent = `${(settings.eqGain / 100).toFixed(1)}×`;
      eqHold.value = settings.eqHoldSec;
      eqHoldOut.textContent = `${settings.eqHoldSec} с`;
      audioSource.textContent = `Источник звука: ${audioStatusLabel()}`;
      checkUpdates.checked = settings.checkUpdates;
      if (availableUpdate) {
        updateBanner.hidden = false;
        updateText.textContent = `Доступна версия v${availableUpdate.version}${availableUpdate.notes ? ` — ${availableUpdate.notes}` : ""}`;
      } else {
        updateBanner.hidden = true;
      }
    }

    wallpaperUpdates.addEventListener("change", syncControls, { signal: subscriptions.signal });
    settingsUpdates.addEventListener("change", syncControls, { signal: subscriptions.signal });
    audioUpdates.addEventListener("change", () => {
      audioSource.textContent = `Источник звука: ${audioStatusLabel()}`;
    }, { signal: subscriptions.signal });
    bindAutoAccent(dialog, status, syncControls, subscriptions.signal);

    function save(changes) {
      if (!saveSettings(changes)) {
        syncControls();
        if (!usesWallpaperAccent()) refreshAccent();
        status.textContent = "Spotify не смог сохранить настройки.";
        status.hidden = false;
        return;
      }
      status.hidden = true;
      applySettings();
      syncControls();
    }

    accent.addEventListener("input", () => applyAccent(accent.value));
    accent.addEventListener("change", () => save({ accent: accent.value }));
    recolor.addEventListener("change", () => save({ recolor: recolor.checked }));
    glass.addEventListener("change", () => save({ glassPanels: glass.checked }));
    frosted.addEventListener("change", () => save({ frostedCards: frosted.checked }));
    motion.addEventListener("change", () => save({ motion: motion.checked }));
    for (const btn of perfButtons) {
      btn.addEventListener("click", () => save({ perfProfile: btn.dataset.perf }));
    }
    paused.addEventListener("change", () => save({ paused: paused.checked }));
    calm.addEventListener("change", () => {
      save({ calmMode: calm.checked });
      if (usesAsciiCanvas()) renderAsciiFrame();
    });
    audioReactive.addEventListener("change", () => save({ audioReactive: audioReactive.checked }));
    eqGain.addEventListener("input", () => {
      const v = Number(eqGain.value);
      eqGainOut.textContent = `${(v / 100).toFixed(1)}×`;
      settings.eqGain = v;
    });
    eqGain.addEventListener("change", () => save({ eqGain: Number(eqGain.value) }));
    eqHold.addEventListener("input", () => {
      const v = Number(eqHold.value);
      eqHoldOut.textContent = `${v} с`;
      settings.eqHoldSec = v;
    });
    eqHold.addEventListener("change", () => save({ eqHoldSec: Number(eqHold.value) }));
    checkUpdates.addEventListener("change", () => {
      save({ checkUpdates: checkUpdates.checked });
      if (checkUpdates.checked) checkForAmethystUpdate(true);
    });

    done.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      subscriptions.abort();
      if (!usesWallpaperAccent()) refreshAccent();
      dialog.remove();
    }, { once: true });

    syncControls();
    document.body.append(dialog);
    dialog.showModal();
  }

  function accentToHsv(accent, fallbackHue) {
    return rgbToHsv(...accentChannels(accent), fallbackHue);
  }

  function rgbToHsv(red, green, blue, fallbackHue) {
    const brightest = Math.max(red, green, blue);
    const delta = brightest - Math.min(red, green, blue);
    let hue = fallbackHue;
    if (delta) {
      if (brightest === red) hue = (green - blue) / delta;
      else if (brightest === green) hue = 2 + (blue - red) / delta;
      else hue = 4 + (red - green) / delta;
      hue = (hue * 60 + 360) % 360;
    }
    return { hue, saturation: brightest ? delta / brightest : 0, value: brightest / 255 };
  }

  function hsvToAccent({ hue, saturation, value }) {
    const channel = (offset) => {
      const position = (offset + hue / 60) % 6;
      const color = value * (1 - saturation * Math.max(0, Math.min(position, 4 - position, 1)));
      return Math.round(color * 255).toString(16).padStart(2, "0");
    };
    return `#${channel(5)}${channel(3)}${channel(1)}`;
  }

  const toolbarPopovers = {};

  function createToolbarPopover(id, title, buttonLabel, width = 300) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `amethyst-toolbar-button ${id}-button`;
    button.title = buttonLabel;
    button.setAttribute("aria-label", buttonLabel);
    button.setAttribute("popovertarget", id);

    const panel = document.createElement("div");
    panel.id = id;
    panel.className = `amethyst-toolbar-popover ${id}`;
    panel.setAttribute("popover", "auto");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", title);
    document.body.append(panel);

    function positionPanel() {
      const bounds = button.getBoundingClientRect();
      panel.style.left = `${Math.max(12, Math.min(bounds.left, window.innerWidth - width - 12))}px`;
      panel.style.setProperty("--amethyst-popover-top", `${bounds.bottom + 8}px`);
    }

    panel.addEventListener("beforetoggle", (event) => {
      if (event.newState === "open") positionPanel();
    });
    window.addEventListener("resize", () => {
      if (panel.matches(":popover-open")) positionPanel();
    });
    toolbarPopovers[id] = { button, panel };
    return { button, panel };
  }

  function bindPresetControls(palette, onApply) {
    const form = palette.querySelector(".amethyst-preset-form");
    const nameInput = form.querySelector("input");
    const saveButton = form.querySelector("button");
    const shuffleButton = palette.querySelector('[data-action="shuffle-preset"]');
    const list = palette.querySelector(".amethyst-preset-list");
    const status = palette.querySelector(".amethyst-preset-status");

    function showStatus(message) {
      status.textContent = message;
      status.hidden = !message;
    }

    function syncButtons() {
      saveButton.disabled = wallpaperBusy;
      if (shuffleButton) shuffleButton.disabled = wallpaperBusy || list.children.length < 2;
      for (const button of list.querySelectorAll("button")) button.disabled = wallpaperBusy;
    }

    async function runAction(action, success, failure) {
      if (wallpaperBusy) return;
      wallpaperBusy = true;
      wallpaperUpdates.dispatchEvent(new Event("change"));
      showStatus("");
      try {
        await action();
        showStatus(success);
      } catch (error) {
        showStatus(error?.name === "ConstraintError" ? "Пресет с таким именем уже есть." : failure);
        console.warn("Amethyst: preset action failed", error);
      } finally {
        wallpaperBusy = false;
        wallpaperUpdates.dispatchEvent(new Event("change"));
      }
    }

    async function renderList() {
      const presets = (await readPresets()).sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
      list.replaceChildren(...presets.map(({ id, name, color, favorite, appearance }) => {
        const row = document.createElement("li");
        const apply = document.createElement("button");
        apply.type = "button";
        apply.className = "amethyst-preset-apply";
        apply.title = name;
        const swatch = document.createElement("span");
        swatch.className = "amethyst-preset-swatch";
        swatch.style.backgroundColor = color || appearance?.accent || "#c5a3f6";
        swatch.setAttribute("aria-hidden", "true");
        const label = document.createElement("span");
        label.textContent = name;
        apply.append(swatch, label);
        apply.addEventListener("click", () => runAction(async () => {
          await applyPreset(id);
          onApply();
        }, `Применён «${name}».`, "Не удалось применить пресет."));

        const fav = document.createElement("button");
        fav.type = "button";
        fav.className = "amethyst-preset-fav";
        fav.textContent = favorite ? "★" : "☆";
        fav.setAttribute("aria-pressed", String(Boolean(favorite)));
        fav.setAttribute("aria-label", favorite ? `Убрать «${name}» из избранного` : `Добавить «${name}» в избранное`);
        fav.title = fav.getAttribute("aria-label");
        fav.addEventListener("click", () => runAction(async () => {
          await togglePresetFavorite(id);
          await renderList();
        }, "", "Не удалось обновить избранное."));

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "amethyst-preset-remove";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Удалить пресет «${name}»`);
        remove.title = remove.getAttribute("aria-label");
        remove.addEventListener("click", () => runAction(async () => {
          await deletePreset(id);
          await renderList();
          nameInput.focus();
        }, `Удалён «${name}».`, "Не удалось удалить пресет."));
        row.append(apply, fav, remove);
        return row;
      }));
      list.hidden = presets.length === 0;
      syncButtons();
    }

    shuffleButton?.addEventListener("click", () => runAction(async () => {
      const presets = await readPresets();
      const pool = presets.filter((p) => p.id !== settings.wallpaperPreset);
      if (!pool.length) return;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      await applyPreset(pick.id);
      onApply();
      showStatus(`Случайный пресет: «${pick.name}».`);
    }, "", "Не удалось применить случайный пресет."));

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        showStatus("Введи название пресета.");
        return;
      }
      runAction(async () => {
        await savePreset(name);
        nameInput.value = "";
        await renderList();
      }, `Сохранён «${name}».`, "Не удалось сохранить пресет.");
    });
    wallpaperUpdates.addEventListener("change", syncButtons);
    syncButtons();
    renderList().catch(() => showStatus("Не удалось загрузить пресеты."));
  }

  function createPaletteButton() {
    const { button, panel: palette } = createToolbarPopover("amethyst-palette", "Цветовая схема", "Цветовая схема Amethyst (Ctrl+Alt+P)", 300);
    palette.innerHTML = `
      <div class="amethyst-palette-header">
        <h2>Цветовая схема</h2>
        <div class="amethyst-palette-head-tools">
          <button type="button" class="amethyst-icon-btn" data-action="open-settings" title="Все настройки Amethyst" aria-label="Все настройки Amethyst">⚙</button>
          <input type="color" aria-label="Точный цвет" title="Точный цвет">
        </div>
      </div>
      <div class="amethyst-palette-field" aria-hidden="true"><span></span></div>
      <input class="amethyst-palette-hue" type="range" min="0" max="360" step="1" aria-label="Оттенок">
      <div class="amethyst-swatch-row" data-swatches hidden aria-label="Оттенки с обоев"></div>
      ${autoAccentControl}
      <label class="amethyst-inline-toggle">
        Окрашивать интерфейс
        <input type="checkbox" data-recolor>
      </label>
      <label class="amethyst-inline-toggle">
        Стеклянные панели
        <input type="checkbox" data-glass>
      </label>
      <label class="amethyst-inline-toggle">
        Матовые карточки
        <input type="checkbox" data-frosted>
      </label>
      <label class="amethyst-palette-brightness">
        Яркость интерфейса
        <output data-interface-brightness-value aria-hidden="true"></output>
        <input type="range" min="0" max="100" step="1" data-interface-brightness>
      </label>
      <p class="amethyst-palette-status" role="status" hidden></p>
      <section class="amethyst-presets" aria-labelledby="amethyst-presets-title">
        <div class="amethyst-presets-head">
          <h3 id="amethyst-presets-title">Пресеты</h3>
          <button type="button" class="amethyst-mini-btn" data-action="shuffle-preset" title="Случайный пресет">Случайный</button>
        </div>
        <ul class="amethyst-preset-list" hidden></ul>
        <form class="amethyst-preset-form">
          <input type="text" maxlength="48" placeholder="Название" aria-label="Название пресета" autocomplete="off" required>
          <button type="submit">Сохранить</button>
        </form>
        <p class="amethyst-preset-status" role="status" hidden></p>
      </section>`;

    const field = palette.querySelector(".amethyst-palette-field");
    const marker = field.firstElementChild;
    const hueInput = palette.querySelector(".amethyst-palette-hue");
    const colorInput = palette.querySelector('input[type="color"]');
    const swatchesRow = palette.querySelector("[data-swatches]");
    const recolorInput = palette.querySelector("[data-recolor]");
    const glassInput = palette.querySelector("[data-glass]");
    const frostedInput = palette.querySelector("[data-frosted]");
    const settingsBtn = palette.querySelector('[data-action="open-settings"]');
    const brightnessInput = palette.querySelector("[data-interface-brightness]");
    const brightnessValue = palette.querySelector("[data-interface-brightness-value]");
    const status = palette.querySelector(".amethyst-palette-status");
    let accent = settings.accent;
    let brightness = settings.brightness;
    let hsv = accentToHsv(accent, 270);

    function renderSwatches() {
      const colors = activeSceneMeta() ? [] : wallpaperPalette;
      swatchesRow.hidden = colors.length === 0;
      if (!colors.length) {
        swatchesRow.replaceChildren();
        return;
      }
      const activeColor = (displayedAccent() || accent).toLowerCase();
      swatchesRow.replaceChildren(...colors.map((hex) => {
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "amethyst-swatch";
        sw.style.backgroundColor = hex;
        sw.title = `Выбрать ${hex}`;
        sw.setAttribute("aria-label", `Выбрать оттенок ${hex}`);
        sw.setAttribute("aria-pressed", String(hex.toLowerCase() === activeColor && !settings.autoAccent));
        sw.addEventListener("click", () => {
          accent = hex;
          hsv = accentToHsv(accent, hsv.hue);
          if (saveSettings({ accent, autoAccent: false })) {
            wallpaperAccent = null;
            refreshAccent(true);
            renderColor();
            renderSwatches();
          }
        });
        return sw;
      }));
    }

    function renderColor() {
      const automatic = usesWallpaperAccent();
      const shownAccent = automatic ? displayedAccent() || currentAccent() : accent;
      const shownHsv = automatic ? accentToHsv(shownAccent, hsv.hue) : hsv;
      palette.style.setProperty("--amethyst-picker-hue", shownHsv.hue);
      marker.style.left = `${shownHsv.saturation * 100}%`;
      marker.style.top = `${(1 - shownHsv.value) * 100}%`;
      hueInput.value = shownHsv.hue;
      if (colorInput.value !== shownAccent) colorInput.value = shownAccent;
      hueInput.disabled = colorInput.disabled = automatic;
      field.inert = automatic;
      recolorInput.checked = settings.recolor;
      glassInput.checked = settings.glassPanels;
      frostedInput.checked = settings.frostedCards;
      renderSwatches();
    }

    function previewManualColor() {
      applyAccent(accent);
      renderColor();
    }

    function renderBrightness() {
      brightnessInput.value = brightness;
      brightnessInput.setAttribute("aria-valuetext", `${brightness}%`);
      brightnessValue.textContent = `${brightness}%`;
      applyInterfaceBrightness(brightness);
    }

    function restorePalette() {
      accent = settings.accent;
      brightness = settings.brightness;
      hsv = accentToHsv(accent, hsv.hue);
      if (!usesWallpaperAccent()) refreshAccent();
      renderColor();
      renderBrightness();
    }

    function commitPalette() {
      if (accent === settings.accent && brightness === settings.brightness) return;
      if (saveSettings({ accent, brightness })) {
        status.hidden = true;
        if (usesAsciiCanvas()) renderAsciiFrame();
        return;
      }
      restorePalette();
      status.textContent = "Не удалось сохранить цветовую схему.";
      status.hidden = false;
    }

    function pickColor(event) {
      const bounds = field.getBoundingClientRect();
      const clamp = (amount) => Math.min(1, Math.max(0, amount));
      hsv.saturation = clamp((event.clientX - bounds.left) / bounds.width);
      hsv.value = 1 - clamp((event.clientY - bounds.top) / bounds.height);
      accent = hsvToAccent(hsv);
      previewManualColor();
    }

    settingsBtn.addEventListener("click", () => {
      palette.hidePopover?.();
      openSettings();
    });
    recolorInput.addEventListener("change", () => {
      if (saveSettings({ recolor: recolorInput.checked })) applySettings();
    });
    glassInput.addEventListener("change", () => {
      if (saveSettings({ glassPanels: glassInput.checked })) applySettings();
    });
    frostedInput.addEventListener("change", () => {
      if (saveSettings({ frostedCards: frostedInput.checked })) applySettings();
    });
    field.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      field.setPointerCapture(event.pointerId);
      pickColor(event);
    });
    field.addEventListener("pointermove", (event) => {
      if (field.hasPointerCapture(event.pointerId)) pickColor(event);
    });
    field.addEventListener("lostpointercapture", commitPalette);
    hueInput.addEventListener("input", () => {
      hsv.hue = Number(hueInput.value);
      accent = hsvToAccent(hsv);
      previewManualColor();
    });
    hueInput.addEventListener("change", commitPalette);
    colorInput.addEventListener("input", () => {
      accent = colorInput.value;
      hsv = accentToHsv(accent, hsv.hue);
      previewManualColor();
    });
    colorInput.addEventListener("change", commitPalette);
    brightnessInput.addEventListener("input", () => {
      brightness = Number(brightnessInput.value);
      renderBrightness();
    });
    brightnessInput.addEventListener("change", commitPalette);
    bindAutoAccent(palette, status, renderColor);
    bindPresetControls(palette, restorePalette);
    settingsUpdates.addEventListener("change", renderColor);

    palette.addEventListener("beforetoggle", (event) => {
      if (event.newState === "open") {
        status.hidden = true;
        restorePalette();
      } else {
        commitPalette();
      }
    });
    return button;
  }

  function createWallpaperButton() {
    const { button, panel } = createToolbarPopover("amethyst-wallpaper", "Фон и сцены Spotify", "Фон и живые сцены (Ctrl+Alt+W)", 352);
    const engine = sceneEngine();
    const hasScenes = Boolean(engine?.list?.length);
    const audioCount = hasScenes ? engine.list.filter((sc) => sc.audio).length : 0;
    const visualCount = hasScenes ? engine.list.length - audioCount : 0;
    const glyphOptions = (engine?.glyphs || [["ascii", "ASCII"]]).map(([v, label]) => `<option value="${v}">${label}</option>`).join("");
    const scaleOptions = (engine?.scales || [["normal", "Обычная"]]).map(([v, label]) => `<option value="${v}">${label}</option>`).join("");

    panel.innerHTML = `
      <div class="amethyst-wallpaper-head">
        <h2>Фон Spotify</h2>
        ${hasScenes ? `
        <div class="amethyst-seg amethyst-tabs" role="tablist" aria-label="Тип фона">
          <button type="button" role="tab" data-tab="file" aria-selected="true" class="is-active">Свой фон</button>
          <button type="button" role="tab" data-tab="scenes" aria-selected="false">Сцены (${engine.list.length})</button>
        </div>` : ""}
      </div>
      <div class="amethyst-tab-pane" data-pane="file">
        ${wallpaperControls}
      </div>
      ${hasScenes ? `
      <div class="amethyst-tab-pane" data-pane="scenes" hidden>
        <div class="amethyst-scene-toolbar">
          <input type="search" class="amethyst-scene-search" placeholder="Поиск сцен…" aria-label="Поиск сцен" spellcheck="false">
          <button type="button" class="amethyst-mini-btn" data-action="shuffle-scene" title="Случайная сцена">🎲</button>
          <button type="button" class="amethyst-mini-btn" data-action="pause-scene" title="Пауза (Alt+Shift+P)">⏸</button>
          <button type="button" class="amethyst-mini-btn" data-action="clear-scene" title="Выключить сцену">Выкл</button>
        </div>
        <div class="amethyst-scene-filters" role="group" aria-label="Фильтр сцен">
          <button type="button" data-filter="scenes" aria-pressed="true" title="Спокойные фоны без реакции на музыку">Сцены (${visualCount})</button>
          <button type="button" data-filter="audio" aria-pressed="false" title="Фоны с реакцией на музыку">Аудио ♪ (${audioCount})</button>
          <button type="button" data-filter="all" aria-pressed="false">Все (${engine.list.length})</button>
          <button type="button" data-filter="favorites" aria-pressed="false" title="Избранные сцены">★</button>
        </div>
        <div class="amethyst-scene-grid" data-scene-grid></div>
        <p class="amethyst-scene-empty" data-scene-empty hidden>Сцены не найдены</p>
        <div class="amethyst-ascii-options">
          <label>Символы <select data-glyphs>${glyphOptions}</select></label>
          <label>Сетка <select data-grid-scale>${scaleOptions}</select></label>
          <label class="amethyst-ascii-intensity">
            Яркость символов
            <input type="range" min="20" max="100" step="5" data-scene-intensity>
            <output data-scene-intensity-out></output>
          </label>
          <label class="amethyst-inline-toggle">
            Спокойный центр
            <input type="checkbox" data-calm-mode>
          </label>
          <label class="amethyst-inline-toggle">
            Матовые карточки
            <input type="checkbox" data-frosted-scene>
          </label>
          <p class="amethyst-audio-source" data-scene-audio-status></p>
        </div>
      </div>` : ""}`;

    bindWallpaperControls(panel);

    if (hasScenes) {
      const tabs = [...panel.querySelectorAll("[data-tab]")];
      const panes = [...panel.querySelectorAll("[data-pane]")];
      const searchInput = panel.querySelector(".amethyst-scene-search");
      const filterButtons = [...panel.querySelectorAll("[data-filter]")];
      const grid = panel.querySelector("[data-scene-grid]");
      const emptyMsg = panel.querySelector("[data-scene-empty]");
      const shuffleBtn = panel.querySelector('[data-action="shuffle-scene"]');
      const pauseBtn = panel.querySelector('[data-action="pause-scene"]');
      const clearBtn = panel.querySelector('[data-action="clear-scene"]');
      const glyphsSelect = panel.querySelector("[data-glyphs]");
      const scaleSelect = panel.querySelector("[data-grid-scale]");
      const intensityInput = panel.querySelector("[data-scene-intensity]");
      const intensityOut = panel.querySelector("[data-scene-intensity-out]");
      const calmBox = panel.querySelector("[data-calm-mode]");
      const frostedSceneBox = panel.querySelector("[data-frosted-scene]");
      const sceneAudioStatus = panel.querySelector("[data-scene-audio-status]");

      let currentTab = settings.scene ? "scenes" : "file";
      let currentFilter = activeSceneMeta()?.audio ? "audio" : "scenes";
      for (const b of filterButtons) b.setAttribute("aria-pressed", String(b.dataset.filter === currentFilter));
      let panelOpen = false;
      let previewRaf = 0;

      function stopPreviews() {
        cancelAnimationFrame(previewRaf);
        previewRaf = 0;
      }

      // Draw first visible batch immediately, rest in rAF batches so previews are never blank.
      function renderScenePreviews(force = false) {
        stopPreviews();
        if (!panelOpen || currentTab !== "scenes") return;
        const previewKey = `${settings.glyphs}|${currentAccent()}`;
        const cards = [...grid.querySelectorAll(".amethyst-scene-card:not([hidden])")];
        const queue = [];
        for (const card of cards) {
          const cv = card.querySelector("canvas");
          if (!cv || (!force && cv.dataset.previewKey === previewKey)) continue;
          queue.push([cv, card.dataset.scene]);
        }
        if (!queue.length) return;
        let idx = 0;
        const drawBatch = (limit) => {
          for (let batch = 0; batch < limit && idx < queue.length; batch++, idx++) {
            const [cv, id] = queue[idx];
            const ctx = cv.getContext("2d");
            if (!ctx) continue;
            const scMeta = engine.byId[id];
            const isAud = Boolean(scMeta?.audio);
            engine.draw(ctx, cv.width, cv.height, id, 1.8, {
              preview: true,
              ambient: !isAud,
              strength: 1,
              energy: isAud ? 0.65 : 0,
              glyphs: settings.glyphs,
              accent: currentAccent(),
              audioBands: isAud ? audioBus.bands24 : null,
              eqLive: false,
            });
            cv.dataset.previewKey = previewKey;
          }
        };
        drawBatch(6);
        if (idx >= queue.length) return;
        const step = () => {
          previewRaf = 0;
          if (!panelOpen || currentTab !== "scenes" || document.hidden) return;
          drawBatch(6);
          if (idx < queue.length) previewRaf = requestAnimationFrame(step);
        };
        previewRaf = requestAnimationFrame(step);
      }

      function setTab(tab) {
        currentTab = tab;
        for (const t of tabs) {
          const active = t.dataset.tab === tab;
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", String(active));
        }
        for (const p of panes) p.hidden = p.dataset.pane !== tab;
        if (tab === "scenes") renderScenePreviews(false);
        else stopPreviews();
      }

      function toggleFavorite(id) {
        const next = settings.favorites.includes(id)
          ? settings.favorites.filter((x) => x !== id)
          : [...settings.favorites, id];
        if (saveSettings({ favorites: next })) {
          syncSceneCards();
          applySceneFilter();
        }
      }

      for (const sc of engine.list) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "amethyst-scene-card";
        card.dataset.scene = sc.id;
        card.setAttribute("aria-pressed", String(settings.scene === sc.id));

        const fav = document.createElement("span");
        fav.className = "amethyst-scene-fav";
        fav.setAttribute("role", "button");
        fav.tabIndex = 0;
        fav.dataset.fav = sc.id;
        fav.textContent = "☆";
        fav.addEventListener("click", (event) => {
          event.stopPropagation();
          event.preventDefault();
          toggleFavorite(sc.id);
        });
        fav.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.stopPropagation();
            event.preventDefault();
            toggleFavorite(sc.id);
          }
        });

        const preview = document.createElement("canvas");
        preview.width = 144;
        preview.height = 84;
        preview.setAttribute("aria-hidden", "true");

        const label = document.createElement("span");
        label.className = "amethyst-scene-name";
        label.textContent = sc.name;

        if (sc.audio) {
          const badge = document.createElement("span");
          badge.className = "amethyst-scene-badge";
          badge.setAttribute("aria-hidden", "true");
          badge.textContent = "♪";
          badge.title = "Реагирует на музыку";
          card.append(badge, fav, preview, label);
        } else {
          card.append(fav, preview, label);
        }
        card.addEventListener("click", () => selectScene(sc.id));
        grid.append(card);
      }

      function syncSceneAudioStatus() {
        if (!sceneAudioStatus) return;
        const activeSc = activeSceneMeta();
        if (currentFilter !== "audio" && activeSc && !activeSc.audio) {
          sceneAudioStatus.textContent = "Режим: спокойный (без музыки · низкая нагрузка CPU)";
        } else {
          const suffix = settings.paused ? " · Фон на паузе" : !settings.audioReactive ? " · Реакция сцен выключена" : "";
          sceneAudioStatus.textContent = `Звук: ${audioStatusLabel()}${suffix}`;
        }
      }

      function syncSceneCards() {
        const favSet = new Set(settings.favorites);
        for (const card of grid.querySelectorAll(".amethyst-scene-card")) {
          const id = card.dataset.scene;
          card.setAttribute("aria-pressed", String(settings.scene === id));
          const fav = card.querySelector(".amethyst-scene-fav");
          if (fav) {
            const on = favSet.has(id);
            fav.textContent = on ? "★" : "☆";
            fav.setAttribute("aria-pressed", String(on));
            fav.title = on ? "Убрать из избранного" : "В избранное";
          }
        }
        glyphsSelect.value = settings.glyphs;
        scaleSelect.value = settings.gridScale;
        intensityInput.value = settings.sceneIntensity;
        intensityOut.textContent = `${settings.sceneIntensity}%`;
        calmBox.checked = settings.calmMode;
        if (frostedSceneBox) frostedSceneBox.checked = settings.frostedCards;
        syncSceneAudioStatus();
        pauseBtn.textContent = settings.paused ? "▶" : "⏸";
        pauseBtn.setAttribute("aria-pressed", String(settings.paused));
        clearBtn.disabled = !settings.scene;
      }

      function applySceneFilter() {
        const q = searchInput.value.trim().toLowerCase();
        const terms = q ? q.split(/\s+/).filter(Boolean) : [];
        const favSet = new Set(settings.favorites);
        let visible = 0;
        for (const card of grid.querySelectorAll(".amethyst-scene-card")) {
          const sc = engine.byId[card.dataset.scene];
          const fOk =
            currentFilter === "all" ||
            (currentFilter === "favorites" && favSet.has(sc.id)) ||
            (currentFilter === "audio" && Boolean(sc.audio)) ||
            (currentFilter === "scenes" && !sc.audio);
          const hay = `${sc.name} ${sc.id} ${sc.category} ${sc.tags}`.toLowerCase();
          const qOk = !terms.length || terms.every((w) => hay.includes(w));
          const show = fOk && qOk;
          card.hidden = !show;
          if (show) visible++;
        }
        emptyMsg.hidden = visible > 0;
        emptyMsg.textContent = currentFilter === "favorites" && !q
          ? "Пока нет избранных сцен — нажми ☆ на карточке"
          : "Сцены не найдены";
        grid.scrollTop = 0;
        renderScenePreviews(false);
      }

      for (const tab of tabs) {
        tab.addEventListener("click", () => setTab(tab.dataset.tab));
      }
      for (const btn of filterButtons) {
        btn.addEventListener("click", () => {
          currentFilter = btn.dataset.filter;
          syncSceneAudioStatus();
          for (const b of filterButtons) b.setAttribute("aria-pressed", String(b === btn));
          applySceneFilter();
        });
      }
      searchInput.addEventListener("input", applySceneFilter);
      searchInput.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") event.stopPropagation();
        if (event.key === "ArrowDown") {
          event.preventDefault();
          grid.querySelector(".amethyst-scene-card:not([hidden])")?.focus();
        }
      });
      grid.addEventListener("keydown", (event) => {
        const cards = [...grid.querySelectorAll(".amethyst-scene-card:not([hidden])")];
        const idx = cards.indexOf(event.target.closest(".amethyst-scene-card"));
        if (idx < 0) return;
        let next = idx;
        if (event.key === "ArrowRight") next = Math.min(cards.length - 1, idx + 1);
        else if (event.key === "ArrowLeft") next = Math.max(0, idx - 1);
        else if (event.key === "ArrowDown") next = Math.min(cards.length - 1, idx + 2);
        else if (event.key === "ArrowUp") {
          if (idx < 2) {
            event.preventDefault();
            searchInput.focus();
            return;
          }
          next = idx - 2;
        } else return;
        event.preventDefault();
        cards[next].focus();
        cards[next].scrollIntoView({ block: "nearest" });
        selectScene(cards[next].dataset.scene);
      });

      shuffleBtn.addEventListener("click", () => {
        const pool = [...grid.querySelectorAll(".amethyst-scene-card:not([hidden])")]
          .map((c) => c.dataset.scene)
          .filter((id) => id !== settings.scene);
        if (!pool.length) return;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        selectScene(pick);
        grid.querySelector(`[data-scene="${pick}"]`)?.scrollIntoView({ block: "nearest" });
      });
      pauseBtn.addEventListener("click", () => {
        if (saveSettings({ paused: !settings.paused })) applySettings();
      });
      clearBtn.addEventListener("click", () => selectScene(""));
      glyphsSelect.addEventListener("change", () => {
        if (saveSettings({ glyphs: glyphsSelect.value })) {
          renderAsciiFrame();
          renderScenePreviews(true);
        }
      });
      scaleSelect.addEventListener("change", () => {
        if (saveSettings({ gridScale: scaleSelect.value })) renderAsciiFrame();
      });
      intensityInput.addEventListener("input", () => {
        const v = Number(intensityInput.value);
        intensityOut.textContent = `${v}%`;
        settings.sceneIntensity = v;
        renderAsciiFrame();
      });
      intensityInput.addEventListener("change", () => saveSettings({ sceneIntensity: Number(intensityInput.value) }));
      calmBox.addEventListener("change", () => {
        if (saveSettings({ calmMode: calmBox.checked })) renderAsciiFrame();
      });
      frostedSceneBox?.addEventListener("change", () => {
        if (saveSettings({ frostedCards: frostedSceneBox.checked })) applySettings();
      });

      wallpaperUpdates.addEventListener("change", syncSceneCards);
      settingsUpdates.addEventListener("change", syncSceneCards);
      audioUpdates.addEventListener("change", () => { if (panelOpen) syncSceneAudioStatus(); });
      panel.addEventListener("beforetoggle", (event) => {
        if (event.newState === "open") {
          panelOpen = true;
          syncSceneCards();
          setTab(settings.scene ? "scenes" : currentTab);
          if (currentTab === "scenes") renderScenePreviews(false);
        } else {
          panelOpen = false;
          stopPreviews();
        }
      });
      panel.addEventListener("toggle", (event) => {
        if (event.newState === "open") {
          panelOpen = true;
          if (currentTab === "scenes") renderScenePreviews(false);
        } else {
          panelOpen = false;
          stopPreviews();
        }
      });
      syncSceneCards();
      applySceneFilter();
    }
    return button;
  }

  // Global keyboard shortcuts (never intercept text editing fields)
  document.addEventListener("keydown", (event) => {
    const target = event.target;
    const isEditable = target && (
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable
    );
    if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && event.code === "KeyW") {
      event.preventDefault();
      toolbarPopovers["amethyst-wallpaper"]?.panel?.togglePopover?.();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && event.code === "KeyP") {
      event.preventDefault();
      toolbarPopovers["amethyst-palette"]?.panel?.togglePopover?.();
      return;
    }
    if (!isEditable && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === "KeyP") {
      event.preventDefault();
      if (saveSettings({ paused: !settings.paused })) {
        applySettings();
        wallpaperUpdates.dispatchEvent(new Event("change"));
      }
    }
  });

  // QAdBlock control panel (the blocker itself is qadblock.js, bundled before this file by install.ps1).
  // The panel re-renders on open and on the blocker's "change" events; nothing polls.
  function createAdblockButton() {
    const blocker = window.qadblock;
    if (!blocker || webEdition) return null;
    const { button, panel } = createToolbarPopover("amethyst-adblock", "Блокировка рекламы", "Блокировка рекламы (QAdBlock)", 300);
    const layerInfo = {
      endpoint: ["Отключить сервер рекламы", "ядро не может загрузить рекламные блоки"],
      slots: ["Очищать рекламные слоты", "реклама, попавшая в слот, удаляется сразу"],
      skip: ["Пропускать рекламные треки", "если реклама всё же дошла до плеера"],
      css: ["Скрывать рекламные блоки", "баннеры и карточки в интерфейсе"],
    };
    panel.innerHTML = `
      <div class="amethyst-palette-header">
        <h2>Блокировка рекламы</h2>
        <span class="amethyst-adblock-version"></span>
      </div>
      <p class="amethyst-adblock-state" data-state role="status"></p>
      <label class="amethyst-inline-toggle">
        Блокировать рекламу
        <input type="checkbox" data-ab-enabled>
      </label>
      <fieldset class="amethyst-adblock-layers">
        <legend>Уровни защиты</legend>
        ${blocker.layers.map((key) => `
          <label class="amethyst-inline-toggle amethyst-adblock-layer">
            <span>${layerInfo[key][0]}<small>${layerInfo[key][1]}</small></span>
            <input type="checkbox" data-ab-layer="${key}">
          </label>`).join("")}
      </fieldset>
      <dl class="amethyst-adblock-stats">
        <div><dt>Очищено слотов</dt><dd data-stat="slotClears">0</dd></div>
        <div><dt>Рекламных треков</dt><dd data-stat="adTracks">0</dd></div>
        <div><dt>Пропущено</dt><dd data-stat="skips">0</dd></div>
        <div><dt>Ошибок</dt><dd data-stat="errors">0</dd></div>
      </dl>
      <label class="amethyst-inline-toggle">
        Журнал отладки в консоли
        <input type="checkbox" data-ab-debug>
      </label>
      <p class="amethyst-palette-status" data-note hidden></p>
    `;
    const enabledInput = panel.querySelector("[data-ab-enabled]");
    const debugInput = panel.querySelector("[data-ab-debug]");
    const layerInputs = [...panel.querySelectorAll("[data-ab-layer]")];
    const stateLine = panel.querySelector("[data-state]");
    const note = panel.querySelector("[data-note]");
    panel.querySelector(".amethyst-adblock-version").textContent = `QAdBlock ${blocker.version}`;

    function render() {
      const s = blocker.status();
      let text;
      let mode;
      if (!s.started) {
        text = "Не запущен: эта версия Spotify не поддерживается.";
        mode = "off";
      } else if (!s.config.enabled) {
        text = "Выключен.";
        mode = "off";
      } else if (s.active) {
        text = s.paidAccount ? "Работает (тестовый режим на платном аккаунте)." : "Работает: реклама блокируется.";
        mode = "on";
      } else if (s.paidAccount) {
        text = "Premium: рекламы нет, блокировщик ждёт и ничего не меняет.";
        mode = "idle";
      } else {
        text = "Определяю тип аккаунта…";
        mode = "idle";
      }
      stateLine.textContent = text;
      button.dataset.adblock = mode;
      enabledInput.checked = s.config.enabled;
      debugInput.checked = s.config.debug;
      for (const input of layerInputs) {
        input.checked = Boolean(s.config[input.dataset.abLayer]);
        input.disabled = !s.config.enabled;
      }
      for (const dd of panel.querySelectorAll("[data-stat]")) dd.textContent = String(s.stats[dd.dataset.stat] ?? 0);
      const needsRestart = s.endpointPatched && (!s.active || !s.config.endpoint);
      note.textContent = needsRestart ? "Адрес сервера рекламы вернётся к исходному после перезапуска Spotify." : "";
      note.hidden = !needsRestart;
    }

    enabledInput.addEventListener("change", () => blocker.setEnabled(enabledInput.checked));
    debugInput.addEventListener("change", () => blocker.setDebug(debugInput.checked));
    for (const input of layerInputs) {
      input.addEventListener("change", () => blocker.configure({ [input.dataset.abLayer]: input.checked }));
    }
    blocker.events.addEventListener("change", () => {
      if (panel.matches(":popover-open")) {
        render();
      } else {
        const s = blocker.status();
        button.dataset.adblock = !s.config.enabled ? "off" : s.active ? "on" : "idle";
      }
    });
    panel.addEventListener("beforetoggle", (event) => {
      if (event.newState === "open") render();
    });
    render();
    return button;
  }

  function mountToolbar(nav) {
    const paletteButton = createPaletteButton();
    const wallpaperButton = createWallpaperButton();
    const adblockButton = createAdblockButton();
    let placeRaf = 0;

    function placed() {
      return paletteButton.isConnected && paletteButton.nextElementSibling === wallpaperButton
        && (!adblockButton || wallpaperButton.nextElementSibling === adblockButton);
    }

    function placeButton() {
      if (placed()) return;
      const wrapper = nav.querySelector(".main-globalNav-historyButtonsWrapper, .main-topBar-historyButtons");
      if (!wrapper) return;
      const links = wrapper?.querySelector(":scope > .custom-navlinks-scrollable_container");
      if (links && links.nextElementSibling !== paletteButton) links.after(paletteButton);
      else if (paletteButton.parentElement !== wrapper) wrapper.append(paletteButton);
      if (paletteButton.nextElementSibling !== wallpaperButton) paletteButton.after(wallpaperButton);
      if (adblockButton && wallpaperButton.nextElementSibling !== adblockButton) wallpaperButton.after(adblockButton);
    }

    function schedulePlace() {
      if (placed()) return;
      if (placeRaf) return;
      placeRaf = requestAnimationFrame(() => {
        placeRaf = 0;
        placeButton();
      });
    }

    placeButton();
    new MutationObserver(schedulePlace).observe(nav, { childList: true, subtree: true });
  }

  function mountWebToolbar(visualizerButton) {
    const toolbar = document.createElement("div");
    toolbar.className = "amethyst-web-tools";
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", "Amethyst");
    toolbar.append(createPaletteButton(), createWallpaperButton(), visualizerButton);
    let placeRaf = 0;

    function placeButtons() {
      const nav = document.querySelector('[data-testid="global-nav-bar"], .Root__globalNav');
      const home = nav?.querySelector('[data-testid="home-button"]');
      const main = document.querySelector(mainViewSelector);
      if (home) {
        if (home.previousElementSibling !== toolbar) home.before(toolbar);
      } else if (main && toolbar.parentElement !== main) {
        main.append(toolbar);
      }
    }

    function schedulePlace() {
      if (toolbar.isConnected && toolbar.nextElementSibling?.matches?.('[data-testid="home-button"]')) return;
      if (placeRaf) return;
      placeRaf = requestAnimationFrame(() => {
        placeRaf = 0;
        placeButtons();
      });
    }

    placeButtons();
    new MutationObserver(schedulePlace).observe(document.body, { childList: true, subtree: true });
  }

  function readCoverSegments(analysis) {
    if (!Array.isArray(analysis?.segments)) return [];
    const segments = analysis.segments
      .filter((segment) => Number.isFinite(segment?.start) && Number.isFinite(segment.loudness_max)
        && segment.pitches?.length === 12)
      .sort((left, right) => left.start - right.start);
    if (!segments.length) return [];

    const peaks = segments.map((segment) => segment.loudness_max).sort((left, right) => left - right);
    const reference = peaks[Math.floor((peaks.length - 1) * 0.8)];
    const amplitude = (db) => Math.min(1, Math.max(0, 10 ** ((db - reference) / 27) - 0.035));
    return segments.map((segment) => ({
      start: segment.start * 1000,
      end: (segment.start + (segment.duration > 0 ? segment.duration : 0.2)) * 1000,
      peakTime: Math.max(0, (segment.loudness_max_time || 0) * 1000),
      attack: amplitude(segment.loudness_start ?? segment.loudness_max),
      peak: amplitude(segment.loudness_max),
      pitches: Array.from(segment.pitches, (pitch) => Math.sqrt(Math.min(1, Math.max(0, Number(pitch) || 0)))),
    }));
  }

  function coverSegmentIndex(segments, progress) {
    let start = 0;
    let end = segments.length;
    while (start < end) {
      const middle = Math.floor((start + end) / 2);
      if (segments[middle].start <= progress) start = middle + 1;
      else end = middle;
    }
    return start - 1;
  }

  function updateCoverBands(segments, progress, bands) {
    const index = coverSegmentIndex(segments, progress);
    const segment = segments[index];
    let level = 0;
    if (segment && progress < segment.end) {
      const duration = segment.end - segment.start;
      const elapsed = progress - segment.start;
      const peak = Math.min(segment.peakTime, duration);
      if (elapsed < peak) {
        level = segment.attack + (segment.peak - segment.attack) * (elapsed / peak);
      } else {
        const tail = Math.min(segment.peak, segments[index + 1]?.attack ?? 0);
        level = segment.peak + (tail - segment.peak) * ((elapsed - peak) / Math.max(1, duration - peak));
      }
    }

    for (let band = 0; band < bands.length; band++) {
      const target = level * (0.14 + 0.86 * (segment?.pitches[band] ?? 0));
      const response = target > bands[band] ? 0.65 : 0.26;
      bands[band] += (target - bands[band]) * response;
    }
  }

  // Cached cover-glow metrics to eliminate 30Hz getBoundingClientRect + getComputedStyle layout thrashing
  const coverGlowCache = new WeakMap();
  accentUpdates.addEventListener("change", () => { coverGlowStyleEpoch++; });
  settingsUpdates.addEventListener("change", () => { coverGlowStyleEpoch++; });

  function getCoverGlowMetrics(canvas) {
    let m = coverGlowCache.get(canvas);
    if (!m) {
      m = { width: 0, height: 0, reach: 0, radius: 0, blur: 0, color: "", epoch: -1, ro: null };
      m.ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect && rect.width > 0 && rect.height > 0) {
          m.width = rect.width;
          m.height = rect.height;
        } else {
          m.width = 0;
          m.height = 0;
        }
      });
      m.ro.observe(canvas);
      coverGlowCache.set(canvas, m);
    }
    if (!m.width || !m.height) {
      const rect = canvas.getBoundingClientRect();
      m.width = rect.width;
      m.height = rect.height;
    }
    if (m.epoch !== coverGlowStyleEpoch) {
      const style = getComputedStyle(canvas);
      m.reach = Number.parseFloat(style.getPropertyValue("--amethyst-cover-glow-reach"));
      m.radius = Number.parseFloat(style.getPropertyValue("--amethyst-cover-corner-radius"));
      m.blur = Number.parseFloat(style.getPropertyValue("--amethyst-cover-glow-blur")) || 0;
      m.color = style.color;
      m.epoch = coverGlowStyleEpoch;
    }
    return m;
  }

  // PERF-2026-12-12: the glow is soft anyway, so it is drawn into a half-resolution bitmap and blurred there
  // (ctx.filter on ~1/4 of the pixels); the browser upscales it. Previously a CSS filter: blur() re-ran on the
  // full-size layer in the compositor for every glow frame (~26 fps).
  const COVER_GLOW_DENSITY = perfOff.has("glow") ? 1 : 0.5;
  if (perfOff.has("glow")) document.documentElement.setAttribute("data-amethyst-css-glow-blur", "");

  function drawCoverGlow(canvas, context, bands) {
    const { width, height, reach, radius, blur, color } = getCoverGlowMetrics(canvas);
    if (!Number.isFinite(reach + radius) || Math.min(width, height) <= 2 * (reach + radius)) return;
    const density = COVER_GLOW_DENSITY;
    const pixelWidth = Math.max(1, Math.round(width * density));
    const pixelHeight = Math.max(1, Math.round(height * density));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    context.filter = blur > 0 && !perfOff.has("glow") ? `blur(${(blur * density).toFixed(2)}px)` : "none";
    context.fillStyle = color;
    context.beginPath();

    const left = reach;
    const top = reach;
    const right = width - reach;
    const bottom = height - reach;
    const sides = [
      { from: [left + radius, top], to: [right - radius, top], normal: [0, -1], corner: [right, top] },
      { from: [right, top + radius], to: [right, bottom - radius], normal: [1, 0], corner: [right, bottom] },
      { from: [right - radius, bottom], to: [left + radius, bottom], normal: [0, 1], corner: [left, bottom] },
      { from: [left, bottom - radius], to: [left, top + radius], normal: [-1, 0], corner: [left, top] },
    ];

    function spreadAt(position) {
      const pitch = position * bands.length / sides.length;
      const index = Math.floor(pitch);
      const phase = pitch - index;
      const mix = phase * phase * (3 - 2 * phase);
      const start = bands[index % bands.length];
      const level = start + (bands[(index + 1) % bands.length] - start) * mix;
      return 2 + reach * 0.64 * level;
    }

    for (let side = 0; side < sides.length; side++) {
      const { from, to, normal, corner } = sides[side];
      const steps = 18;
      for (let step = 0; step <= steps; step++) {
        const phase = step / steps;
        const spread = spreadAt(side + phase);
        const x = from[0] + (to[0] - from[0]) * phase + normal[0] * spread;
        const y = from[1] + (to[1] - from[1]) * phase + normal[1] * spread;
        if (side === 0 && step === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      const next = sides[(side + 1) % sides.length];
      const spread = spreadAt(side + 1);
      context.quadraticCurveTo(
        corner[0] + (normal[0] + next.normal[0]) * spread,
        corner[1] + (normal[1] + next.normal[1]) * spread,
        next.from[0] + next.normal[0] * spread,
        next.from[1] + next.normal[1] * spread,
      );
    }
    context.closePath();
    context.roundRect(left, top, right - left, bottom - top, radius);
    context.fill("evenodd");
  }

  function mountCoverVisualizer() {
    const widgetSelector = ".Root__right-sidebar [data-npv-root] .main-nowPlayingView-nowPlayingWidget";
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const canvas = document.createElement("canvas");
    canvas.className = "amethyst-cover-visualizer";
    canvas.setAttribute("aria-hidden", "true");
    canvas.hidden = true;
    const context = canvas.getContext("2d");
    if (!context) return;

    const bands = new Float32Array(12);
    let trackUri;
    let trackVersion = 0;
    let segments = null;
    let loadingAnalysis = false;
    let analysisRequests = 0;
    let nextAnalysisRequest = 0;
    let widget;
    let frame = 0;
    let timer = 0;
    let lastDraw = -Infinity;
    let lastProgress = 0;

    function stopVisualizer(release = false) {
      if (!frame && !timer && canvas.hidden && !release) return;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = 0;
      timer = 0;
      canvas.hidden = true;
      if (release && (canvas.width > 0 || canvas.height > 0)) {
        canvas.width = 0;
        canvas.height = 0;
      }
      bands.fill(0);
    }

    function canAnimate() {
      if (document.hidden || reducedMotion.matches || !isTrackPlaying()) return false;
      return audioBus.hasRecentSource("wasapi") || Boolean(segments?.length && Spicetify.Player.data?.item?.uri === trackUri);
    }

    function queueNextCover(gap) {
      if (gap >= 70) {
        timer = setTimeout(() => {
          timer = 0;
          if (canAnimate()) frame = requestAnimationFrame(animate);
        }, Math.max(16, gap - 14));
      } else {
        frame = requestAnimationFrame(animate);
      }
    }

    function animate(time) {
      frame = 0;
      if (!canAnimate()) {
        stopVisualizer();
        return;
      }
      if (!widget?.isConnected) widget = document.querySelector(widgetSelector);
      const canDrawCover = Boolean(widget && !widget.closest("[inert]"));
      if (canDrawCover) {
        if (canvas.parentElement !== widget) widget.append(canvas);
        canvas.hidden = false;
      } else {
        canvas.hidden = true;
      }
      // FOCUS-2026-12-12: no slowdown when the window loses focus.
      const gap = settings.perfProfile === "lite" ? 82 : 38;
      if (time - lastDraw >= gap) {
        if (audioBus.hasRecentSource("wasapi")) {
          if (canDrawCover) {
            const gain = settings.eqGain / 100;
            for (let i = 0; i < bands.length; i++) {
              const target = Math.min(1, audioBus.bands12[i] * gain);
              const response = target > bands[i] ? 0.65 : 0.26;
              bands[i] += (target - bands[i]) * response;
            }
            drawCoverGlow(canvas, context, bands);
          }
        } else if (segments?.length) {
          const progress = trackPosition();
          if (Number.isFinite(progress)) {
            if (progress < lastProgress || progress - lastProgress > 500) bands.fill(0);
            updateCoverBands(segments, progress, bands);
            audioBus.push12(bands, "spicetify");
            if (canDrawCover) drawCoverGlow(canvas, context, bands);
            lastProgress = progress;
          }
        }
        lastDraw = time;
      }
      queueNextCover(gap);
    }

    function updateVisualizer() {
      if (!canAnimate()) {
        stopVisualizer();
        return;
      }
      if (!widget?.isConnected) widget = document.querySelector(widgetSelector);
      const canDrawCover = Boolean(widget && !widget.closest("[inert]"));
      if (canDrawCover) {
        if (canvas.parentElement !== widget) widget.append(canvas);
        canvas.hidden = false;
      } else {
        canvas.hidden = true;
      }
      if (frame || timer) return;
      frame = requestAnimationFrame(animate);
    }

    async function loadCoverAnalysis(uri, version) {
      loadingAnalysis = true;
      analysisRequests++;
      try {
        const analysis = await Spicetify.getAudioData(uri);
        if (version !== trackVersion) return;
        segments = readCoverSegments(analysis);
        updateVisualizer();
      } catch {
        if (version === trackVersion) nextAnalysisRequest = performance.now() + 1500;
      } finally {
        if (version === trackVersion) loadingAnalysis = false;
      }
    }

    function syncPlayback() {
      const player = Spicetify.Player;
      const uri = player.data?.item?.uri;
      if (document.hidden) {
        stopVisualizer(true);
        return;
      }
      if (uri !== trackUri) {
        trackUri = uri;
        trackVersion++;
        segments = null;
        loadingAnalysis = false;
        analysisRequests = 0;
        nextAnalysisRequest = 0;
        if (!audioBus.hasRecentSource("wasapi")) stopVisualizer(false);
      }
      if (typeof Spicetify.getAudioData === "function" && segments === null && !loadingAnalysis
        && analysisRequests < 3 && performance.now() >= nextAnalysisRequest
        && !audioBus.hasRecentSource("wasapi")
        && uri?.startsWith("spotify:track:") && isTrackPlaying() && !document.hidden && !reducedMotion.matches) {
        loadCoverAnalysis(uri, trackVersion);
      }
      updateVisualizer();
    }

    Spicetify.Player.addEventListener("songchange", syncPlayback);
    Spicetify.Player.addEventListener("onplaypause", syncPlayback);
    Spicetify.Player.addEventListener("onprogress", syncPlayback);
    // The first native frame can arrive well after the last playback event.
    audioUpdates.addEventListener("change", () => {
      if (audioBus.source === "wasapi") syncPlayback();
    });
    document.addEventListener("visibilitychange", syncPlayback);
    reducedMotion.addEventListener("change", syncPlayback);
    syncPlayback();
  }

  function mountWebCoverVisualizer() {
    const { button, panel: help } = createToolbarPopover("amethyst-visualizer", "Свечение под музыку", "Свечение под музыку");
    const instructions = document.createElement("p");
    instructions.setAttribute("role", "status");
    help.append(instructions);
    button.removeAttribute("popovertarget");
    button.setAttribute("aria-controls", help.id);
    button.setAttribute("aria-pressed", "false");

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const canvas = document.createElement("canvas");
    canvas.className = "amethyst-cover-visualizer";
    canvas.setAttribute("aria-hidden", "true");
    canvas.hidden = true;
    const context = canvas.getContext("2d");

    const bands = new Float32Array(12);
    let target = bands;
    let updated = -Infinity;
    let widget;
    let frame = 0;
    let lastDraw = -Infinity;
    let enabled = false;
    let hasSignal = false;
    let waiting = false;

    function findWidget() {
      const panel = document.querySelector("[data-npv-root]:not([inert], [inert] *)");
      if (!panel) return null;
      const art = [...panel.querySelectorAll("img, video")].find((item) =>
        item.clientWidth >= 120 && item.clientHeight >= 120 && !item.closest('[data-testid="lyrics-npv-section"]'));
      if (!art) return null;
      let outer = art.parentElement;
      for (let parent = outer.parentElement; parent && parent !== panel; parent = parent.parentElement) {
        if (Math.abs(parent.clientWidth - art.clientWidth) > 2 || Math.abs(parent.clientHeight - art.clientHeight) > 2) break;
        outer = parent;
      }
      while (outer.parentElement !== panel && getComputedStyle(outer).overflow !== "visible") {
        const parent = outer.parentElement;
        if (parent.clientWidth > art.clientWidth + 4 || parent.clientHeight > art.clientHeight + 4) break;
        outer = parent;
      }
      return outer;
    }

    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      canvas.hidden = true;
      bands.fill(0);
    }

    function setEnabled(on) {
      enabled = on;
      button.setAttribute("aria-pressed", String(on));
      hasSignal = false;
      button.title = on ? "Свечение включено. Ожидаю звук этой вкладки Spotify." : "Включить свечение под музыку";
      if (on && help.matches(":popover-open")) help.hidePopover();
      if (!on) {
        updated = -Infinity;
        stop();
      }
    }

    function showAudioHelp(state, shortcut) {
      if (state === "permission") {
        instructions.textContent = shortcut
          ? `Нажми ${shortcut} или значок Amethyst Web в меню расширений, чтобы браузер подключил звук этой вкладки.`
          : "Нажми значок Amethyst Web в меню расширений, чтобы браузер подключил звук этой вкладки.";
      } else {
        instructions.textContent = "Не удалось подключить звук. Запусти музыку в веб-плеере Spotify и попробуй снова.";
      }
      if (!help.matches(":popover-open") && button.isConnected && !document.hidden) help.showPopover();
    }

    function draw(time) {
      frame = 0;
      if (document.hidden || reducedMotion.matches || !widget?.isConnected || widget.closest("[inert]")
        || time - updated > 250) {
        stop();
        return;
      }
      const gap = settings.perfProfile === "lite" ? 62 : 30;
      if (time - lastDraw >= gap) {
        const gain = settings.eqGain / 100;
        for (let index = 0; index < bands.length; index++) {
          const scaled = Math.min(1, target[index] * gain);
          const response = scaled > bands[index] ? 0.65 : 0.26;
          bands[index] += (scaled - bands[index]) * response;
        }
        canvas.hidden = !bands.some((level) => level > 0.015);
        if (!canvas.hidden) drawCoverGlow(canvas, context, bands);
        lastDraw = time;
      }
      frame = requestAnimationFrame(draw);
    }

    chrome.runtime.onMessage.addListener((message, sender) => {
      if (sender.id !== chrome.runtime.id) return;
      if (message?.type === "amethyst-audio-state") {
        setEnabled(message.enabled);
      } else if (message?.type === "amethyst-audio-error") {
        showAudioHelp(message.state, message.shortcut);
      } else if (message?.type === "amethyst-audio-bands" && message.levels?.length === bands.length) {
        if (!enabled) setEnabled(true);
        audioBus.push12(message.levels, "web");
        const audible = message.levels.some((level) => level > 0.015);
        if (hasSignal !== audible) {
          hasSignal = audible;
          button.title = audible ? "Выключить свечение под музыку" : "Свечение включено. Ожидаю звук этой вкладки Spotify.";
        }
        if (!context || document.hidden || reducedMotion.matches) return;
        target = message.levels;
        updated = performance.now();
        if (frame || !audible) return;
        const next = findWidget();
        if (!next || next.closest("[inert]")) return;
        if (widget !== next) {
          widget?.classList.remove("amethyst-web-cover");
          widget = next;
          if (getComputedStyle(widget).position === "static") widget.classList.add("amethyst-web-cover");
          widget.append(canvas);
        }
        frame = requestAnimationFrame(draw);
      }
    });
    button.addEventListener("click", async () => {
      if (waiting) return;
      waiting = true;
      try {
        const result = await chrome.runtime.sendMessage({ target: "amethyst-web-audio", action: "toggle" });
        if (result?.state === "on" || result?.state === "off") setEnabled(result.state === "on");
        else if (result?.state !== "busy") showAudioHelp(result?.state, result?.shortcut);
      } catch {
        showAudioHelp("error");
      } finally {
        waiting = false;
      }
    });
    chrome.runtime.sendMessage({ target: "amethyst-web-audio", action: "status" }).then((result) => {
      if (!waiting && result?.state === "on") setEnabled(true);
    }).catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
    reducedMotion.addEventListener("change", () => { if (reducedMotion.matches) stop(); });
    return button;
  }

  applySettings();
  showWallpaper(wallpaper);
  restoreWallpaper();
  if (!webEdition) startWasapiStream();
  setTimeout(() => checkForAmethystUpdate(false), 12000);

  function registerToolbar() {
    const nav = document.querySelector(".Root__globalNav");
    if (nav && document.body) mountToolbar(nav);
    else setTimeout(registerToolbar, 250);
  }

  function registerMenu() {
    if (window.Spicetify?.Menu?.Item) {
      new Spicetify.Menu.Item(menuName, false, openSettings).register();
    } else {
      setTimeout(registerMenu, 250);
    }
  }

  function registerCoverVisualizer() {
    const player = window.Spicetify?.Player;
    if (player?.addEventListener && player.isPlaying) {
      mountCoverVisualizer();
    } else {
      setTimeout(registerCoverVisualizer, 250);
    }
  }

  if (webEdition) {
    mountWebToolbar(mountWebCoverVisualizer());
  } else {
    registerToolbar();
    registerMenu();
    registerCoverVisualizer();
  }
})();
