/** 品类。搭配拼图中的构图规则见 puzzleLayout.ts */
export type Category =
  | 'top'        // 上衣
  | 'bottom'     // 下装（裤 / 半身裙）
  | 'dress'      // 连衣裙
  | 'outer'      // 外套
  | 'shoes'      // 鞋
  | 'bag'        // 包
  | 'accessory'  // 配饰（帽 / 围巾 / 首饰 / 腰带）

/** 去背景的处理状态 */
export type CutoutStatus = 'pending' | 'done' | 'failed'

/** 当前生效透明成图的来源 */
export type ImageSource = 'cutout' | 'studio'

export type AiProviderName = 'ark'

export interface WardrobeSettings {
  aiEnabled: boolean
  aiProvider: AiProviderName | null
  aiStudioDefault: boolean
  aiRecognizeDefault: boolean
  cutoutEnabled: boolean
}

/** 根据服务端设置计算录入时是否自动生成 AI 棚拍图 */
export function effectiveAiStudioDefault(settings: WardrobeSettings): boolean {
  return settings.aiEnabled && settings.aiStudioDefault
}

/** 根据服务端设置计算录入时是否自动执行 AI 识图建议 */
export function effectiveAiRecognizeDefault(settings: WardrobeSettings): boolean {
  return settings.aiEnabled && settings.aiRecognizeDefault
}

export interface RecognizeResult {
  category: Category | null
  matchedTagIds: string[]
  suggestedNewTags: string[]
}

export interface Tag {
  id: string
  wardrobeId: string
  name: string
  createdAt: number
  itemCount: number
  archivedItemCount: number
  outfitCount: number
}

export interface Item {
  id: string
  wardrobeId: string
  category: Category
  /** 旧单品的原图。新单品的兼容地址指向同一张成图。 */
  originalUri: string
  /** 去背景结果。派生数据，可随时对原图重跑 */
  cutoutUri: string | null
  cutoutStatus: CutoutStatus
  imageSource?: ImageSource
  canRetryCutout?: boolean
  canGenerateStudio?: boolean
  /** 已移出衣橱。软删除——历史搭配仍完整展示 */
  archived: boolean
  createdAt: number
  tagIds: string[]
}

export interface Outfit {
  id: string
  wardrobeId: string
  /** 至少 1 件 */
  itemIds: string[]
  favorite: boolean
  createdAt: number
  tagIds: string[]
}

/** 渲染单品时一律用这个，去背景未完成或失败时回落到原图 */
export function displayUri(item: Pick<Item, 'originalUri' | 'cutoutUri'>): string {
  return item.cutoutUri ?? item.originalUri
}
