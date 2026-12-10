import { randomUUID } from 'node:crypto'
import { open, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'

export interface SavedPhotoPair {
  originalKey: string
  cutoutKey: string
}

export interface SavePhotoOptions {
  syncFile?: (handle: FileHandle) => Promise<void>
}

export function isValidWebp(buffer: Buffer): boolean {
  return (
    buffer.length >= 20 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP' &&
    buffer.readUInt32LE(4) === buffer.length - 8
  )
}

async function writeExclusiveFile(
  path: string,
  bytes: Uint8Array,
  createdPaths: string[],
  syncFile?: (handle: FileHandle) => Promise<void>,
): Promise<void> {
  const handle = await open(path, 'wx', 0o600)
  // 独占创建成功后立即登记，保证后续写盘或刷盘半途报错也能清理半截文件，且绝不误删同名旧文件。
  createdPaths.push(path)
  try {
    await handle.writeFile(bytes)
    if (syncFile) await syncFile(handle)
    else await handle.sync()
  } finally {
    await handle.close()
  }
}

export async function saveCutout<T>(
  directory: string,
  bytes: Uint8Array,
  publish: (key: string) => T,
  options?: SavePhotoOptions,
): Promise<T> {
  const key = `${randomUUID()}.webp`
  const path = join(directory, key)
  const createdPaths: string[] = []
  try {
    // 发布前先写完文件，备份才能读取数据库引用的每张照片。
    await writeExclusiveFile(path, bytes, createdPaths, options?.syncFile)
    return publish(key)
  } catch (error) {
    for (const created of createdPaths) {
      await rm(created, { force: true }).catch(console.error)
    }
    throw error
  }
}

export async function savePhotoWithCutout<T>(
  directory: string,
  originalJpeg: Uint8Array,
  cutoutWebp: Uint8Array,
  publish: (keys: SavedPhotoPair) => T,
  options?: SavePhotoOptions,
): Promise<T> {
  const originalKey = `${randomUUID()}.jpg`
  const cutoutKey = `${randomUUID()}.webp`
  const originalPath = join(directory, originalKey)
  const cutoutPath = join(directory, cutoutKey)
  const createdPaths: string[] = []
  try {
    // 发布前先写完原图与成图，保证数据库记录与快照引用始终一致。
    await writeExclusiveFile(originalPath, originalJpeg, createdPaths, options?.syncFile)
    await writeExclusiveFile(cutoutPath, cutoutWebp, createdPaths, options?.syncFile)
    return publish({ originalKey, cutoutKey })
  } catch (error) {
    for (const created of createdPaths) {
      await rm(created, { force: true }).catch(console.error)
    }
    throw error
  }
}
