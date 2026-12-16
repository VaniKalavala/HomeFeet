// Shrink a builder's ad video in the browser before it is uploaded, so big
// phone videos (up to VIDEO_PICK_MAX_MB) fit the server's 50 MB limit.
// Re-encodes to MP4 (H.264 + AAC) at 1080p or 720p with a bitrate sized to
// the video's length. Videos already under KEEP_AS_IS_MB are left alone.
// mediabunny is loaded only when a video actually needs compressing.

export const VIDEO_UPLOAD_MAX_MB = 50; // server limit (backend/routes/ads.js)
export const VIDEO_PICK_MAX_MB = 500; // largest video a builder can choose
const KEEP_AS_IS_MB = 20;
const TARGET_MB = 40; // aim below the 50 MB limit (MP4 overhead, bitrate drift)
const AUDIO_BPS = 128_000;
const MB = 1024 * 1024;

const cannot = (why: string) => new Error(`${why} Please upload a video under ${VIDEO_UPLOAD_MAX_MB} MB, or try again in Chrome or Edge on a computer.`);

// Bitrate and short-side size for a video of this length.
export const videoPlan = (durationSec: number) => {
  const budget = Math.floor((TARGET_MB * 8 * 1_000_000) / Math.max(1, durationSec)) - AUDIO_BPS;
  if (budget >= 3_500_000) return { shortSide: 1080, bitrate: Math.min(budget, 4_500_000) };
  return { shortSide: 720, bitrate: Math.max(600_000, Math.min(budget, 3_000_000)) };
};

export const compressAdVideo = async (file: File, onProgress: (percent: number) => void): Promise<File> => {
  if (file.size <= KEEP_AS_IS_MB * MB) return file;
  if (file.size > VIDEO_PICK_MAX_MB * MB) throw new Error(`That video is larger than ${VIDEO_PICK_MAX_MB} MB. Please trim it or choose a shorter video.`);
  const fits = file.size <= VIDEO_UPLOAD_MAX_MB * MB;
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') {
    if (fits) return file;
    throw cannot('This browser cannot compress videos.');
  }

  const mb = await import('mediabunny');
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('This file has no video in it. Choose an MP4 or MOV video.');
    const duration = await input.computeDuration();
    const aac = await mb.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: AUDIO_BPS });

    // One encode at a given plan; null when this browser can't do it.
    const encode = async (plan: { shortSide: number; bitrate: number }, from: number, span: number) => {
      const w = track.displayWidth, h = track.displayHeight;
      const scale = Math.min(1, plan.shortSide / Math.min(w, h)); // never upscale
      const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
      const width = even(w * scale), height = even(h * scale);
      if (!(await mb.canEncodeVideo('avc', { width, height, bitrate: plan.bitrate }))) return null;
      const target = new mb.BufferTarget();
      const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
      const conversion = await mb.Conversion.init({
        input, output, tracks: 'primary',
        video: { codec: 'avc', width, height, fit: 'contain', bitrate: plan.bitrate, forceTranscode: true },
        // Without an AAC encoder, keep the original sound only if it is already AAC.
        audio: aac ? { codec: 'aac', bitrate: AUDIO_BPS } : { codec: 'aac' }
      });
      const lost = conversion.discardedTracks.find((d) => d.track.type === 'video' || d.track.type === 'audio');
      if (!conversion.isValid || lost) {
        if (fits) return null;
        throw cannot(lost?.track.type === 'audio' ? 'This browser cannot keep the video\'s sound while compressing it.' : 'This browser cannot read this video format.');
      }
      conversion.onProgress = (p) => onProgress(Math.min(99, Math.round(from + p * span)));
      await conversion.execute();
      return target.buffer;
    };

    const plan = videoPlan(duration);
    let buffer = await encode(plan, 0, 100);
    if (buffer === null) {
      if (fits) return file;
      throw cannot('This browser cannot compress videos to MP4.');
    }
    // Very busy footage can overshoot the bitrate: one more, smaller pass.
    if (buffer && buffer.byteLength > VIDEO_UPLOAD_MAX_MB * MB) {
      const ratio = (TARGET_MB * MB * 0.85) / buffer.byteLength;
      buffer = await encode({ shortSide: 720, bitrate: Math.max(400_000, Math.floor(Math.min(plan.bitrate, 3_000_000) * ratio)) }, 50, 50);
    }
    onProgress(100);

    if (!buffer) throw cannot('Compressing the video failed.');
    if (fits && buffer.byteLength >= file.size) return file; // compressing didn't help
    if (buffer.byteLength > VIDEO_UPLOAD_MAX_MB * MB) throw new Error(`Even after compressing, the video is larger than ${VIDEO_UPLOAD_MAX_MB} MB. Please trim it to under 2 minutes.`);
    return new File([buffer], `${file.name.replace(/\.[^.]+$/, '') || 'video'}.mp4`, { type: 'video/mp4' });
  } catch (err: any) {
    if (fits && !(err instanceof Error && /no video in it/.test(err.message))) return file;
    throw err instanceof Error && /MB|browser|video/i.test(err.message) ? err : cannot('Compressing the video failed.');
  } finally {
    input.dispose?.();
  }
};
