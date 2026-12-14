import { categoryDef } from './categories'
import type { Category, Item } from './types'

export type PuzzleAlign = 'center' | 'top' | 'bottom'
export type PuzzleDepth = 'base' | 'mid' | 'hero'

export interface PuzzlePiece {
  item: Item
  left: number
  top: number
  width: number
  height: number
  zIndex: number
  align: PuzzleAlign
  depth: PuzzleDepth
  /** 同品类被截断的隐藏件数，仅主位件携带，用于「+N」角标 */
  hidden: number
}

export interface PuzzleLayoutOptions {
  /** 紧凑模式（搭配列表与单品关联卡片）：上衣与配饰最多展示 2 件微叠穿；非紧凑模式按领域上限最多展示 3 件 */
  dense?: boolean
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

type AccentKind = 'accessory' | 'bag' | 'shoes'

interface AccentSlot {
  kind: AccentKind
  items: Item[]
  hidden: number
}

// 前景主搭（top / bottom / dress）始终位于最上层，外套与鞋包配饰居侧翼辅层
const Z_TOP = 12
const Z_TOP2 = 11
const Z_TOP3 = 10
const Z_MAIN = 9
const Z_OUTER = 6
const Z_BAG = 5
const Z_ACC = 5
const Z_ACC2 = 4
const Z_ACC3 = 3
const Z_SHOES = 3

function depthFor(zIndex: number): PuzzleDepth {
  if (zIndex >= Z_MAIN) return 'hero'
  if (zIndex >= Z_OUTER) return 'mid'
  return 'base'
}

/** 按杂志平铺原型计算每件单品在 4:5 画布上的百分比坐标与叠放层级。 */
export function layoutOutfit(items: Item[], options?: PuzzleLayoutOptions): PuzzlePiece[] {
  const byCat: Record<Category, Item[]> = {
    top: [],
    bottom: [],
    dress: [],
    outer: [],
    shoes: [],
    bag: [],
    accessory: [],
  }
  for (const item of items) {
    byCat[item.category]?.push(item)
  }

  const hasDress = byCat.dress.length > 0
  const tops = hasDress ? [] : byCat.top
  const bottoms = hasDress ? [] : byCat.bottom
  const dresses = byCat.dress
  const outers = byCat.outer
  const shoes = byCat.shoes
  const bags = byCat.bag
  const accessories = byCat.accessory

  const dense = Boolean(options?.dense)
  const topLimit = dense ? 2 : categoryDef('top').maxPerOutfit
  const accLimit = dense ? 2 : categoryDef('accessory').maxPerOutfit

  const keptTops = tops.slice(0, topLimit)
  const hiddenTops = Math.max(0, tops.length - keptTops.length)
  const keptAccs = accessories.slice(0, accLimit)
  const hiddenAccs = Math.max(0, accessories.length - keptAccs.length)
  const keptOuters = outers.slice(0, categoryDef('outer').maxPerOutfit)
  const hiddenOuter = Math.max(0, outers.length - keptOuters.length)
  const keptBottoms = bottoms.slice(0, categoryDef('bottom').maxPerOutfit)
  const hiddenBottom = Math.max(0, bottoms.length - keptBottoms.length)
  const keptDresses = dresses.slice(0, categoryDef('dress').maxPerOutfit)
  const hiddenDress = Math.max(0, dresses.length - keptDresses.length)
  const keptShoes = shoes.slice(0, categoryDef('shoes').maxPerOutfit)
  const hiddenShoes = Math.max(0, shoes.length - keptShoes.length)
  const keptBags = bags.slice(0, categoryDef('bag').maxPerOutfit)
  const hiddenBag = Math.max(0, bags.length - keptBags.length)

  const pieces: PuzzlePiece[] = []

  const pushPiece = (item: Item | undefined, box: Box, zIndex: number, align: PuzzleAlign, hidden = 0) => {
    if (!item) return
    pieces.push({
      item,
      ...box,
      zIndex,
      align,
      depth: depthFor(zIndex),
      hidden,
    })
  }

  const pushTopStack = (primaryBox: Box, stepX: number, align: PuzzleAlign) => {
    pushPiece(keptTops[0], primaryBox, Z_TOP, align, hiddenTops)
    if (keptTops[1]) {
      pushPiece(
        keptTops[1],
        {
          left: primaryBox.left + stepX,
          top: primaryBox.top + 2.5,
          width: primaryBox.width - 2,
          height: primaryBox.height - 2.5,
        },
        Z_TOP2,
        align,
      )
    }
    if (keptTops[2]) {
      const w3 = Math.max(primaryBox.width - 4, 22)
      const h3 = Math.max(primaryBox.height - 5, 22)
      pushPiece(
        keptTops[2],
        {
          left: Math.min(primaryBox.left + stepX * 1.85, 96 - w3),
          top: primaryBox.top + 5,
          width: w3,
          height: h3,
        },
        Z_TOP3,
        align,
      )
    }
  }

  const pushAccStack = (slot: AccentSlot, primaryBox: Box) => {
    pushPiece(slot.items[0], primaryBox, Z_ACC, 'center', slot.hidden)
    if (slot.items[1]) {
      pushPiece(
        slot.items[1],
        {
          left: Math.min(primaryBox.left + 3, 78),
          top: primaryBox.top + 5,
          width: Math.max(primaryBox.width - 4, 17),
          height: Math.max(primaryBox.height - 3, 14),
        },
        Z_ACC2,
        'center',
      )
    }
    if (slot.items[2]) {
      pushPiece(
        slot.items[2],
        {
          left: Math.min(primaryBox.left + 6, 80),
          top: primaryBox.top + 9,
          width: Math.max(primaryBox.width - 6, 15),
          height: Math.max(primaryBox.height - 5, 13),
        },
        Z_ACC3,
        'center',
      )
    }
  }

  const accents: AccentSlot[] = []
  if (keptAccs.length) accents.push({ kind: 'accessory', items: keptAccs, hidden: hiddenAccs })
  if (keptBags.length) accents.push({ kind: 'bag', items: keptBags, hidden: hiddenBag })
  if (keptShoes.length) accents.push({ kind: 'shoes', items: keptShoes, hidden: hiddenShoes })

  const placeRightAccents = (accentList: AccentSlot[], tight = false) => {
    const count = accentList.length
    if (count === 0) return

    if (count === 1) {
      const single = accentList[0]
      if (single.kind === 'shoes') {
        pushPiece(single.items[0], { left: 63, top: 73, width: 28, height: 18 }, Z_SHOES, 'bottom', single.hidden)
      } else if (single.kind === 'bag') {
        pushPiece(single.items[0], { left: 64, top: 42, width: 25, height: 21 }, Z_BAG, 'center', single.hidden)
      } else {
        pushAccStack(single, { left: 70, top: 24, width: 22, height: 18 })
      }
      return
    }

    if (count === 2) {
      const [a1, a2] = accentList
      if (a1.kind === 'accessory') {
        pushAccStack(a1, tight ? { left: 74, top: 24, width: 21, height: 19 } : { left: 71, top: 24, width: 22, height: 18 })
      } else {
        pushPiece(a1.items[0], { left: 65, top: 36, width: 25, height: 21 }, Z_BAG, 'center', a1.hidden)
      }

      if (a2.kind === 'shoes') {
        pushPiece(
          a2.items[0],
          tight ? { left: 69, top: 75, width: 26, height: 18 } : { left: 63, top: 73, width: 28, height: 18 },
          Z_SHOES,
          'bottom',
          a2.hidden,
        )
      } else {
        pushPiece(a2.items[0], { left: 65, top: 53, width: 25, height: 21 }, Z_BAG, 'center', a2.hidden)
      }
      return
    }

    const [accSlot, bagSlot, shoeSlot] = accentList
    pushAccStack(accSlot, { left: 72, top: 24, width: 22, height: 18 })
    pushPiece(bagSlot.items[0], { left: 68, top: 45, width: 24, height: 20 }, Z_BAG, 'center', bagSlot.hidden)
    pushPiece(shoeSlot.items[0], { left: 64, top: 74, width: 27, height: 18 }, Z_SHOES, 'bottom', shoeSlot.hidden)
  }

  // 原型 1：连衣裙（无外套）
  if (hasDress && keptOuters.length === 0) {
    const count = accents.length
    const dressLeft = count === 0 ? 18 : count >= 3 ? 8 : 9
    const dressWidth = count === 0 ? 64 : count === 1 ? 53 : count === 2 ? 52 : 51
    const dressTop = count === 0 ? 8 : 9
    const dressHeight = count === 0 ? 84 : 82
    pushPiece(keptDresses[0], { left: dressLeft, top: dressTop, width: dressWidth, height: dressHeight }, Z_MAIN, 'center', hiddenDress)
    placeRightAccents(accents)
    return pieces
  }

  // 原型 2：连衣裙 + 外套（左外套翼）
  if (hasDress && keptOuters.length > 0) {
    if (accents.length === 0) {
      pushPiece(keptOuters[0], { left: 10, top: 10, width: 36, height: 50 }, Z_OUTER, 'top', hiddenOuter)
      pushPiece(keptDresses[0], { left: 44, top: 10, width: 46, height: 80 }, Z_MAIN, 'center', hiddenDress)
      return pieces
    }

    if (accents.length === 1) {
      const single = accents[0]
      if (single.kind === 'shoes' || single.kind === 'bag') {
        pushPiece(keptOuters[0], { left: 8, top: 10, width: 35, height: 49 }, Z_OUTER, 'top', hiddenOuter)
        if (single.kind === 'shoes') {
          pushPiece(single.items[0], { left: 9, top: 73, width: 28, height: 18 }, Z_SHOES, 'bottom', single.hidden)
        } else {
          pushPiece(single.items[0], { left: 13, top: 64, width: 25, height: 21 }, Z_BAG, 'center', single.hidden)
        }
        pushPiece(keptDresses[0], { left: 40, top: 14, width: 48, height: 78 }, Z_MAIN, 'center', hiddenDress)
      } else {
        pushPiece(keptOuters[0], { left: 5, top: 10, width: 34, height: 49 }, Z_OUTER, 'top', hiddenOuter)
        pushPiece(keptDresses[0], { left: 30, top: 10, width: 46, height: 80 }, Z_MAIN, 'center', hiddenDress)
        pushAccStack(single, { left: 73, top: 24, width: 22, height: 18 })
      }
      return pieces
    }

    pushPiece(keptOuters[0], { left: 3, top: 10, width: 29, height: 46 }, Z_OUTER, 'top', hiddenOuter)
    pushPiece(keptDresses[0], { left: 32.5, top: 10, width: 38, height: 78 }, Z_MAIN, 'center', hiddenDress)

    const bagSlot = accents.find((a) => a.kind === 'bag')
    const accSlot = accents.find((a) => a.kind === 'accessory')
    const shoesSlot = accents.find((a) => a.kind === 'shoes')
    if (bagSlot) pushPiece(bagSlot.items[0], { left: 6.5, top: 64, width: 23, height: 19 }, Z_BAG, 'center', bagSlot.hidden)
    if (accSlot) pushAccStack(accSlot, { left: 74.5, top: 24, width: 21, height: 18 })
    if (shoesSlot) pushPiece(shoesSlot.items[0], { left: 71, top: 75, width: 25, height: 18 }, Z_SHOES, 'bottom', shoesSlot.hidden)
    return pieces
  }

  // 原型 3：分体 + 外套（左外套翼 + 同轴轻接）
  if (keptOuters.length > 0) {
    const hasBottom = keptBottoms.length > 0
    const hasTop = keptTops.length > 0
    const count = accents.length

    if (hasBottom) {
      if (count === 0) {
        pushPiece(keptOuters[0], { left: 9, top: 10, width: 32, height: 48 }, Z_OUTER, 'top', hiddenOuter)
        if (hasTop) pushTopStack({ left: 47, top: 9, width: 37, height: 35 }, 8, 'bottom')
        pushPiece(keptBottoms[0], { left: 45.5, top: 41.5, width: 40, height: 52.5 }, Z_MAIN, 'top', hiddenBottom)
        return pieces
      }

      if (count === 1) {
        const single = accents[0]
        if (single.kind === 'shoes' || single.kind === 'bag') {
          pushPiece(keptOuters[0], { left: 7, top: 12, width: 32, height: 45 }, Z_OUTER, 'top', hiddenOuter)
          if (single.kind === 'shoes') {
            pushPiece(single.items[0], { left: 9, top: 73, width: 28, height: 18 }, Z_SHOES, 'bottom', single.hidden)
          } else {
            pushPiece(single.items[0], { left: 11, top: 64, width: 24, height: 20 }, Z_BAG, 'center', single.hidden)
          }
          if (hasTop) pushTopStack({ left: 44, top: 14, width: 38, height: 32 }, 7, 'bottom')
          pushPiece(keptBottoms[0], { left: 41, top: 43.5, width: 44, height: 50.5 }, Z_MAIN, 'top', hiddenBottom)
          return pieces
        }

        pushPiece(keptOuters[0], { left: 3.5, top: 11, width: 29.5, height: 46 }, Z_OUTER, 'top', hiddenOuter)
        if (hasTop) pushTopStack({ left: 35.5, top: 9, width: 33, height: 35 }, 7, 'bottom')
        pushPiece(keptBottoms[0], { left: 33, top: 41.5, width: 38, height: 51.5 }, Z_MAIN, 'top', hiddenBottom)
        pushAccStack(single, { left: 74.5, top: 24, width: 21, height: 18 })
        return pieces
      }

      const bagSlot = accents.find((a) => a.kind === 'bag')
      const accSlot = accents.find((a) => a.kind === 'accessory')
      const shoesSlot = accents.find((a) => a.kind === 'shoes')

      pushPiece(keptOuters[0], { left: 3.5, top: 10, width: 29.5, height: bagSlot ? 46 : 47 }, Z_OUTER, 'top', hiddenOuter)
      if (bagSlot) pushPiece(bagSlot.items[0], { left: 7, top: 64, width: 23, height: 19 }, Z_BAG, 'center', bagSlot.hidden)

      if (keptTops.length > 1) {
        pushTopStack({ left: 35.5, top: 9, width: 32, height: 34 }, 7, 'bottom')
        pushPiece(keptBottoms[0], { left: 33.5, top: 41, width: 36, height: 51 }, Z_MAIN, 'top', hiddenBottom)
      } else {
        if (hasTop) pushTopStack({ left: 35.5, top: 9, width: 33, height: 35 }, 7, 'bottom')
        pushPiece(keptBottoms[0], { left: 34, top: 41.5, width: 36, height: 51 }, Z_MAIN, 'top', hiddenBottom)
      }

      if (accSlot) pushAccStack(accSlot, { left: 75, top: 24, width: 21, height: 17.5 })
      if (shoesSlot) pushPiece(shoesSlot.items[0], { left: 71, top: 75, width: 25, height: 18 }, Z_SHOES, 'bottom', shoesSlot.hidden)
      return pieces
    }

    // 外套但无下装
    const xShift = count > 0 ? 0 : 12
    pushPiece(keptOuters[0], { left: 6 + xShift, top: 12, width: 36, height: 52 }, Z_OUTER, 'top', hiddenOuter)
    if (hasTop) pushTopStack({ left: 40 + xShift, top: 16, width: 36, height: 38 }, 7, 'center')
    placeRightAccents(accents, true)
    return pieces
  }

  // 原型 4：分体无外套（同轴 2.5% 轻接 + 上短下长）
  if (keptTops.length > 0 && keptBottoms.length > 0) {
    const count = accents.length
    if (count === 0) {
      if (keptTops.length > 1) {
        pushTopStack({ left: 16, top: 8, width: 46, height: 36 }, 16, 'bottom')
      } else {
        pushTopStack({ left: 22, top: 8, width: 56, height: 36 }, 14, 'bottom')
      }
      pushPiece(keptBottoms[0], { left: 24, top: 41.5, width: 52, height: 52.5 }, Z_MAIN, 'top', hiddenBottom)
    } else if (count === 1) {
      pushTopStack({ left: 13, top: 8, width: 46, height: 36 }, 13, 'bottom')
      pushPiece(keptBottoms[0], { left: 14, top: 41.5, width: 44, height: 52.5 }, Z_MAIN, 'top', hiddenBottom)
      placeRightAccents(accents)
    } else if (count === 2) {
      pushTopStack({ left: 9, top: 8, width: 46, height: 36 }, 13, 'bottom')
      pushPiece(keptBottoms[0], { left: 10, top: 41.5, width: 44, height: 52.5 }, Z_MAIN, 'top', hiddenBottom)
      placeRightAccents(accents)
    } else {
      pushTopStack({ left: 10, top: 8, width: 45, height: 36 }, 12, 'bottom')
      pushPiece(keptBottoms[0], { left: 11, top: 41.5, width: 43, height: 52.5 }, Z_MAIN, 'top', hiddenBottom)
      placeRightAccents(accents)
    }
    return pieces
  }

  // 原型 5：缺一侧或纯配饰兜底
  if (keptTops.length > 0) {
    const baseLeft = accents.length > 0 ? 10 : 21
    if (keptTops.length > 1) {
      pushTopStack({ left: baseLeft - 4, top: 16, width: 44, height: 48 }, 16, 'center')
    } else {
      pushTopStack({ left: baseLeft, top: 16, width: 58, height: 52 }, 14, 'center')
    }
    placeRightAccents(accents)
    return pieces
  }

  if (keptBottoms.length > 0) {
    const hasAcc = accents.length > 0
    pushPiece(keptBottoms[0], { left: hasAcc ? 10 : 22, top: 13, width: hasAcc ? 50 : 52, height: 74 }, Z_MAIN, 'center', hiddenBottom)
    placeRightAccents(accents)
    return pieces
  }

  if (accents.length === 1) {
    const single = accents[0]
    if (single.kind === 'accessory') {
      pushAccStack(single, { left: 26, top: 31, width: 48, height: 38 })
    } else {
      const z = single.kind === 'shoes' ? Z_SHOES : Z_BAG
      pushPiece(single.items[0], { left: 26, top: 31, width: 48, height: 38 }, z, 'center', single.hidden)
    }
  } else if (accents.length === 2) {
    const [a1, a2] = accents
    if (a1.kind === 'accessory') {
      pushAccStack(a1, { left: 14, top: 33, width: 32, height: 28 })
    } else {
      pushPiece(a1.items[0], { left: 14, top: 33, width: 32, height: 28 }, Z_BAG, 'center', a1.hidden)
    }
    pushPiece(a2.items[0], { left: 52, top: 37, width: 34, height: 28 }, a2.kind === 'shoes' ? Z_SHOES : Z_BAG, 'center', a2.hidden)
  } else if (accents.length === 3) {
    pushAccStack(accents[0], { left: 36, top: 21, width: 28, height: 22 })
    pushPiece(accents[1].items[0], { left: 15, top: 51, width: 31, height: 25 }, Z_BAG, 'center', accents[1].hidden)
    pushPiece(accents[2].items[0], { left: 52, top: 54, width: 34, height: 24 }, Z_SHOES, 'bottom', accents[2].hidden)
  }

  return pieces
}
