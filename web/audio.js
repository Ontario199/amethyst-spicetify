let capture;
let tabBeingOpened;
let version = 0;

function send(action, tabId, levels) {
  chrome.runtime.sendMessage({ target: "amethyst-background", action, tabId, levels }).catch(() => {});
}

function stopCapture() {
  if (!capture) return;
  const { tabId, stream, context, timer } = capture;
  capture = undefined;
  clearInterval(timer);
  for (const track of stream.getTracks()) track.stop();
  context.close().catch(() => {});
  send("stopped", tabId);
}

async function startCapture(tabId, streamId) {
  stopCapture();
  const attempt = ++version;
  tabBeingOpened = tabId;
  const context = new AudioContext();
  let stream;
  let resumeTimer;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
      video: false,
    });
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = .55;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -25;
    source.connect(context.destination);
    source.connect(analyser);
    await Promise.race([
      context.resume(),
      new Promise((_, reject) => {
        resumeTimer = setTimeout(() => reject(new Error("Audio output did not start")), 1200);
      }),
    ]);
    if (attempt !== version) throw new Error("Audio capture was cancelled");

    const bins = new Uint8Array(analyser.frequencyBinCount);
    const binWidth = context.sampleRate / analyser.fftSize;
    const edges = Array.from({ length: 13 }, (_, index) =>
      Math.min(bins.length - 1, Math.max(1, Math.round(45 * (12000 / 45) ** (index / 12) / binWidth))));
    let quiet = false;
    const timer = setInterval(() => {
      analyser.getByteFrequencyData(bins);
      const levels = edges.slice(0, -1).map((start, index) => {
        let peak = 0;
        const end = Math.max(start + 1, edges[index + 1]);
        for (let bin = start; bin < end; bin++) peak = Math.max(peak, bins[bin]);
        return (peak / 255) ** 1.4;
      });
      const silent = levels.every((level) => level === 0);
      if (!quiet || !silent) send("bands", tabId, levels);
      quiet = silent;
    }, 50);
    const active = { tabId, stream, context, timer };
    capture = active;
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", () => { if (capture === active) stopCapture(); }, { once: true });
    }
  } catch (error) {
    for (const track of stream?.getTracks() ?? []) track.stop();
    context.close().catch(() => {});
    throw error;
  } finally {
    clearTimeout(resumeTimer);
    if (attempt === version) tabBeingOpened = undefined;
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message?.target !== "amethyst-audio") return;
  if (message.action === "stop") {
    if (!message.tabId || message.tabId === capture?.tabId || message.tabId === tabBeingOpened) {
      version++;
      tabBeingOpened = undefined;
      stopCapture();
    }
    reply({ ok: true });
  } else if (message.action === "start") {
    startCapture(message.tabId, message.streamId).then(
      () => reply({ ok: true }),
      (error) => reply({ ok: false, error: error.message }),
    );
    return true;
  }
});
