import { displayUri, type Item } from './types'

const loadedUris = new Set<string>()

/** 生成单品当前生效成图的唯一渲染键。 */
export function imageKey(item: Pick<Item, 'id' | 'originalUri' | 'cutoutUri'>): string {
  return `${item.id}:${displayUri(item)}`
}

/** 记录本会话内已成功完成解码展示的图片地址。 */
export function markUriLoaded(uri: string): void {
  if (uri) loadedUris.add(uri)
}

/** 判断图片地址在本会话内是否已完成加载，用于列表切换与详情进入时零闪烁直出。 */
export function isUriLoaded(uri: string): boolean {
  return Boolean(uri && loadedUris.has(uri))
}

/** 退出登录或会话失效时清空会话级已加载记录。 */
export function clearLoadedUris(): void {
  loadedUris.clear()
}
