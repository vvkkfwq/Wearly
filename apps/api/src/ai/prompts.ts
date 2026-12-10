import type { Category, TagSummary } from './types.ts'

const CATEGORY_HINTS: Record<Category, { zh: string; en: string; isApparel: boolean }> = {
  top: { zh: '上衣', en: 'upper-body top (shirt, tee, blouse, sweater, cardigan, knitwear)', isApparel: true },
  bottom: { zh: '下装', en: 'lower-body garment (trousers, jeans, shorts, or skirt)', isApparel: true },
  dress: { zh: '连衣裙', en: 'one-piece dress or jumpsuit', isApparel: true },
  outer: { zh: '外套', en: 'outerwear (coat, jacket, blazer, trench coat, or vest)', isApparel: true },
  shoes: { zh: '鞋', en: 'pair of shoes or footwear', isApparel: false },
  bag: { zh: '包', en: 'bag, handbag, backpack, or tote', isApparel: false },
  accessory: { zh: '配饰', en: 'fashion accessory (hat, scarf, belt, sunglasses, or jewelry)', isApparel: false },
}

export function buildStudioShotPrompt(category?: Category): string {
  const hint = category ? CATEGORY_HINTS[category] : undefined
  const targetInstruction = hint
    ? `Extract ONLY the ${hint.en} (${hint.zh}) from the input photo, even if a person is wearing multiple garments or holding other items. Completely remove the person, body parts, hangers, background, and all other garments.`
    : 'Extract ONLY the single primary garment or fashion item from the input photo, whether it is worn on a person, hanging, or laid flat. Completely remove the person, body parts, hangers, background, and any secondary items.'

  const presentationInstruction = hint && !hint.isApparel
    ? 'Present the extracted item in a clean, crisp, upright studio product view centered on a fully transparent background with soft even studio lighting.'
    : 'Present apparel as a neat micro-3D studio flat-lay centered on a fully transparent background, naturally preserving realistic silhouette, drape, waist taper, ruching, seams, texture, and fabric color. For shoes, bags, or accessories, present a clean upright studio product view.'

  return [
    targetInstruction,
    presentationInstruction,
    'Faithfully preserve the original garment color, material, pattern, buttons, zippers, pockets, and structural details without altering colors or adding new elements.',
    'Do NOT invent, hallucinate, or add any brand logos, neck labels, size tags, watermarks, props, shadows on a floor, or text that are not clearly present on the original item.',
    'Output strictly on a clean 100% transparent alpha background.',
  ].join(' ')
}

export const RECOGNIZE_JSON_SCHEMA = {
  name: 'garment_recognition',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      category: {
        type: ['string', 'null'],
        enum: ['top', 'bottom', 'dress', 'outer', 'shoes', 'bag', 'accessory', null],
      },
      matchedExistingTags: {
        type: 'array',
        items: { type: 'string' },
      },
      suggestedNewTags: {
        type: 'array',
        items: { type: 'string' },
      },
      profile: {
        type: 'object',
        properties: {
          colors: { type: 'array', items: { type: 'string' } },
          material: { type: 'string' },
          fit: { type: 'string' },
          season: {
            type: 'array',
            items: { type: 'string', enum: ['spring', 'summer', 'autumn', 'winter'] },
          },
          style: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
        },
        required: ['colors', 'material', 'fit', 'season', 'style', 'summary'],
        additionalProperties: false,
      },
    },
    required: ['category', 'matchedExistingTags', 'suggestedNewTags', 'profile'],
    additionalProperties: false,
  },
} as const

export function buildRecognizePrompt(existingTags: readonly TagSummary[]): string {
  const topTagNames = existingTags.slice(0, 100).map((tag) => tag.name)
  return [
    '请识别图片中的主体衣物或配饰，并返回严格的 JSON 结构：',
    '1. category：从 top（上衣）、bottom（下装）、dress（连衣裙）、outer（外套）、shoes（鞋）、bag（包）、accessory（配饰）中选一项，无法判断则返回 null。',
    `2. matchedExistingTags：优先从用户衣橱已有标签列表中精准选择适用的标签原名（不得自造不存在的名称）。已有标签列表：${JSON.stringify(topTagNames)}。`,
    '3. suggestedNewTags：仅当已有标签无法覆盖关键风格/场景/季节特征时，补充 0-3 个简洁中文新标签（每个不超过 20 字，避免与已有标签重复）。',
    '4. profile：用简洁中文填写 colors（1-6 个主要颜色）、material（主要材质，不超过 40 字）、fit（版型剪裁，不超过 40 字）、season（从 spring/summer/autumn/winter 中选择适用季节）、style（1-6 个风格关键词）、summary（一句不超过 120 字的外观概述）。',
  ].join('\n')
}
