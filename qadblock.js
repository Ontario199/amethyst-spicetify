// QAdBlock: a lightweight, event-driven ad blocker for the Spotify desktop client. Part of Amethyst:
// install.ps1 bundles it into theme.js (scenes.js + qadblock.js + theme.js); the theme adds its control panel.
// Written for Spotify 1.3.13.x / Spicetify 2.46.x. Every internal API is feature-checked before use.
//
// How it works, from the strongest layer down (details in README.md):
//   1. Spotify's own ad switch: the client subscribes to the product-state key "ads" and turns its
//      ad managers on/off from it. A session override ads="0" makes the client disable them itself.
//   2. Ad core, network level: the ad server endpoint of every ad slot is pointed at a closed local
//      port, so the C++ core cannot fetch ad pods (the desktop equivalent of a network filter).
//   3. Ad core, slot level: subscriptions to the ad slots; an ad that still lands in a slot
//      (AVAILABLE/PLAY event) is cleared at once. No polling: the core pushes these events.
//   4. Player: on track change, an item the client itself marks as an ad is skipped (best effort).
//   5. UI: one static stylesheet hides leftover ad containers. CSS costs no JS at runtime.
// On Premium (or any paid plan) it stays inert: one product-state subscription, nothing else.
//
// No setInterval, no polling timers, no MutationObserver: everything is driven by Spotify events.
(function qadblock() {
  "use strict";
  if (window.qadblock) return; // already loaded (e.g. bundled in Amethyst and also installed standalone)

  const VERSION = "1.0.0";
  const CONFIG_KEY = "qadblock:config";
  const DEFAULTS = Object.freeze({
    enabled: true, // master switch
    debug: false, // console logging
    endpoint: true, // layer 2
    slots: true, // layer 3
    skip: true, // layer 4
    css: true, // layer 5
    forceActive: false, // testing only: run the blocking layers even on a paid account
  });
  // Slot ids declared by this Spotify version (ads slot constants in xpui).
  const SLOT_IDS = Object.freeze([
    "preroll", "stream",
    "podcast-preroll", "podcast-midroll-1", "podcast-midroll-2", "podcast-midroll-3",
    "podcast-midroll-4", "podcast-midroll-5", "podcast-postroll",
    "podcast-creator-sponsorship-1", "podcast-creator-sponsorship-2",
    "hpto", "leaderboard", "embedded-npv", "embedded-playlist", "embedded-playlist-leavebehind",
  ]);
  // TCP port 1 on loopback: nothing listens there, so the core's ad request fails immediately.
  const DEAD_ENDPOINT = "http://127.0.0.1:1/";
  const SLOT_EVENT_AVAILABLE = 0;
  const SLOT_EVENT_PLAY = 1;
  const STYLE_ID = "qadblock-style";
  const AD_SELECTORS = [
    '[data-testid="home-ads-container"]',
    '[data-testid="home-ad-card"]',
    '[data-testid="embedded-ad"]',
    '[data-testid="embedded-ad-carousel"]',
    '[data-testid="ad-companion-card"]',
    '[data-testid="standalone-video-ad-player"]',
    '[data-testid="video-player-ad-wrapper"]',
    '[data-testid="survey-ad"]',
    '[data-testid="sponsored-recommendation-modal-trigger"]',
    '[data-testid="leavebehind-advertiser"]',
    '[data-testid="home-dsa-message-banner"]',
    "#leaderboard-ad-element",
  ];

  let config = loadConfig();
  // UI (Amethyst's QAdBlock panel) listens to "change" instead of polling status().
  const events = new EventTarget();
  const notify = () => events.dispatchEvent(new Event("change"));
  const state = {
    started: false,
    active: false,
    paid: null,
    overrideSet: false,
    endpointPatched: false, // core keeps it until Spotify restarts (see README, "Uninstall")
    slotSubs: [],
    songListener: null,
    psUnsub: null,
    lastClear: new Map(),
    stats: { slotClears: 0, adTracks: 0, skips: 0, errors: 0 },
    apis: {},
  };

  function loadConfig() {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}") };
    } catch {
      return { ...DEFAULTS };
    }
  }

  function saveConfig(patch) {
    config = { ...config, ...patch };
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch {
      // storage full or unavailable: the setting just won't persist
    }
  }

  const log = (...args) => {
    if (config.debug) console.log("[QAdBlock]", ...args);
  };
  const fail = (where, error) => {
    state.stats.errors++;
    if (config.debug) console.warn(`[QAdBlock] ${where}:`, error);
  };
  // Calls a possibly-missing internal method; swallows sync and async failures.
  function attempt(where, fn) {
    try {
      const result = fn();
      if (result && typeof result.then === "function") result.then(undefined, (error) => fail(where, error));
      return result;
    } catch (error) {
      fail(where, error);
      return undefined;
    }
  }

  function resolveApis() {
    const platform = window.Spicetify?.Platform;
    const ads = platform?.AdManagers;
    const productState = platform?.ProductStateAPI;
    state.apis = {
      productState,
      productStateRaw: productState?.productStateApi,
      ads,
      core: ads?.inStreamApi?.adsCoreConnector || ads?.audio?.inStreamApi?.adsCoreConnector,
      player: platform?.PlayerAPI,
    };
    return state.apis;
  }

  // A paid plan never gets touched. "product" is the mapped "type" key (free/open/premium/...).
  function isPaid(values) {
    if (!values) return null;
    if (values.catalogue === "premium") return true;
    const product = String(values.product || values.type || "");
    if (product === "free" || product === "open") return false;
    if (/premium|family|duo|student|basic/.test(product)) return true;
    return values.catalogue === "free" ? false : null;
  }

  function isAdItem(item) {
    return Boolean(item && (item.metadata?.is_advertisement === "true" || item.type === "ad"));
  }

  // ---- layers ---------------------------------------------------------------------------------
  function applyOverride() {
    const raw = state.apis.productStateRaw;
    if (typeof raw?.putOverridesValues !== "function") return;
    attempt("putOverridesValues", () => raw.putOverridesValues({ pairs: { ads: "0" } }));
    state.overrideSet = true;
  }

  function removeOverride() {
    const raw = state.apis.productStateRaw;
    if (!state.overrideSet || typeof raw?.delOverridesValues !== "function") return;
    attempt("delOverridesValues", () => raw.delOverridesValues({ keys: ["ads"] }));
    state.overrideSet = false;
  }

  function disableManagers() {
    const ads = state.apis.ads;
    if (!ads) return;
    if (typeof ads.audio?.disable === "function") attempt("audio.disable", () => ads.audio.disable());
    if (typeof ads.vto?.manager?.disable === "function") attempt("vto.disable", () => ads.vto.manager.disable());
    if (typeof ads.leaderboard?.disableLeaderboard === "function") {
      attempt("leaderboard.disable", () => ads.leaderboard.disableLeaderboard());
    }
  }

  function patchEndpoints() {
    const core = state.apis.core;
    if (!config.endpoint || typeof core?.updateAdServerEndpoint !== "function") return;
    attempt("updateAdServerEndpoint", () => core.updateAdServerEndpoint([...SLOT_IDS], DEAD_ENDPOINT));
    state.endpointPatched = true;
  }

  function clearSlot(slotId, reason) {
    const core = state.apis.core;
    if (typeof core?.clearSlot !== "function") return;
    const now = performance.now();
    if (now - (state.lastClear.get(slotId) || -Infinity) < 250) return; // burst guard, not a timer
    state.lastClear.set(slotId, now);
    state.stats.slotClears++;
    log("clear slot", slotId, reason);
    attempt(`clearSlot ${slotId}`, () => core.clearSlot(slotId));
    if (reason !== "init") notify();
  }

  function subscribeSlots() {
    const core = state.apis.core;
    if (!config.slots || typeof core?.subscribeToSlot !== "function") return;
    for (const slotId of SLOT_IDS) {
      const sub = attempt(`subscribeToSlot ${slotId}`, () => core.subscribeToSlot(slotId, (message) => {
        const type = message?.adSlotEvent?.eventType ?? SLOT_EVENT_AVAILABLE;
        if (type === SLOT_EVENT_AVAILABLE || type === SLOT_EVENT_PLAY) clearSlot(slotId, type === SLOT_EVENT_PLAY ? "play" : "available");
      }));
      state.slotSubs.push(sub);
      clearSlot(slotId, "init");
    }
  }

  function unsubscribeSlots() {
    for (const sub of state.slotSubs) {
      // The core returns either a subscription object or a promise of one.
      Promise.resolve(sub).then((s) => s?.cancel?.(), () => {});
    }
    state.slotSubs = [];
    state.lastClear.clear();
  }

  function onSongChange() {
    const item = window.Spicetify?.Player?.data?.item;
    if (!isAdItem(item)) return;
    state.stats.adTracks++;
    log("ad item reached the player", item?.uri);
    notify();
    clearSlot("stream", "ad-item");
    clearSlot("preroll", "ad-item");
    if (!config.skip) return;
    const player = state.apis.player;
    if (typeof player?.skipToNext === "function") {
      state.stats.skips++;
      attempt("skipToNext", () => player.skipToNext());
    }
  }

  function addSongListener() {
    if (state.songListener || typeof Spicetify?.Player?.addEventListener !== "function") return;
    state.songListener = onSongChange;
    Spicetify.Player.addEventListener("songchange", state.songListener);
  }

  function removeSongListener() {
    if (!state.songListener) return;
    attempt("removeEventListener", () => Spicetify.Player.removeEventListener("songchange", state.songListener));
    state.songListener = null;
  }

  function addStyle() {
    if (!config.css || document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `${AD_SELECTORS.join(",\n")} { display: none !important; }`;
    document.head.append(style);
  }

  function removeStyle() {
    document.getElementById(STYLE_ID)?.remove();
  }

  // ---- lifecycle ------------------------------------------------------------------------------
  function activate() {
    if (state.active) return;
    state.active = true;
    log("activating (free account or forceActive)");
    applyOverride();
    disableManagers();
    patchEndpoints();
    subscribeSlots();
    addSongListener();
    addStyle();
    onSongChange(); // an ad may already be loaded at startup
    notify();
  }

  function deactivate() {
    if (!state.active) return;
    state.active = false;
    log("deactivating");
    removeOverride(); // Spotify re-enables its ad managers from the real product state
    unsubscribeSlots();
    removeSongListener();
    removeStyle();
    notify();
  }

  function onProductState(values) {
    const paid = isPaid(values);
    if (paid !== null && paid !== state.paid) {
      state.paid = paid;
      notify();
    }
    const shouldRun = config.enabled && (config.forceActive || state.paid === false);
    if (shouldRun && !state.active) activate();
    else if (!shouldRun && state.active) deactivate();
    else if (shouldRun && values?.ads === "1" && state.overrideSet) {
      // Spotify rewrote "ads" (e.g. product state refresh): put the override back once.
      log("ads flag came back, re-applying override");
      applyOverride();
    }
  }

  function start() {
    if (state.started) return;
    const apis = resolveApis();
    if (typeof apis.productState?.subValues !== "function" || typeof apis.productState?.getValues !== "function") {
      console.warn("[QAdBlock] ProductStateAPI not found; this Spotify version is not supported. Nothing was changed.");
      return;
    }
    state.started = true;
    notify();
    state.psUnsub = apis.productState.subValues(onProductState);
    apis.productState.getValues().then(onProductState, (error) => fail("getValues", error));
    log(`v${VERSION} started`, {
      core: Boolean(apis.core), ads: Boolean(apis.ads), raw: Boolean(apis.productStateRaw),
    });
  }

  // ---- public API (DevTools console: qadblock.status()) ----------------------------------------
  // Re-evaluates after a settings change; layers are re-applied so toggles take effect at once.
  function reevaluate() {
    if (!state.started) return;
    if (state.active) deactivate();
    attempt("re-evaluate", () => state.apis.productState.getValues().then(onProductState));
  }

  const api = Object.freeze({
    version: VERSION,
    events,
    layers: Object.freeze(["endpoint", "slots", "skip", "css"]),
    status() {
      return {
        version: VERSION,
        started: state.started,
        active: state.active,
        paidAccount: state.paid,
        overrideSet: state.overrideSet,
        endpointPatched: state.endpointPatched,
        slotSubscriptions: state.slotSubs.length,
        stats: { ...state.stats },
        config: { ...config },
        apis: Object.fromEntries(Object.entries(state.apis).map(([k, v]) => [k, Boolean(v)])),
      };
    },
    setEnabled(on) {
      saveConfig({ enabled: Boolean(on) });
      reevaluate();
      notify();
    },
    setDebug(on) {
      saveConfig({ debug: Boolean(on) });
      notify();
    },
    configure(patch) {
      const layerChanged = Object.keys(patch || {}).some((key) => key !== "debug" && patch[key] !== config[key]);
      saveConfig(patch || {});
      if (layerChanged) reevaluate();
      notify();
      return { ...config };
    },
    // Undo everything this session did and forget the settings. The ad-server endpoint override
    // lives in the Spotify core until the client restarts (it is never written to disk).
    uninstall() {
      deactivate();
      if (typeof state.psUnsub === "function") attempt("unsubscribe", state.psUnsub);
      state.psUnsub = null;
      state.started = false;
      try {
        localStorage.removeItem(CONFIG_KEY);
      } catch {
        // ignore
      }
      notify();
      return { restartRecommended: state.endpointPatched };
    },
  });
  window.qadblock = api;

  // Event-driven bootstrap: Spicetify fires platformLoaded once (or calls us at once if it already did).
  if (window.Spicetify?.Events?.platformLoaded?.on) {
    Spicetify.Events.platformLoaded.on(start);
  } else {
    console.warn("[QAdBlock] Spicetify.Events is unavailable (Spicetify too old); QAdBlock did not start.");
  }
})();
