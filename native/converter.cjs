const { spawn, execFile } = require("node:child_process");
const { createReadStream, createWriteStream } = require("node:fs");
const { mkdtemp, stat, unlink, rmdir, readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");
const { createInterface } = require("node:readline");
const { pipeline } = require("node:stream/promises");
const { promisify } = require("node:util");

const probe = promisify(execFile);
const origin = "https://xpui.app.spotify.com";
const host = "127.0.0.1";
const gpu = [
  "-c:v", "av1_nvenc", "-preset", "p4", "-tune", "hq", "-rc", "vbr",
  "-cq", "21", "-b:v", "0", "-maxrate", "24M", "-bufsize", "48M",
  "-spatial-aq", "1", "-rc-lookahead", "12",
];
const cpu = [
  "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-row-mt", "1",
  "-deadline", "good", "-cpu-used", "5", "-crf", "20", "-b:v", "0",
];

function transcode(ffmpeg, input, output, job, signal, decoder, encoder) {
  signal.throwIfAborted();
  const task = spawn(ffmpeg, [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
    "-nostats", "-stats_period", "0.5", "-progress", "pipe:1", ...decoder,
    "-i", input, "-map", "0:V:0", "-an", "-sn", "-dn",
    ...encoder, "-fps_mode", "passthrough", output,
  ], { windowsHide: true, signal, stdio: ["ignore", "pipe", "ignore"] });

  const events = createInterface({ input: task.stdout });
  events.on("line", (line) => {
    if (line.startsWith("out_time_us=") && job.duration > 0) {
      const progress = Number(line.slice("out_time_us=".length)) / 1e6 / job.duration;
      if (Number.isFinite(progress)) job.progress = Math.max(job.progress, Math.min(0.98, progress));
    }
  });
  return new Promise((resolve, reject) => {
    let launchError;
    task.on("error", (error) => { launchError = error; });
    task.on("close", (code) => {
      events.close();
      if (launchError) reject(launchError);
      else if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited with code ${code}`));
    });
  });
}

async function encode(config, input, output, job, signal, acceptAv1) {
  const ffprobe = join(dirname(config.ffmpeg), "ffprobe.exe");
  const { stdout } = await probe(ffprobe, [
    "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", input,
  ], { windowsHide: true, signal });
  job.duration = Number(stdout.trim());

  const attempts = acceptAv1 ? [
    { decoder: ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"], encoder: gpu, engine: "gpu" },
    { decoder: [], encoder: gpu, engine: "gpu" },
  ] : [];
  attempts.push({ decoder: [], encoder: cpu, engine: "cpu" });

  for (const { decoder, encoder, engine } of attempts) {
    job.engine = engine;
    job.progress = 0;
    try {
      await transcode(config.ffmpeg, input, output, job, signal, decoder, encoder);
      return;
    } catch (error) {
      signal.throwIfAborted();
      if (engine === "cpu") throw error;
    }
  }
}

function sendJson(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(data));
}

async function start() {
  const config = JSON.parse(await readFile(join(__dirname, "config.json"), "utf8"));
  const address = `${host}:${config.port}`;
  let active;
  const server = createServer(async (request, response) => {
    if (request.headers.host !== address || request.headers.origin !== origin) {
      response.writeHead(403).end();
      return;
    }
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Amethyst-Token");
    response.setHeader("Access-Control-Allow-Private-Network", "true");
    response.setHeader("Cache-Control", "no-store");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    if (request.headers["x-amethyst-token"] !== config.token) {
      response.writeHead(403).end();
      return;
    }
    if (request.method === "GET" && request.url === "/health") {
      sendJson(response, 200, { version: 1 });
      return;
    }

    const url = new URL(request.url, `http://${address}`);
    const route = /^\/(convert|progress)\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (request.method === "GET" && route?.[1] === "progress" && active?.id === route[2]) {
      sendJson(response, 200, { engine: active.engine, progress: active.progress });
      return;
    }
    if (request.method !== "POST" || route?.[1] !== "convert") {
      response.writeHead(404).end();
      return;
    }
    if (active) {
      response.writeHead(409).end();
      return;
    }

    const job = active = { id: route[2], engine: null, progress: 0 };
    const controller = new AbortController();
    const { signal } = controller;
    response.on("close", () => {
      if (!response.writableFinished) controller.abort();
    });
    let directory, input, output;
    try {
      directory = await mkdtemp(join(tmpdir(), "amethyst-video-"));
      input = join(directory, "input");
      output = join(directory, "wallpaper.webm");
      await pipeline(request, createWriteStream(input), { signal });
      await encode(config, input, output, job, signal, url.searchParams.get("av1") === "1");
      const { size } = await stat(output);
      response.writeHead(200, {
        "Content-Type": "video/webm",
        "Content-Length": size,
      });
      await pipeline(createReadStream(output), response, { signal });
    } catch {
      if (!response.headersSent && !response.destroyed) response.writeHead(422).end();
    } finally {
      if (input) await unlink(input).catch(() => {});
      if (output) await unlink(output).catch(() => {});
      if (directory) await rmdir(directory).catch(() => {});
      active = null;
    }
  });
  server.listen(config.port, host);
}

start().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
