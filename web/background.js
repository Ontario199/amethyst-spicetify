const audioPage = "audio.html";
const spotifyOrigin = "https://open.spotify.com";
const actionTitle = "Amethyst Web: свечение под музыку";
let switching = false;

function publishAudioState(tabId, enabled) {
  chrome.tabs.sendMessage(tabId, { type: "amethyst-audio-state", enabled }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: enabled ? "ON" : "" }).catch(() => {});
  chrome.action.setTitle({
    tabId, title: enabled ? "Выключить свечение Amethyst" : actionTitle,
  }).catch(() => {});
}

async function shortcut() {
  const commands = await chrome.commands.getAll();
  return commands.find(({ name }) => name === "_execute_action")?.shortcut || "";
}

async function activeCapture() {
  return (await chrome.tabCapture.getCapturedTabs()).find(({ status }) =>
    status === "active" || status === "pending");
}

async function openAudioPage() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(audioPage)],
  });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url: audioPage,
      reasons: ["USER_MEDIA"],
      justification: "Analyze the Spotify tab audio and play it through the browser.",
    });
  }
}

function isSpotifyTab(tab) {
  return tab?.id != null && tab.url && new URL(tab.url).origin === spotifyOrigin;
}

async function toggleAudio(tab) {
  if (switching) return { state: "busy" };
  const tabId = tab.id;
  switching = true;
  try {
    const active = await activeCapture();
    if (active?.tabId === tabId) {
      await chrome.runtime.sendMessage({ target: "amethyst-audio", action: "stop", tabId });
      return { state: "off" };
    }

    let streamId;
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch (error) {
      console.warn("Amethyst: could not request tab audio", error);
      return { state: "permission", shortcut: await shortcut() };
    }
    if (active) {
      await chrome.runtime.sendMessage({ target: "amethyst-audio", action: "stop", tabId: active.tabId });
    }

    await openAudioPage();
    const result = await chrome.runtime.sendMessage({ target: "amethyst-audio", action: "start", tabId, streamId });
    if (!result?.ok) throw new Error(result?.error);
    publishAudioState(tabId, true);
    return { state: "on" };
  } catch (error) {
    console.warn("Amethyst: tab audio is unavailable", error);
    return { state: "error", shortcut: await shortcut() };
  } finally {
    switching = false;
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!isSpotifyTab(tab)) return;
  const result = await toggleAudio(tab);
  if (result.state === "error" || result.state === "permission") {
    chrome.tabs.sendMessage(tab.id, { type: "amethyst-audio-error", ...result }).catch(() => {});
    chrome.action.setBadgeText({ tabId: tab.id, text: "!" }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target === "amethyst-web-audio" && sender.frameId === 0 && isSpotifyTab(sender.tab)) {
    if (message.action === "toggle") {
      toggleAudio(sender.tab).then(reply, () => reply({ state: "error" }));
      return true;
    }
    if (message.action === "status") {
      activeCapture().then(
        (active) => reply({ state: active?.tabId === sender.tab.id ? "on" : "off" }),
        () => reply({ state: "error" }),
      );
      return true;
    }
    return;
  }
  if (sender.url !== chrome.runtime.getURL(audioPage) || message?.target !== "amethyst-background") return;
  if (message.action === "bands") {
    chrome.tabs.sendMessage(message.tabId, { type: "amethyst-audio-bands", levels: message.levels }).catch(() => {});
  } else if (message.action === "stopped") {
    publishAudioState(message.tabId, false);
  }
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== "loading") return;
  chrome.tabCapture.getCapturedTabs().then((captures) => {
    if (captures.some((tab) => tab.tabId === tabId)) {
      return chrome.runtime.sendMessage({ target: "amethyst-audio", action: "stop", tabId });
    }
  }).catch(() => {});
});
