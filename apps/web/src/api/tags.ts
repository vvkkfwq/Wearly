import type { Tag } from '@/domain/types'
import { jsonBody, readJson, requireOk } from './http'

function tagPath(id: string) {
  return `/api/tags/${encodeURIComponent(id)}`
}

export async function listTags(): Promise<Tag[]> {
  return readJson<Tag[]>(await fetch('/api/tags'))
}

export async function createTag(name: string): Promise<Tag> {
  return readJson<Tag>(await fetch('/api/tags', jsonBody('POST', { name })))
}

export async function renameTag(id: string, name: string): Promise<Tag> {
  return readJson<Tag>(await fetch(tagPath(id), jsonBody('PATCH', { name })))
}

export async function deleteTag(id: string): Promise<void> {
  requireOk(await fetch(tagPath(id), { method: 'DELETE' }))
}
