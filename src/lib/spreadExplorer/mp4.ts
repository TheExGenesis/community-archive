// Client-side H.264 MP4 encoder for Twitter/X-compatible square videos.
// Primary path: WebCodecs VideoEncoder (H.264) + mp4-muxer (fastStart moov,
// encodes faster than real time and works even in background tabs).
// Fallback path: MediaRecorder targeting MP4/H.264 where supported.

import { ArrayBufferTarget, Muxer } from 'mp4-muxer'

const AVC_CODECS = [
  'avc1.640028', // High Profile Level 4.0
  'avc1.4d0028', // Main Profile Level 4.0
  'avc1.42001f', // Baseline Profile Level 3.1
  'avc1.42E01E', // Constrained Baseline Level 3.0
]

const RECORDER_MP4_MIMES = [
  'video/mp4;codecs=avc1.640028',
  'video/mp4;codecs=avc1.4d0028',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
]

export type Mp4ExportOptions = {
  canvas: HTMLCanvasElement
  width: number
  height: number
  fps: number
  animSec: number
  holdSec: number
  renderAtProgress: (progress01: number) => void
  onProgress?: (pct: number) => void
  isAborted: () => boolean
}

async function pickWebCodecsConfig(
  width: number,
  height: number,
  fps: number,
): Promise<VideoEncoderConfig | null> {
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined'
  ) {
    return null
  }
  const accelModes: HardwareAcceleration[] = [
    'prefer-hardware',
    'no-preference',
  ]
  for (const hardwareAcceleration of accelModes) {
    for (const codec of AVC_CODECS) {
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: 4_500_000,
        framerate: fps,
        hardwareAcceleration,
        avc: { format: 'avc' },
      }
      try {
        const res = await VideoEncoder.isConfigSupported(cfg)
        if (res.supported) return res.config ?? cfg
      } catch {
        // try next codec
      }
    }
  }
  return null
}

async function encodeWithWebCodecs(
  opts: Mp4ExportOptions,
  config: VideoEncoderConfig,
): Promise<Blob | null> {
  const {
    canvas,
    width,
    height,
    fps,
    animSec,
    holdSec,
    renderAtProgress,
    onProgress,
    isAborted,
  } = opts
  const animFrames = Math.max(2, Math.round(animSec * fps))
  const holdFrames = Math.max(1, Math.round(holdSec * fps))
  const totalFrames = animFrames + holdFrames
  const frameDurationUs = Math.round(1_000_000 / fps)

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  })

  let encodeErr: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeErr = err instanceof Error ? err : new Error(String(err))
    },
  })

  try {
    encoder.configure(config)
    let lastPct = -1
    for (let i = 0; i < totalFrames; i++) {
      if (isAborted()) return null
      if (encodeErr) throw encodeErr

      const progress = i < animFrames ? i / (animFrames - 1) : 1
      renderAtProgress(progress)

      const timestamp = Math.round((i * 1_000_000) / fps)
      const frame = new VideoFrame(canvas, {
        timestamp,
        duration: frameDurationUs,
      })
      try {
        encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 })
      } finally {
        frame.close()
      }

      while (encoder.encodeQueueSize > 8) {
        if (isAborted()) return null
        if (encodeErr) throw encodeErr
        await new Promise((r) => setTimeout(r, 8))
      }

      if (i % 4 === 0 || i === totalFrames - 1) {
        const pct = Math.min(99, Math.round(((i + 1) / totalFrames) * 100))
        if (pct !== lastPct) {
          lastPct = pct
          onProgress?.(pct)
        }
        await new Promise((r) => setTimeout(r, 0))
      }
    }

    await encoder.flush()
    if (encodeErr) throw encodeErr
    if (isAborted()) return null
    muxer.finalize()
    return new Blob([target.buffer], { type: 'video/mp4' })
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }
}

async function encodeWithMediaRecorderMp4(
  opts: Mp4ExportOptions,
): Promise<Blob | null> {
  const {
    canvas,
    fps,
    animSec,
    holdSec,
    renderAtProgress,
    onProgress,
    isAborted,
  } = opts
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  ) {
    return null
  }
  const mimeType = RECORDER_MP4_MIMES.find((m) =>
    MediaRecorder.isTypeSupported(m),
  )
  if (!mimeType) return null

  renderAtProgress(0)
  const stream = canvas.captureStream(fps)
  const chunks: Blob[] = []
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 4_500_000,
  })
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data)
  }
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve()
    recorder.onerror = (ev) =>
      reject(
        (ev as unknown as { error?: Error }).error ||
          new Error('MediaRecorder error'),
      )
  })

  try {
    const animMs = animSec * 1000
    const totalMs = (animSec + holdSec) * 1000
    recorder.start(250)
    const startMs = performance.now()
    let lastPct = -1
    await new Promise<void>((resolve) => {
      const step = (now: number) => {
        if (isAborted()) {
          resolve()
          return
        }
        const elapsed = now - startMs
        renderAtProgress(Math.min(1, elapsed / animMs))
        const pct = Math.min(99, Math.round((elapsed / totalMs) * 100))
        if (pct !== lastPct) {
          lastPct = pct
          onProgress?.(pct)
        }
        if (elapsed >= totalMs) {
          resolve()
          return
        }
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
    if (recorder.state !== 'inactive') recorder.stop()
    await stopped
    if (isAborted()) return null
    return new Blob(chunks, { type: 'video/mp4' })
  } finally {
    stream.getTracks().forEach((tr) => tr.stop())
  }
}

/**
 * Render and encode a Twitter/X-compatible H.264 MP4 Blob from a canvas.
 * Returns null if aborted. Throws if the browser cannot encode H.264 MP4.
 */
export async function exportCanvasToMp4(
  opts: Mp4ExportOptions,
): Promise<Blob | null> {
  const webCodecsCfg = await pickWebCodecsConfig(
    opts.width,
    opts.height,
    opts.fps,
  )
  if (webCodecsCfg) {
    return encodeWithWebCodecs(opts, webCodecsCfg)
  }
  const fallback = await encodeWithMediaRecorderMp4(opts)
  if (fallback || opts.isAborted()) return fallback
  throw new Error(
    'MP4 export needs a browser with H.264 support (Chrome, Safari, or Edge).',
  )
}
