export type AiProviderName = 'ark'

export type Category = 'top' | 'bottom' | 'dress' | 'outer' | 'shoes' | 'bag' | 'accessory'

export const VALID_CATEGORIES: ReadonlySet<Category> = new Set([
  'top',
  'bottom',
  'dress',
  'outer',
  'shoes',
  'bag',
  'accessory',
])

export type Season = 'spring' | 'summer' | 'autumn' | 'winter'

export interface AiProfile {
  colors: string[]
  material: string
  fit: string
  season: Season[]
  style: string[]
  summary: string
}

export interface TagSummary {
  id: string
  name: string
  norm: string
}

export interface RecognizeGarmentResult {
  category: Category | null
  matchedTagIds: string[]
  suggestedNewTags: string[]
  aiProfile: AiProfile | null
}

export interface GenerateStudioShotInput {
  jpeg: Buffer
  category?: Category
  signal: AbortSignal
}

export interface RecognizeGarmentInput {
  jpeg: Buffer
  existingTags: readonly TagSummary[]
  signal: AbortSignal
}

export interface AiProvider {
  generateStudioShot(input: GenerateStudioShotInput): Promise<Buffer>
  recognizeGarment(input: RecognizeGarmentInput): Promise<RecognizeGarmentResult>
}
