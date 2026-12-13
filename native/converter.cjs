const { spawn, execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } = require("node:fs");
const { mkdtemp, stat, unlink, rmdir, readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { basename, dirname, join } = require("node:path");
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

// Minimal Windows WASAPI Loopback + 512-pt FFT (24 logarithmic bands, auto-gain, 30 Hz).
// Built by setup or on the first subscription using Windows' .NET Framework 4 csc.exe.
const WASAPI_CS_SOURCE = `using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AmethystAudio
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumeratorComObject { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        int NotImpl1();
        [PreserveSig]
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig]
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig]
        int Initialize(int ShareMode, int StreamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
        [PreserveSig]
        int GetBufferSize(out uint pNumBufferFrames);
        [PreserveSig]
        int GetStreamLatency(out long phnsLatency);
        [PreserveSig]
        int GetCurrentPadding(out uint pNumPaddingFrames);
        [PreserveSig]
        int IsFormatSupported(int ShareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        [PreserveSig]
        int GetMixFormat(out IntPtr ppDeviceFormat);
        [PreserveSig]
        int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        [PreserveSig]
        int Start();
        [PreserveSig]
        int Stop();
        [PreserveSig]
        int Reset();
        [PreserveSig]
        int SetEventHandle(IntPtr eventHandle);
        [PreserveSig]
        int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig]
        int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        [PreserveSig]
        int ReleaseBuffer(uint NumFramesRead);
        [PreserveSig]
        int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    class Program
    {
        const int FFT_SIZE = 512;
        const int BANDS = 24;
        static readonly double[] window = new double[FFT_SIZE];
        static readonly double[] re = new double[FFT_SIZE];
        static readonly double[] im = new double[FFT_SIZE];
        static readonly float[] ring = new float[FFT_SIZE];
        static readonly int[] bitRev = new int[FFT_SIZE];
        static readonly double[] twR = new double[FFT_SIZE];
        static readonly double[] twI = new double[FFT_SIZE];
        static int ringPos = 0;

        static void InitTables()
        {
            for (int i = 0; i < FFT_SIZE; i++)
                window[i] = 0.5 * (1.0 - Math.Cos(2.0 * Math.PI * i / (FFT_SIZE - 1)));
            int j = 0;
            for (int i = 0; i < FFT_SIZE; i++)
            {
                bitRev[i] = j;
                int m = FFT_SIZE >> 1;
                while (m >= 1 && j >= m) { j -= m; m >>= 1; }
                j += m;
            }
            for (int len = 2; len <= FFT_SIZE; len <<= 1)
            {
                int half = len >> 1;
                double ang = -2.0 * Math.PI / len;
                for (int k = 0; k < half; k++)
                {
                    twR[half + k] = Math.Cos(ang * k);
                    twI[half + k] = Math.Sin(ang * k);
                }
            }
        }

        static void FFT(double[] r, double[] imArr)
        {
            for (int i = 0; i < FFT_SIZE; i++)
            {
                int j = bitRev[i];
                if (i < j)
                {
                    double tr = r[i]; r[i] = r[j]; r[j] = tr;
                    double ti = imArr[i]; imArr[i] = imArr[j]; imArr[j] = ti;
                }
            }
            for (int len = 2; len <= FFT_SIZE; len <<= 1)
            {
                int half = len >> 1;
                for (int i = 0; i < FFT_SIZE; i += len)
                {
                    for (int k = 0; k < half; k++)
                    {
                        int u = i + k, v = u + half;
                        double wR = twR[half + k], wI = twI[half + k];
                        double vR = r[v] * wR - imArr[v] * wI;
                        double vI = r[v] * wI + imArr[v] * wR;
                        r[v] = r[u] - vR; imArr[v] = imArr[u] - vI;
                        r[u] += vR; imArr[u] += vI;
                    }
                }
            }
        }

        static int Main()
        {
            InitTables();
            Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
            Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");

            var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
            IMMDevice device;
            if (enumerator.GetDefaultAudioEndpoint(0, 0, out device) != 0 || device == null)
                return 1;

            object objClient;
            if (device.Activate(ref IID_IAudioClient, 23, IntPtr.Zero, out objClient) != 0 || objClient == null)
                return 2;
            var client = (IAudioClient)objClient;

            IntPtr fmtPtr;
            if (client.GetMixFormat(out fmtPtr) != 0 || fmtPtr == IntPtr.Zero)
                return 3;
            var fmt = (WAVEFORMATEX)Marshal.PtrToStructure(fmtPtr, typeof(WAVEFORMATEX));
            int channels = Math.Max(1, (int)fmt.nChannels);
            int sampleRate = Math.Max(8000, (int)fmt.nSamplesPerSec);
            int bytesPerSample = Math.Max(2, fmt.wBitsPerSample / 8);
            bool isFloat = fmt.wFormatTag == 3 || (fmt.wFormatTag == 0xFFFE && fmt.wBitsPerSample == 32);

            if (client.Initialize(0, 0x00020000, 1000000, 0, fmtPtr, IntPtr.Zero) != 0)
                return 4;
            Marshal.FreeCoTaskMem(fmtPtr);

            object objCap;
            if (client.GetService(ref IID_IAudioCaptureClient, out objCap) != 0 || objCap == null)
                return 5;
            var cap = (IAudioCaptureClient)objCap;

            if (client.Start() != 0)
                return 6;

            double[] smooth = new double[BANDS];
            double[] raw = new double[BANDS];
            double[] tilt = new double[BANDS];
            int[] binEdges = new int[BANDS + 1];
            double minF = 45.0, maxF = Math.Min(12000.0, sampleRate * 0.45);
            for (int b = 0; b <= BANDS; b++)
            {
                double f = minF * Math.Pow(maxF / minF, (double)b / BANDS);
                int bin = (int)Math.Round(f * FFT_SIZE / sampleRate);
                if (bin < 1) bin = 1;
                if (bin >= FFT_SIZE / 2) bin = FFT_SIZE / 2 - 1;
                binEdges[b] = bin;
            }
            for (int b = 0; b < BANDS; b++)
                tilt[b] = (1.0 + 1.6 * ((double)b / BANDS)) / (FFT_SIZE * 0.5);

            const string ZERO_FRAME = "[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]";
            var sb = new StringBuilder(128);
            byte[] tmpBytes = new byte[65536];
            double autoGain = 0.08;
            int silentTicks = 0;
            bool allZero = false;

            while (true)
            {
                uint packetLen = 0;
                bool gotAudio = false;
                while (cap.GetNextPacketSize(out packetLen) == 0 && packetLen > 0)
                {
                    IntPtr dataPtr;
                    uint frames, flags;
                    ulong devPos, qpcPos;
                    if (cap.GetBuffer(out dataPtr, out frames, out flags, out devPos, out qpcPos) != 0)
                        break;
                    try
                    {
                        bool silent = (flags & 0x2) != 0;
                        int totalBytes = (int)frames * channels * bytesPerSample;
                        if (silent || dataPtr == IntPtr.Zero)
                        {
                            for (uint f = 0; f < frames; f++)
                            {
                                ring[ringPos] = 0f;
                                ringPos = (ringPos + 1) & (FFT_SIZE - 1);
                            }
                        }
                        else
                        {
                            gotAudio = true;
                            if (totalBytes > tmpBytes.Length) tmpBytes = new byte[totalBytes];
                            Marshal.Copy(dataPtr, tmpBytes, 0, totalBytes);
                            for (int f = 0; f < frames; f++)
                            {
                                float sum = 0f;
                                int frameOff = f * channels * bytesPerSample;
                                for (int c = 0; c < channels; c++)
                                {
                                    int off = frameOff + c * bytesPerSample;
                                    if (isFloat && bytesPerSample == 4)
                                        sum += BitConverter.ToSingle(tmpBytes, off);
                                    else if (bytesPerSample == 2)
                                        sum += BitConverter.ToInt16(tmpBytes, off) / 32768f;
                                }
                                ring[ringPos] = sum / channels;
                                ringPos = (ringPos + 1) & (FFT_SIZE - 1);
                            }
                        }
                    }
                    finally
                    {
                        cap.ReleaseBuffer(frames);
                    }
                }

                // Idle silence fast-path: skip FFT and sleep longer when output is completely silent
                if (!gotAudio && allZero)
                {
                    silentTicks++;
                    if (silentTicks >= 45)
                    {
                        if ((silentTicks % 3) == 0)
                        {
                            try { Console.WriteLine(ZERO_FRAME); } catch { break; }
                        }
                        Thread.Sleep(100);
                        continue;
                    }
                }
                else if (gotAudio)
                {
                    silentTicks = 0;
                }

                for (int i = 0; i < FFT_SIZE; i++)
                {
                    int idx = (ringPos + i) & (FFT_SIZE - 1);
                    re[i] = ring[idx] * window[i];
                    im[i] = 0.0;
                }
                FFT(re, im);

                double framePeak = 0.0;
                for (int b = 0; b < BANDS; b++)
                {
                    int lo = binEdges[b];
                    int hi = Math.Max(lo + 1, binEdges[b + 1]);
                    double acc2 = 0.0;
                    for (int k = lo; k < hi; k++)
                    {
                        double mag2 = re[k] * re[k] + im[k] * im[k];
                        if (mag2 > acc2) acc2 = mag2;
                    }
                    raw[b] = Math.Sqrt(acc2) * tilt[b];
                    if (raw[b] > framePeak) framePeak = raw[b];
                }

                if (gotAudio && framePeak > 0.002)
                {
                    autoGain = Math.Max(0.03, autoGain * 0.96 + framePeak * 0.06);
                    if (framePeak > autoGain) autoGain = framePeak * 0.85;
                }
                else
                {
                    autoGain = Math.Max(0.05, autoGain * 0.99);
                }

                double invGain = 1.0 / Math.Max(0.02, autoGain);
                bool anyNonZero = false;
                sb.Length = 0;
                sb.Append('[');
                for (int b = 0; b < BANDS; b++)
                {
                    double scaled = raw[b] * invGain;
                    double norm = scaled >= 1.0 ? 1.0 : (scaled <= 0.0 ? 0.0 : Math.Pow(scaled, 0.72));
                    smooth[b] = norm > smooth[b] ? smooth[b] * 0.35 + norm * 0.65 : smooth[b] * 0.78 + norm * 0.22;
                    if (smooth[b] < 0.002) smooth[b] = 0.0;
                    int val = (int)Math.Round(smooth[b] * 255.0);
                    if (val > 0) anyNonZero = true;
                    if (val > 255) val = 255;
                    if (b > 0) sb.Append(',');
                    sb.Append(val);
                }
                sb.Append(']');
                allZero = !anyNonZero;
                try { Console.WriteLine(sb.ToString()); } catch { break; }
                Thread.Sleep(33);
            }
            return 0;
        }
    }
}
`;

function findCsc() {
  if (process.platform !== "win32") return null;
  const windir = process.env.WINDIR || process.env.SystemRoot || "C:\\Windows";
  const candidates = [
    join(windir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    join(windir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

let audioExePath = null;
let audioBuildPromise = null;

function ensureAudioExe(directory = __dirname) {
  if (audioExePath && existsSync(audioExePath)) return Promise.resolve(audioExePath);
  if (audioBuildPromise) return audioBuildPromise;
  audioBuildPromise = new Promise((resolve, reject) => {
    const csc = findCsc();
    if (!csc) {
      reject(new Error("Windows .NET csc.exe not found"));
      return;
    }
    const tag = createHash("sha256").update(WASAPI_CS_SOURCE).digest("hex").slice(0, 12);
    const exe = join(directory, `audio-${tag}.exe`);
    if (existsSync(exe)) {
      audioExePath = exe;
      resolve(exe);
      return;
    }
    const csFile = join(directory, "audio.cs");
    try {
      mkdirSync(directory, { recursive: true });
      for (const name of readdirSync(directory)) {
        if (/^audio-[a-f0-9]{12}\.exe$/.test(name) && name !== basename(exe)) {
          try { unlinkSync(join(directory, name)); } catch {}
        }
      }
      writeFileSync(csFile, WASAPI_CS_SOURCE, "utf8");
    } catch (error) {
      reject(error);
      return;
    }
    execFile(
      csc,
      ["/nologo", "/optimize+", "/target:exe", `/out:${exe}`, csFile],
      { windowsHide: true, timeout: 60000 },
      (error) => {
        if (error || !existsSync(exe)) {
          reject(error || new Error("Failed to compile audio helper"));
          return;
        }
        audioExePath = exe;
        resolve(exe);
      },
    );
  }).finally(() => {
    audioBuildPromise = null;
  });
  return audioBuildPromise;
}

const audioClients = new Set();
let audioProc = null;
let audioRestartTimer = null;

function stopAudioCapture() {
  if (audioRestartTimer) {
    clearTimeout(audioRestartTimer);
    audioRestartTimer = null;
  }
  if (audioProc) {
    const proc = audioProc;
    audioProc = null;
    try { proc.kill(); } catch {}
  }
}

async function startAudioCapture() {
  if (audioProc || audioClients.size === 0) return;
  let exe;
  try {
    exe = await ensureAudioExe();
  } catch {
    for (const res of [...audioClients]) {
      audioClients.delete(res);
      if (!res.writableEnded) res.end();
    }
    return;
  }
  if (audioProc || audioClients.size === 0) return;
  const proc = spawn(exe, [], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  audioProc = proc;
  let carry = "";
  proc.stdout.on("data", (chunk) => {
    carry += chunk.toString("utf8");
    let nl;
    while ((nl = carry.indexOf("\n")) >= 0) {
      const line = carry.slice(0, nl).trim();
      carry = carry.slice(nl + 1);
      if (!line || line[0] !== "[") continue;
      const payload = line + "\n";
      for (const res of [...audioClients]) {
        if (res.destroyed || res.writableEnded) {
          audioClients.delete(res);
          continue;
        }
        // Drop stale frames for lagging clients instead of queuing audio latency
        if (res.writableLength > 4096) continue;
        try {
          res.write(payload);
        } catch {
          audioClients.delete(res);
        }
      }
      if (audioClients.size === 0) {
        stopAudioCapture();
        break;
      }
    }
  });
  const onStop = () => {
    if (audioProc === proc) audioProc = null;
    if (audioClients.size > 0 && !audioRestartTimer) {
      audioRestartTimer = setTimeout(() => {
        audioRestartTimer = null;
        startAudioCapture();
      }, 2000);
    }
  };
  proc.on("exit", onStop);
  proc.on("error", onStop);
}

process.on("exit", stopAudioCapture);
process.on("SIGINT", () => { stopAudioCapture(); process.exit(0); });
process.on("SIGTERM", () => { stopAudioCapture(); process.exit(0); });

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
  if (process.argv[2] === "--prepare-audio") {
    await ensureAudioExe(join(process.env.LOCALAPPDATA, "AmethystConverter"));
    return;
  }
  const config = JSON.parse(await readFile(join(__dirname, "config.json"), "utf8"));
  const address = `${host}:${config.port}`;
  const hasFfmpeg = Boolean(config.ffmpeg && existsSync(config.ffmpeg));
  const hasAudio = Boolean(findCsc());
  const capabilities = [];
  if (hasFfmpeg) capabilities.push("convert");
  if (hasAudio) capabilities.push("audio");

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
      sendJson(response, 200, { version: 2, capabilities });
      return;
    }
    if (request.method === "GET" && request.url === "/audio/stream") {
      if (!hasAudio) {
        sendJson(response, 503, { error: "WASAPI audio capture is unavailable" });
        return;
      }
      response.writeHead(200, {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store",
        "Connection": "keep-alive",
      });
      response.flushHeaders?.();
      audioClients.add(response);
      const cleanup = () => {
        audioClients.delete(response);
        if (audioClients.size === 0) stopAudioCapture();
      };
      // The GET request can complete before the streaming response is closed.
      response.once("close", cleanup);
      startAudioCapture();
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
    if (!hasFfmpeg) {
      sendJson(response, 503, { error: "FFmpeg is not configured" });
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
