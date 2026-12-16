// Add the campaign's cover image to the end of its ad video ("end card"):
// the video plays as uploaded, then the cover is shown for END_CARD_SECONDS
// (sound goes quiet). Done in the browser with mediabunny; the result is an
// MP4 (H.264 + AAC) sized to stay under the 50 MB upload limit.

export const END_CARD_SECONDS = 3;
const TARGET_MB = 40;
const AUDIO_BPS = 128_000;
const FPS = 30;
const MB = 1024 * 1024;

const loadImage = async (url: string) => {
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`cover image HTTP ${res.status}`);
  return createImageBitmap(await res.blob());
};

const makeCanvas = (w: number, h: number): OffscreenCanvas | HTMLCanvasElement => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
};

// The cover, whole, on a blurred and darkened copy of itself filling the frame.
const drawCover = (ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, img: ImageBitmap, w: number, h: number) => {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const cover = Math.max(w / img.width, h / img.height);
  ctx.save();
  ctx.filter = 'blur(40px) brightness(0.55)';
  ctx.drawImage(img, (w - img.width * cover) / 2, (h - img.height * cover) / 2, img.width * cover, img.height * cover);
  ctx.restore();
  if (!('filter' in ctx) || ctx.filter === 'none') { ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, w, h); }
  const fit = Math.min(w / img.width, h / img.height);
  ctx.drawImage(img, (w - img.width * fit) / 2, (h - img.height * fit) / 2, img.width * fit, img.height * fit);
};

export const addEndCard = async (video: Blob, coverUrl: string, onProgress: (percent: number) => void, name = 'video.mp4'): Promise<File> => {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') throw new Error('This browser cannot edit videos.');
  const mb = await import('mediabunny');
  const cover = await loadImage(coverUrl);
  const input = new mb.Input({ source: new mb.BlobSource(video), formats: mb.ALL_FORMATS });
  try {
    const vTrack = await input.getPrimaryVideoTrack();
    if (!vTrack) throw new Error('The file has no video in it.');
    const aTrack = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
    const width = even(vTrack.displayWidth), height = even(vTrack.displayHeight);
    const total = duration + END_CARD_SECONDS;
    const bitrate = Math.max(800_000, Math.min(4_500_000, Math.floor((TARGET_MB * 8 * 1_000_000) / total) - AUDIO_BPS));
    if (!(await mb.canEncodeVideo('avc', { width, height, bitrate }))) throw new Error('This browser cannot make MP4 videos.');
    if (aTrack && !(await mb.canDecode(await aTrack.getCodec() ?? 'aac'))) throw new Error('This browser cannot read the video\'s sound.');
    const audioOk = !aTrack || await mb.canEncodeAudio('aac', { numberOfChannels: aTrack.numberOfChannels, sampleRate: aTrack.sampleRate, bitrate: AUDIO_BPS });
    if (!audioOk) throw new Error('This browser cannot keep the video\'s sound.');

    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
    const target = new mb.BufferTarget();
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const videoOut = new mb.CanvasSource(canvas, { codec: 'avc', bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(videoOut, { frameRate: FPS });
    const audioOut = aTrack ? new mb.AudioSampleSource({ codec: 'aac', bitrate: AUDIO_BPS }) : null;
    if (audioOut) output.addAudioTrack(audioOut);
    await output.start();

    const sink = new mb.CanvasSink(vTrack, { width, height, fit: 'contain' });
    const start = await vTrack.getFirstTimestamp();
    const video = (async () => {
      let end = 0;
      for await (const frame of sink.canvases()) {
        ctx.drawImage(frame.canvas as CanvasImageSource, 0, 0, width, height);
        const t = Math.max(0, frame.timestamp - start);
        await videoOut.add(t, frame.duration);
        end = Math.max(end, t + frame.duration);
        onProgress(Math.min(95, Math.round((end / total) * 100)));
      }
      drawCover(ctx, cover, width, height);
      for (let i = 0; i < END_CARD_SECONDS * FPS; i++) await videoOut.add(end + i / FPS, 1 / FPS, i === 0 ? { keyFrame: true } : undefined);
      videoOut.close();
    })();
    const audio = (async () => {
      if (!aTrack || !audioOut) return;
      let end = 0; let channels = aTrack.numberOfChannels; let rate = aTrack.sampleRate;
      for await (const sample of new mb.AudioSampleSink(aTrack).samples()) {
        const t = Math.max(0, sample.timestamp - start);
        channels = sample.numberOfChannels; rate = sample.sampleRate;
        if (t !== sample.timestamp) sample.setTimestamp(t);
        await audioOut.add(sample);
        end = Math.max(end, t + sample.duration);
        sample.close();
      }
      // Silence under the end card, up to where the video ends.
      const silentSecs = Math.max(0, duration - start - end) + END_CARD_SECONDS;
      const frames = Math.round(silentSecs * rate);
      const step = rate; // one second at a time
      for (let f = 0; f < frames; f += step) {
        const n = Math.min(step, frames - f);
        const silence = new mb.AudioSample({ data: new Float32Array(n * channels), format: 'f32-planar', numberOfChannels: channels, sampleRate: rate, timestamp: end + f / rate });
        await audioOut.add(silence);
        silence.close();
      }
      audioOut.close();
    })();
    await Promise.all([video, audio]);
    await output.finalize();
    onProgress(100);
    const buffer = target.buffer;
    if (!buffer) throw new Error('Making the video failed.');
    if (buffer.byteLength > 50 * MB) throw new Error('The video with its cover page is larger than 50 MB.');
    return new File([buffer], `${name.replace(/\.[^.]+$/, '') || 'video'}-cover.mp4`, { type: 'video/mp4' });
  } finally {
    cover.close();
    input.dispose?.();
  }
};
