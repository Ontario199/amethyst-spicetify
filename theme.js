(() => {
  const storageKey = "amethyst:settings:v1";
  const presetPrefix = "preset:";
  const menuName = "Amethyst · Оформление";
  const defaultSettings = {
    accent: "#c5a3f6",
    autoAccent: true,
    brightness: 0,
    dimming: 35,
    motion: true,
    wallpaperPreset: "",
    image: "",
    imageName: "",
  };
  const imageData = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/;
  const mediaTypes = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    webp: "image/webp", avif: "image/avif", bmp: "image/bmp", mp4: "video/mp4", webm: "video/webm",
  };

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
    if (saved && typeof saved.motion === "boolean") settings.motion = saved.motion;
    if (typeof saved?.wallpaperPreset === "string" && saved.wallpaperPreset.startsWith(presetPrefix)) {
      settings.wallpaperPreset = saved.wallpaperPreset;
    }
    if (saved && typeof saved.image === "string" && imageData.test(saved.image)) {
      settings.image = saved.image;
      settings.imageName = typeof saved.imageName === "string" ? saved.imageName : "";
    }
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

  function applyInterfaceBrightness(brightness) {
    const root = document.documentElement;
    root.style.setProperty("--amethyst-interface-brightness", `${brightness}%`);
    root.toggleAttribute("data-amethyst-light-scheme", brightness >= 48);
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

  function applySettings() {
    if (!usesWallpaperAccent() || !displayedAccent()) refreshAccent();
    applyInterfaceBrightness(settings.brightness);
    applyWallpaperDimming(settings.dimming);
    const style = document.documentElement.style;
    style.setProperty("--amethyst-motion", settings.motion ? "running" : "paused");
  }

  function applyWallpaperDimming(dimming) {
    document.documentElement.style.setProperty("--amethyst-wallpaper-dimming", dimming / 100);
    wallpaperTransmission = 1 - dimming / 100;
    updateWallpaperContrast();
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

  const wallpaperUpdates = new EventTarget();
  const accentUpdates = new EventTarget();
  const accentMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const accentTransitionDuration = 650;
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
  let pendingWallpaperAccent = null;
  let pendingAccentSamples = 0;
  let lastVideoAccentSample = -Infinity;
  let wallpaperSampleSource;
  let wallpaperSampleTimer = 0;

  const contrastCanvas = document.createElement("canvas");
  contrastCanvas.width = 96;
  contrastCanvas.height = 64;
  const contrastContext = contrastCanvas.getContext("2d", { willReadFrequently: true });
  const linearChannel = Array.from({ length: 256 }, (_, value) => toLinear(value));
  let wallpaperMainView;

  function usesWallpaperAccent() {
    return settings.autoAccent && Boolean(wallpaper);
  }

  function currentAccent() {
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
    if (!animate || !source || source === target || document.hidden || accentMotion.matches) {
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
  });

  function extractWallpaperAccent(pixels) {
    const hueBins = Array.from({ length: 12 }, () => ({ weight: 0, red: 0, green: 0, blue: 0 }));
    let grayTotal = 0;
    let colorWeight = 0;
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const red = pixels[offset];
      const green = pixels[offset + 1];
      const blue = pixels[offset + 2];
      grayTotal += relativeLuminance(red, green, blue);
      const { hue, saturation, value } = rgbToHsv(red, green, blue, 0);
      if (saturation < .16 || value < .14) continue;

      const weight = (.3 + .7 * saturation) * (.35 + .65 * value);
      const bin = hueBins[Math.round(hue / 30) % hueBins.length];
      bin.weight += weight;
      bin.red += red * weight;
      bin.green += green * weight;
      bin.blue += blue * weight;
      colorWeight += weight;
    }

    const pixelCount = pixels.length / 4;
    if (colorWeight < pixelCount * .035) {
      return hsvToAccent({ hue: 0, saturation: 0, value: Math.max(.35, Math.min(.85, grayTotal / (255 * pixelCount))) });
    }

    const hueWeight = (index) => hueBins[index].weight
      + .45 * (hueBins[(index + 11) % 12].weight + hueBins[(index + 1) % 12].weight);
    let dominant = 0;
    for (let index = 1; index < hueBins.length; index++) {
      if (hueWeight(index) > hueWeight(dominant)) dominant = index;
    }
    const primary = hueBins[dominant];
    const previous = hueBins[(dominant + 11) % 12];
    const following = hueBins[(dominant + 1) % 12];
    const blended = (channel) => (primary[channel] + .45 * (previous[channel] + following[channel])) / hueWeight(dominant);
    const hsv = rgbToHsv(blended("red"), blended("green"), blended("blue"), 0);
    return hsvToAccent({ ...hsv, value: Math.max(.38, hsv.value) });
  }

  function accentDistance(left, right) {
    const compared = accentChannels(right);
    return Math.hypot(...accentChannels(left).map((channel, index) => channel - compared[index]));
  }

  function updateWallpaperAccent() {
    if (!usesWallpaperAccent() || !wallpaperPixels) return;
    if (wallpaper.video) {
      const now = performance.now();
      if (wallpaperAccent && now - lastVideoAccentSample < 600) return;
      lastVideoAccentSample = now;
    }
    const accent = extractWallpaperAccent(wallpaperPixels);
    if (wallpaper.video && wallpaperAccent) {
      // Require a sustained change before repainting the interface for a new scene.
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
    if (!wallpaperPixels) return;
    let total = 0;
    for (let offset = 0; offset < wallpaperPixels.length; offset += 4) {
      const channel = (index) => linearChannel[Math.round(wallpaperPixels[offset + index] * wallpaperTransmission)];
      total += relativeLuminance(channel(0), channel(1), channel(2));
    }
    const root = document.documentElement;
    const wasLight = root.hasAttribute("data-amethyst-light-wallpaper");
    const average = total / (wallpaperPixels.length / 4);
    root.toggleAttribute("data-amethyst-light-wallpaper", average >= (wasLight ? 0.25 : 0.31));
  }

  function sampleWallpaper() {
    const sample = wallpaperSampleSource;
    if (!sample || !contrastContext || document.hidden) return;
    const width = sample.naturalWidth || sample.videoWidth;
    const height = sample.naturalHeight || sample.videoHeight;
    if (!width || !height || (sample === wallpaperVideo && sample.readyState < 2)) return;

    const bounds = wallpaperMainView?.getBoundingClientRect();
    const aspect = bounds?.width && bounds?.height ? bounds.width / bounds.height : width / height;
    const clipWidth = Math.min(width, height * aspect);
    const clipHeight = Math.min(height, width / aspect);
    const { width: sampleWidth, height: sampleHeight } = contrastCanvas;
    contrastContext.fillStyle = "#101010";
    contrastContext.fillRect(0, 0, sampleWidth, sampleHeight);
    contrastContext.drawImage(sample, (width - clipWidth) / 2, (height - clipHeight) / 2, clipWidth, clipHeight, 0, 0, sampleWidth, sampleHeight);
    wallpaperPixels = contrastContext.getImageData(0, 0, sampleWidth, sampleHeight).data;
    updateWallpaperContrast();
    updateWallpaperAccent();
  }

  function startWallpaperSampling() {
    clearInterval(wallpaperSampleTimer);
    wallpaperSampleSource = null;
    wallpaperPixels = null;
    wallpaperAccent = null;
    pendingAccentSamples = 0;
    document.documentElement.removeAttribute("data-amethyst-light-wallpaper");
    if (usesWallpaperAccent() && contrastContext && displayedAccent()) {
      stopAccentTransition();
      accentUpdates.dispatchEvent(new Event("change"));
    } else {
      refreshAccent();
    }
    if (!wallpaper || !contrastContext) return;
    if (wallpaper.video) {
      wallpaperSampleSource = wallpaperVideo;
      wallpaperSampleTimer = setInterval(sampleWallpaper, 900);
      return;
    }
    const image = new Image();
    wallpaperSampleSource = image;
    image.addEventListener("load", sampleWallpaper, { once: true });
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
  wallpaperVideo.autoplay = wallpaperVideo.loop = wallpaperVideo.playsInline = true;

  const wallpaperResizeObserver = new ResizeObserver(sampleWallpaper);
  function updateWallpaperMainView() {
    const main = wallpaper ? document.querySelector(".Root__main-view") : null;
    if (main !== wallpaperMainView) {
      wallpaperResizeObserver.disconnect();
      wallpaperMainView = main;
      if (main) wallpaperResizeObserver.observe(main);
    }
    if (wallpaper?.video && main && wallpaperVideo.parentElement !== main) {
      main.append(wallpaperVideo);
      wallpaperVideo.play().catch(() => {});
    }
  }

  const wallpaperObserver = new MutationObserver(updateWallpaperMainView);
  wallpaperVideo.addEventListener("loadeddata", sampleWallpaper);
  window.addEventListener("resize", sampleWallpaper);
  document.addEventListener("visibilitychange", sampleWallpaper);
  wallpaperVideo.addEventListener("error", () => {
    if (!wallpaper?.video) return;
    wallpaperError = "Spotify не смог воспроизвести это видео.";
    wallpaperUpdates.dispatchEvent(new Event("change"));
  });

  function showWallpaper(next) {
    const previous = wallpaper;
    wallpaper = next;
    const photo = wallpaper && !wallpaper.video ? `url("${wallpaper.url}")` : "none";
    const root = document.documentElement;
    root.style.setProperty("--amethyst-wallpaper", photo);
    root.toggleAttribute("data-amethyst-wallpaper", Boolean(wallpaper));
    if (wallpaper?.video) {
      wallpaperVideo.src = wallpaper.url;
    } else if (previous?.video) {
      wallpaperVideo.removeAttribute("src");
      wallpaperVideo.load();
      wallpaperVideo.remove();
    }
    if (previous?.local && previous !== next) URL.revokeObjectURL(previous.url);
    startWallpaperSampling();
    updateWallpaperMainView();
    if (wallpaper) wallpaperObserver.observe(document.body, { childList: true, subtree: true });
    else wallpaperObserver.disconnect();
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
      const manifest = await fetch("/amethyst-converter/native.json", { signal, cache: "no-store" });
      const config = manifest.ok ? await manifest.json() : null;
      const blob = config
        ? await convertWithNative(file, config, signal, report)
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
      if (settings.wallpaperPreset && !saveSettings({ wallpaperPreset: "", image: "", imageName: "" })) {
        throw new Error("Could not save the selected wallpaper");
      }
      showWallpaper(next);
      wallpaperError = "";
      if (settings.image) saveSettings({ image: "", imageName: "" });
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
    const { accent, autoAccent, brightness, dimming, motion } = settings;
    const current = wallpaper;
    let file = current?.file ?? null;
    if (current && !file) {
      const [header, data] = current.url.split(",");
      const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
      file = new File([bytes], current.name || "Обои", { type: header.slice(5, header.indexOf(";")) });
    }
    const id = presetPrefix + name.normalize("NFC").toLowerCase();
    const preset = {
      id, name, color: displayedAccent() || accent, file,
      appearance: { accent, autoAccent, brightness, dimming, motion },
    };
    await wallpaperTransaction("readwrite", (store) => store.add(preset, id));
  }

  async function applyPreset(id) {
    const preset = await wallpaperTransaction("readonly", (store) => store.get(id));
    if (!preset) throw new Error("Preset is missing");
    const next = preset.file ? createWallpaper(preset.file) : null;
    if (!saveSettings({ ...preset.appearance, wallpaperPreset: id, image: "", imageName: "" })) {
      if (next) URL.revokeObjectURL(next.url);
      throw new Error("Could not save the applied preset");
    }
    wallpaperError = "";
    showWallpaper(next);
    applySettings();
  }

  async function deletePreset(id) {
    if (settings.wallpaperPreset === id) {
      await wallpaperTransaction("readwrite", (store) => store.put(wallpaper?.file ?? null, wallpaperKey));
      if (!saveSettings({ wallpaperPreset: "" })) throw new Error("Could not keep the active wallpaper");
    }
    await wallpaperTransaction("readwrite", (store) => store.delete(id));
  }

  const wallpaperControls = `
    <label class="amethyst-wallpaper-dimming">
      Затемнение
      <input type="range" min="0" max="100" step="1" data-wallpaper-dimming>
      <output data-dimming-value aria-hidden="true"></output>
    </label>
    <p class="amethyst-wallpaper-status" role="status" aria-live="polite"></p>
    <input type="file" accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.bmp,.mp4,.webm" hidden>
    <div class="amethyst-settings-actions">
      <button type="button" data-action="choose">Выбрать файл</button>
      <button type="button" data-action="remove">Убрать фон</button>
      <button type="button" data-action="cancel" hidden>Отменить конвертацию</button>
    </div>`;

  function bindWallpaperControls(container, signal) {
    const dimming = container.querySelector("[data-wallpaper-dimming]");
    const dimmingValue = container.querySelector("[data-dimming-value]");
    const file = container.querySelector('input[type="file"]');
    const status = container.querySelector(".amethyst-wallpaper-status");
    const choose = container.querySelector('[data-action="choose"]');
    const remove = container.querySelector('[data-action="remove"]');
    const cancel = container.querySelector('[data-action="cancel"]');

    function showDimming(value) {
      dimmingValue.textContent = `${value}%`;
      dimming.setAttribute("aria-valuetext", `${value}%`);
    }

    function sync() {
      dimming.value = settings.dimming;
      showDimming(settings.dimming);
      dimming.disabled = remove.disabled = wallpaperBusy || !wallpaper;
      choose.disabled = wallpaperBusy;
      cancel.hidden = !wallpaperConversion;
      if (wallpaperConversion) {
        const { progress, engine } = wallpaperConversion;
        const action = engine === "gpu" ? "Конвертация на видеокарте" : "Конвертация в WebM";
        status.textContent = progress === null ? "Подготовка видео…" : `${action}… ${progress}%`;
      } else {
        status.textContent = wallpaperBusy ? "Загрузка…" : wallpaperError || wallpaper?.name || "Картинка, GIF, MP4 или WebM";
      }
    }

    choose.addEventListener("click", () => file.click());
    file.addEventListener("change", () => {
      const selected = file.files[0];
      file.value = "";
      if (selected) changeWallpaper(selected);
    });
    remove.addEventListener("click", () => changeWallpaper(null));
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
    wallpaperUpdates.addEventListener("change", sync, { signal });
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
      if (usesWallpaperAccent() && wallpaperPixels) updateWallpaperAccent();
      else refreshAccent();
    });
    accentUpdates.addEventListener("change", sync, { signal });
    sync();
  }

  function openSettings() {
    const dialog = document.createElement("dialog");
    dialog.className = "amethyst-settings";
    dialog.setAttribute("aria-labelledby", "amethyst-settings-title");
    dialog.innerHTML = `
      <h2 id="amethyst-settings-title">Amethyst</h2>
      <label>Цвет акцента <input type="color"></label>
      ${autoAccentControl}
      <label>Движение градиента <input type="checkbox" data-motion></label>
      <p data-settings-status role="status" hidden></p>
      ${wallpaperControls}
      <div class="amethyst-settings-actions">
        <button type="button" data-action="close">Готово</button>
      </div>`;

    const accent = dialog.querySelector('input[type="color"]');
    const motion = dialog.querySelector("[data-motion]");
    const status = dialog.querySelector("[data-settings-status]");
    const done = dialog.querySelector('[data-action="close"]');
    const wallpaperSubscriptions = new AbortController();
    bindWallpaperControls(dialog, wallpaperSubscriptions.signal);

    function syncControls() {
      accent.value = usesWallpaperAccent() ? displayedAccent() || currentAccent() : settings.accent;
      accent.disabled = usesWallpaperAccent();
      motion.checked = settings.motion;
      motion.disabled = Boolean(wallpaper);
    }

    wallpaperUpdates.addEventListener("change", syncControls, { signal: wallpaperSubscriptions.signal });
    bindAutoAccent(dialog, status, syncControls, wallpaperSubscriptions.signal);

    function save(changes) {
      if (!saveSettings(changes)) {
        syncControls();
        if (!usesWallpaperAccent()) refreshAccent();
        status.textContent = "Spotify не смог сохранить настройки.";
        status.hidden = false;
        return;
      }
      status.hidden = true;
      syncControls();
      applySettings();
    }

    accent.addEventListener("input", () => applyAccent(accent.value));
    accent.addEventListener("change", () => save({ accent: accent.value }));
    motion.addEventListener("change", () => save({ motion: motion.checked }));
    done.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      wallpaperSubscriptions.abort();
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

  function createToolbarPopover(id, title, buttonLabel) {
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
      panel.style.left = `${Math.max(12, Math.min(bounds.left, window.innerWidth - 300))}px`;
      panel.style.top = `${bounds.bottom + 8}px`;
    }

    panel.addEventListener("beforetoggle", (event) => {
      if (event.newState === "open") positionPanel();
    });
    window.addEventListener("resize", () => {
      if (panel.matches(":popover-open")) positionPanel();
    });
    return { button, panel };
  }

  function bindPresetControls(palette, onApply) {
    const form = palette.querySelector(".amethyst-preset-form");
    const nameInput = form.querySelector("input");
    const saveButton = form.querySelector("button");
    const list = palette.querySelector(".amethyst-preset-list");
    const status = palette.querySelector(".amethyst-preset-status");

    function showStatus(message) {
      status.textContent = message;
      status.hidden = !message;
    }

    function syncButtons() {
      saveButton.disabled = wallpaperBusy;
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
      const presets = await readPresets();
      list.replaceChildren(...presets.map(({ id, name, color, appearance }) => {
        const row = document.createElement("li");
        const apply = document.createElement("button");
        apply.type = "button";
        apply.className = "amethyst-preset-apply";
        apply.title = name;
        const swatch = document.createElement("span");
        swatch.className = "amethyst-preset-swatch";
        swatch.style.backgroundColor = color || appearance.accent;
        swatch.setAttribute("aria-hidden", "true");
        const label = document.createElement("span");
        label.textContent = name;
        apply.append(swatch, label);
        apply.addEventListener("click", () => runAction(async () => {
          await applyPreset(id);
          onApply();
        }, `Применён «${name}».`, "Не удалось применить пресет."));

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
        row.append(apply, remove);
        return row;
      }));
      list.hidden = presets.length === 0;
      syncButtons();
    }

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
    const { button, panel: palette } = createToolbarPopover("amethyst-palette", "Цветовая схема", "Цветовая схема Amethyst");
    palette.innerHTML = `
      <div class="amethyst-palette-header">
        <h2>Цветовая схема</h2>
        <input type="color" aria-label="Точный цвет" title="Точный цвет">
      </div>
      <div class="amethyst-palette-field" aria-hidden="true"><span></span></div>
      <input class="amethyst-palette-hue" type="range" min="0" max="360" step="1" aria-label="Оттенок">
      ${autoAccentControl}
      <label class="amethyst-palette-brightness">
        Яркость интерфейса
        <output data-interface-brightness-value aria-hidden="true"></output>
        <input type="range" min="0" max="100" step="1" data-interface-brightness>
      </label>
      <p class="amethyst-palette-status" role="status" hidden></p>
      <section class="amethyst-presets" aria-labelledby="amethyst-presets-title">
        <h3 id="amethyst-presets-title">Пресеты</h3>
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
    const brightnessInput = palette.querySelector("[data-interface-brightness]");
    const brightnessValue = palette.querySelector("[data-interface-brightness-value]");
    const status = palette.querySelector(".amethyst-palette-status");
    let accent = settings.accent;
    let brightness = settings.brightness;
    let hsv = accentToHsv(accent, 270);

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
    const { button, panel } = createToolbarPopover("amethyst-wallpaper", "Фон Spotify", "Фон Spotify");
    panel.innerHTML = `<h2>Фон Spotify</h2>${wallpaperControls}`;
    bindWallpaperControls(panel);
    return button;
  }

  function mountToolbar(nav) {
    const paletteButton = createPaletteButton();
    const wallpaperButton = createWallpaperButton();

    function placeButton() {
      const wrapper = nav.querySelector(".main-globalNav-historyButtonsWrapper, .main-topBar-historyButtons");
      if (!wrapper) return;
      const links = wrapper?.querySelector(":scope > .custom-navlinks-scrollable_container");
      if (links && links.nextElementSibling !== paletteButton) links.after(paletteButton);
      else if (paletteButton.parentElement !== wrapper) wrapper.append(paletteButton);
      if (paletteButton.nextElementSibling !== wallpaperButton) paletteButton.after(wallpaperButton);
    }

    placeButton();
    new MutationObserver(placeButton).observe(nav, { childList: true, subtree: true });
  }

  function readCoverSegments(analysis) {
    if (!Array.isArray(analysis?.segments)) return [];
    const segments = analysis.segments
      .filter((segment) => Number.isFinite(segment?.start) && Number.isFinite(segment.loudness_max)
        && segment.pitches?.length === 12)
      .sort((left, right) => left.start - right.start);
    if (!segments.length) return [];

    const peaks = segments.map((segment) => segment.loudness_max).sort((left, right) => left - right);
    const reference = peaks[Math.floor((peaks.length - 1) * .8)];
    const amplitude = (db) => Math.min(1, Math.max(0, 10 ** ((db - reference) / 27) - .035));
    return segments.map((segment) => ({
      start: segment.start * 1000,
      end: (segment.start + (segment.duration > 0 ? segment.duration : .2)) * 1000,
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
      const target = level * (.14 + .86 * (segment?.pitches[band] ?? 0));
      const response = target > bands[band] ? .65 : .26;
      bands[band] += (target - bands[band]) * response;
    }
  }

  function drawCoverGlow(canvas, context, bands) {
    const { width, height } = canvas.getBoundingClientRect();
    const style = getComputedStyle(canvas);
    const reach = Number.parseFloat(style.getPropertyValue("--amethyst-cover-glow-reach"));
    const radius = Number.parseFloat(style.getPropertyValue("--amethyst-cover-corner-radius"));
    if (!Number.isFinite(reach + radius) || Math.min(width, height) <= 2 * (reach + radius)) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * density);
    const pixelHeight = Math.round(height * density);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = style.color;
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
      return 2 + reach * .64 * level;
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
    let lastDraw = -Infinity;
    let lastProgress = 0;

    function stopVisualizer() {
      if (!frame && canvas.hidden) return;
      cancelAnimationFrame(frame);
      frame = 0;
      canvas.hidden = true;
      bands.fill(0);
    }

    function canAnimate() {
      const player = Spicetify.Player;
      return segments?.length && player.data?.item?.uri === trackUri && player.isPlaying()
        && !document.hidden && !reducedMotion.matches;
    }

    function animate(time) {
      frame = 0;
      if (!canvas.isConnected || widget.closest("[inert]") || !canAnimate()) {
        stopVisualizer();
        return;
      }
      if (time - lastDraw >= 1000 / 30) {
        const progress = Spicetify.Player.getProgress();
        if (Number.isFinite(progress)) {
          if (progress < lastProgress || progress - lastProgress > 500) bands.fill(0);
          updateCoverBands(segments, progress, bands);
          drawCoverGlow(canvas, context, bands);
          lastProgress = progress;
        }
        lastDraw = time;
      }
      frame = requestAnimationFrame(animate);
    }

    function updateVisualizer() {
      if (!canAnimate()) {
        stopVisualizer();
        return;
      }
      if (!widget?.isConnected) {
        stopVisualizer();
        widget = document.querySelector(widgetSelector);
      }
      if (!widget || widget.closest("[inert]") || frame) return;
      if (canvas.parentElement !== widget) widget.append(canvas);
      canvas.hidden = false;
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
      // The wrapper replaces the initial Player object when Spotify finishes loading.
      const player = Spicetify.Player;
      const uri = player.data?.item?.uri;
      // Spicetify can seed its initial track without dispatching songchange.
      if (uri !== trackUri) {
        trackUri = uri;
        trackVersion++;
        segments = null;
        loadingAnalysis = false;
        analysisRequests = 0;
        nextAnalysisRequest = 0;
        stopVisualizer();
      }
      if (segments === null && !loadingAnalysis && analysisRequests < 3 && performance.now() >= nextAnalysisRequest
        && uri?.startsWith("spotify:track:") && player.isPlaying() && !document.hidden && !reducedMotion.matches) {
        loadCoverAnalysis(uri, trackVersion);
      }
      updateVisualizer();
    }

    Spicetify.Player.addEventListener("songchange", syncPlayback);
    Spicetify.Player.addEventListener("onplaypause", syncPlayback);
    Spicetify.Player.addEventListener("onprogress", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);
    reducedMotion.addEventListener("change", syncPlayback);
    syncPlayback();
  }

  applySettings();
  showWallpaper(wallpaper);
  restoreWallpaper();

  function registerToolbar() {
    const nav = document.querySelector(".Root__globalNav");
    if (nav && document.body) mountToolbar(nav);
    else setTimeout(registerToolbar, 250);
  }
  registerToolbar();

  function registerMenu() {
    if (window.Spicetify?.Menu?.Item) {
      new Spicetify.Menu.Item(menuName, false, openSettings).register();
    } else {
      setTimeout(registerMenu, 250);
    }
  }
  registerMenu();

  function registerCoverVisualizer() {
    const player = window.Spicetify?.Player;
    if (player?.addEventListener && player.getProgress && player.isPlaying && window.Spicetify.getAudioData) {
      mountCoverVisualizer();
    } else {
      setTimeout(registerCoverVisualizer, 250);
    }
  }
  registerCoverVisualizer();
})();
