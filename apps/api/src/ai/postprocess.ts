import sharp from 'sharp'
import { AiError } from './config.ts'

// 限制 libvips 缓存与线程数，保证 4 核 4 GB 主机内存可控。
sharp.cache(false)
sharp.concurrency(2)

const MAX_INPUT_PIXELS = 4096 * 4096
const ALPHA_THRESHOLD = 16
const MAX_STUDIO_SIDE = 1280
export const MAX_STUDIO_WEBP_BYTES = 2 * 1024 * 1024

export interface PostprocessOptions {
  maxBytes?: number
}

function isValidWebp(buffer: Buffer): boolean {
  return (
    buffer.length >= 20 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP' &&
    buffer.readUInt32LE(4) === buffer.length - 8
  )
}

export async function postprocessStudioPng(
  png: Buffer,
  options: PostprocessOptions = {},
): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? MAX_STUDIO_WEBP_BYTES
  let width: number
  let height: number
  let alpha: Buffer

  try {
    const decoded = sharp(png, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
    const metadata = await decoded.metadata()
    if (metadata.channels !== 4 || !metadata.width || !metadata.height) {
      throw new AiError('ai_failed', 502, 'Studio PNG is missing alpha channel')
    }
    const extracted = await decoded
      .clone()
      .extractChannel(3)
      .raw()
      .toBuffer({ resolveWithObject: true })
    width = extracted.info.width
    height = extracted.info.height
    alpha = extracted.data
  } catch (error) {
    if (error instanceof AiError) throw error
    throw new AiError('ai_failed', 502, 'Failed to decode Studio PNG')
  }

  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width
    for (let x = 0; x < width; x++) {
      if (alpha[rowOffset + x] >= ALPHA_THRESHOLD) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    throw new AiError('ai_failed', 502, 'Studio PNG is fully transparent')
  }

  const cropW = maxX - minX + 1
  const cropH = maxY - minY + 1
  const pad = Math.max(1, Math.round(0.05 * Math.max(cropW, cropH)))
  const paddedW = cropW + pad * 2
  const paddedH = cropH + pad * 2

  let webp: Buffer
  try {
    // sharp 单管线默认在 resize 之后才执行 extend，需要缩放时通过 raw buffer 显式保证先扩边再缩放。
    const padded = sharp(png, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .extract({ left: minX, top: minY, width: cropW, height: cropH })
      .extend({
        top: pad,
        bottom: pad,
        left: pad,
        right: pad,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })

    if (Math.max(paddedW, paddedH) > MAX_STUDIO_SIDE) {
      const { data, info } = await padded.raw().toBuffer({ resolveWithObject: true })
      webp = await sharp(data, {
        raw: { width: info.width, height: info.height, channels: info.channels },
      })
        .resize({
          width: MAX_STUDIO_SIDE,
          height: MAX_STUDIO_SIDE,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 95, alphaQuality: 100 })
        .toBuffer()
    } else {
      webp = await padded
        .webp({ quality: 95, alphaQuality: 100 })
        .toBuffer()
    }
  } catch {
    throw new AiError('ai_failed', 502, 'Failed to encode Studio WebP')
  }

  if (!isValidWebp(webp) || webp.length > maxBytes) {
    throw new AiError('ai_failed', 502, 'Studio WebP output invalid or exceeds size limit')
  }
  return webp
}
