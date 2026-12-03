importScripts("ffmpeg-core.js");

self.onmessage = async ({ data: file }) => {
  try {
    const ffmpeg = await createFFmpegCore();
    ffmpeg.FS.mkdir("/input");
    // Read the original in place instead of copying the entire file into WASM memory.
    ffmpeg.FS.mount(ffmpeg.FS.filesystems.WORKERFS, {
      blobs: [{ name: "video", data: file }],
    }, "/input");

    let lastError = "";
    ffmpeg.setLogger(({ type, message }) => {
      if (type === "stderr" && message.trim()) lastError = message;
    });
    ffmpeg.setProgress(({ progress }) => self.postMessage({ type: "progress", progress }));
    self.postMessage({ type: "ready" });

    const output = "/wallpaper.webm";
    const exitCode = ffmpeg.exec(
      "-v", "error", "-i", "/input/video", "-map", "0:V:0", "-an", "-sn", "-dn",
      "-vf", "fps='min(source_fps,30)',scale=w='min(iw,1600)':h='min(ih,900)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear",
      "-c:v", "libvpx", "-pix_fmt", "yuv420p", "-deadline", "realtime", "-cpu-used", "8",
      "-crf", "20", "-b:v", "3M", output,
    );
    if (exitCode !== 0) throw new Error(lastError || `FFmpeg exited with code ${exitCode}`);

    const bytes = ffmpeg.FS.readFile(output);
    if (!bytes.length) throw new Error("FFmpeg produced an empty file");
    self.postMessage({ type: "done", bytes }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ type: "error", message: String(error) });
  }
};
