import { describe, expect, it } from 'vitest'
import { layoutOutfit, type PuzzlePiece } from './puzzleLayout'
import type { Category, Item } from './types'

let n = 0
const item = (category: Category): Item => ({
  id: `i${++n}`,
  wardrobeId: 'local',
  category,
  originalUri: 'x',
  cutoutUri: 'x',
  cutoutStatus: 'done',
  archived: false,
  createdAt: 0,
  tagIds: [],
})

const byCat = (pieces: PuzzlePiece[], category: Category) =>
  pieces.filter((p) => p.item.category === category)

const cx = (piece: PuzzlePiece) => piece.left + piece.width / 2

describe('layoutOutfit', () => {
  it('空搭配没有任何拼图元素', () => {
    expect(layoutOutfit([])).toEqual([])
  })

  it('布局位置与传入品类顺序无关', () => {
    const t = item('top')
    const b = item('bottom')
    const o = item('outer')
    const s = item('shoes')

    const a = layoutOutfit([s, o, b, t])
    const rev = layoutOutfit([t, b, o, s])

    const sig = (list: PuzzlePiece[]) =>
      list
        .map((p) => [p.item.id, p.left, p.top, p.width, p.height, p.zIndex, p.align])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0])))

    expect(sig(a)).toEqual(sig(rev))
  })

  it('连衣裙出现时，忽略上衣与下装但保留外套与鞋包配饰', () => {
    const pieces = layoutOutfit([
      item('dress'),
      item('top'),
      item('bottom'),
      item('outer'),
      item('bag'),
      item('shoes'),
      item('accessory'),
    ])
    const cats = pieces.map((p) => p.item.category)
    expect(cats).toContain('dress')
    expect(cats).toContain('outer')
    expect(cats).toContain('bag')
    expect(cats).toContain('shoes')
    expect(cats).toContain('accessory')
    expect(cats).not.toContain('top')
    expect(cats).not.toContain('bottom')
  })

  it('前景层序恒定：top > bottom/dress > outer > bag/accessory > shoes', () => {
    const splitPieces = layoutOutfit([
      item('outer'),
      item('top'),
      item('top'),
      item('bottom'),
      item('bag'),
      item('accessory'),
      item('shoes'),
    ])
    const tops = byCat(splitPieces, 'top')
    const bottom = byCat(splitPieces, 'bottom')[0]
    const outer = byCat(splitPieces, 'outer')[0]
    const bag = byCat(splitPieces, 'bag')[0]
    const acc = byCat(splitPieces, 'accessory')[0]
    const shoes = byCat(splitPieces, 'shoes')[0]

    expect(tops[0].zIndex).toBeGreaterThan(tops[1].zIndex)
    expect(tops[1].zIndex).toBeGreaterThan(bottom.zIndex)
    expect(bottom.zIndex).toBeGreaterThan(outer.zIndex)
    expect(outer.zIndex).toBeGreaterThan(bag.zIndex)
    expect(outer.zIndex).toBeGreaterThan(acc.zIndex)
    expect(bag.zIndex).toBeGreaterThan(shoes.zIndex)

    expect(tops[0].depth).toBe('hero')
    expect(bottom.depth).toBe('hero')
    expect(outer.depth).toBe('mid')
    expect(bag.depth).toBe('base')
    expect(shoes.depth).toBe('base')

    const dressPieces = layoutOutfit([item('outer'), item('dress'), item('bag'), item('shoes')])
    const dress = byCat(dressPieces, 'dress')[0]
    const dressOuter = byCat(dressPieces, 'outer')[0]
    const dressShoes = byCat(dressPieces, 'shoes')[0]
    expect(dress.zIndex).toBeGreaterThan(dressOuter.zIndex)
    expect(dressOuter.zIndex).toBeGreaterThan(dressShoes.zIndex)
  })

  it('dense 模式上衣与配饰最多展示 2 件微叠穿，非 dense 模式最多展示 3 件', () => {
    const twoTops = [item('top'), item('top'), item('bottom')]
    const denseTwo = layoutOutfit(twoTops, { dense: true })
    expect(byCat(denseTwo, 'top')).toHaveLength(2)
    expect(byCat(denseTwo, 'top')[0].hidden).toBe(0)

    const fourTops = [item('top'), item('top'), item('top'), item('top'), item('bottom')]
    const denseFour = layoutOutfit(fourTops, { dense: true })
    expect(byCat(denseFour, 'top')).toHaveLength(2)
    expect(byCat(denseFour, 'top')[0].hidden).toBe(2)

    const threeTops = [item('top'), item('top'), item('top'), item('bottom')]
    const fullThree = layoutOutfit(threeTops, { dense: false })
    expect(byCat(fullThree, 'top')).toHaveLength(3)
    expect(byCat(fullThree, 'top')[0].hidden).toBe(0)

    const fiveTops = [item('top'), item('top'), item('top'), item('top'), item('top'), item('bottom')]
    const fullFive = layoutOutfit(fiveTops)
    expect(byCat(fullFive, 'top')).toHaveLength(3)
    expect(byCat(fullFive, 'top')[0].hidden).toBe(2)

    const fourAcc = [
      item('accessory'),
      item('accessory'),
      item('accessory'),
      item('accessory'),
      item('bottom'),
      item('bottom'),
    ]
    const denseAcc = layoutOutfit(fourAcc, { dense: true })
    expect(byCat(denseAcc, 'accessory')).toHaveLength(2)
    expect(byCat(denseAcc, 'accessory')[0].hidden).toBe(2)
    expect(byCat(denseAcc, 'bottom')).toHaveLength(1)
    expect(byCat(denseAcc, 'bottom')[0].hidden).toBe(1)

    const fullAcc = layoutOutfit(fourAcc, { dense: false })
    expect(byCat(fullAcc, 'accessory')).toHaveLength(3)
    expect(byCat(fullAcc, 'accessory')[0].hidden).toBe(1)
  })

  it('单件上衣与下装保持同轴拼接且腰线轻触微叠（1.5%~3.5%）', () => {
    const combos: Category[][] = [
      ['top', 'bottom'],
      ['top', 'bottom', 'shoes'],
      ['top', 'bottom', 'bag', 'shoes'],
      ['top', 'bottom', 'accessory', 'bag', 'shoes'],
      ['outer', 'top', 'bottom'],
      ['outer', 'top', 'bottom', 'shoes'],
      ['outer', 'top', 'bottom', 'accessory', 'shoes'],
    ]

    for (const cats of combos) {
      const pieces = layoutOutfit(cats.map(item), { dense: true })
      const top = byCat(pieces, 'top')[0]
      const bottom = byCat(pieces, 'bottom')[0]
      expect(Math.abs(cx(top) - cx(bottom))).toBeLessThanOrEqual(0.5)
      expect(top.align).toBe('bottom')
      expect(bottom.align).toBe('top')
      const seamOverlap = top.top + top.height - bottom.top
      expect(seamOverlap).toBeGreaterThanOrEqual(1.5)
      expect(seamOverlap).toBeLessThanOrEqual(3.5)
    }
  })

  it('有外套时左翼独立：单鞋/单包随外套居左并将主穿搭镜像右移，双配饰则包左鞋右', () => {
    // 外套 + 上衣 + 下装 + 单鞋 -> 鞋在左下，主中轴右移 (>= 60%)
    const outerOneShoe = layoutOutfit([item('outer'), item('top'), item('bottom'), item('shoes')], { dense: true })
    const o1 = byCat(outerOneShoe, 'outer')[0]
    const t1 = byCat(outerOneShoe, 'top')[0]
    const b1 = byCat(outerOneShoe, 'bottom')[0]
    const s1 = byCat(outerOneShoe, 'shoes')[0]
    expect(o1.left + o1.width).toBeLessThanOrEqual(t1.left + 1)
    expect(cx(s1)).toBeLessThan(cx(b1))
    expect(cx(t1)).toBeGreaterThanOrEqual(60)
    expect(cx(b1)).toBeGreaterThanOrEqual(60)

    // 外套 + 连衣裙 + 单包 -> 包在左下，连衣裙右移 (>= 60%)
    const outerDressBag = layoutOutfit([item('outer'), item('dress'), item('bag')], { dense: true })
    const o2 = byCat(outerDressBag, 'outer')[0]
    const d2 = byCat(outerDressBag, 'dress')[0]
    const g2 = byCat(outerDressBag, 'bag')[0]
    expect(o2.left + o2.width).toBeLessThanOrEqual(d2.left + 3.5)
    expect(cx(g2)).toBeLessThan(cx(d2))
    expect(cx(d2)).toBeGreaterThanOrEqual(60)

    // 外套 + 双配饰（包 + 鞋）-> 包在左下，鞋在右下
    const outerBagShoe = layoutOutfit([item('outer'), item('top'), item('bottom'), item('bag'), item('shoes')])
    const b3 = byCat(outerBagShoe, 'bottom')[0]
    const g3 = byCat(outerBagShoe, 'bag')[0]
    const s3 = byCat(outerBagShoe, 'shoes')[0]
    expect(cx(g3)).toBeLessThan(cx(b3))
    expect(cx(s3)).toBeGreaterThan(cx(b3))
  })

  it('所有单品落在画布 [0, 100] 边界内且侧翼元素避开右上角收藏心形安全区', () => {
    const matrix: Category[][] = [
      ['top'],
      ['bottom'],
      ['shoes'],
      ['bag'],
      ['accessory'],
      ['bag', 'shoes'],
      ['accessory', 'bag', 'shoes'],
      ['top', 'bottom'],
      ['top', 'bottom', 'shoes'],
      ['top', 'bottom', 'bag', 'shoes'],
      ['top', 'bottom', 'accessory', 'bag', 'shoes'],
      ['outer', 'top'],
      ['outer', 'top', 'shoes'],
      ['outer', 'top', 'bottom'],
      ['outer', 'top', 'bottom', 'shoes'],
      ['outer', 'top', 'bottom', 'accessory'],
      ['outer', 'top', 'bottom', 'accessory', 'shoes'],
      ['outer', 'top', 'top', 'top', 'bottom', 'accessory', 'accessory', 'bag', 'shoes'],
      ['dress'],
      ['dress', 'shoes'],
      ['dress', 'bag', 'shoes'],
      ['dress', 'accessory', 'bag', 'shoes'],
      ['outer', 'dress'],
      ['outer', 'dress', 'shoes'],
      ['outer', 'dress', 'bag', 'shoes'],
      ['outer', 'dress', 'accessory', 'bag', 'shoes'],
    ]

    for (const dense of [true, false]) {
      for (const cats of matrix) {
        const pieces = layoutOutfit(cats.map(item), { dense })
        expect(pieces.length).toBeGreaterThan(0)
        for (const p of pieces) {
          expect(p.left).toBeGreaterThanOrEqual(0)
          expect(p.top).toBeGreaterThanOrEqual(0)
          expect(p.left + p.width).toBeLessThanOrEqual(100)
          expect(p.top + p.height).toBeLessThanOrEqual(100)

          if (['outer', 'bag', 'shoes', 'accessory'].includes(p.item.category)) {
            const hitsHeart = p.left >= 72 && p.top < 21
            expect(hitsHeart).toBe(false)
          }
        }
      }
    }
  })

  it('鞋子在各种组合下均不与下装或连衣裙发生边界重叠', () => {
    const withShoes: Category[][] = [
      ['bottom', 'shoes'],
      ['bottom', 'bag', 'shoes'],
      ['top', 'bottom', 'shoes'],
      ['top', 'bottom', 'bag', 'shoes'],
      ['top', 'bottom', 'accessory', 'bag', 'shoes'],
      ['outer', 'top', 'bottom', 'shoes'],
      ['outer', 'top', 'bottom', 'accessory', 'shoes'],
      ['outer', 'top', 'bottom', 'bag', 'shoes'],
      ['outer', 'top', 'top', 'top', 'bottom', 'accessory', 'accessory', 'bag', 'shoes'],
      ['dress', 'shoes'],
      ['dress', 'bag', 'shoes'],
      ['dress', 'accessory', 'bag', 'shoes'],
      ['outer', 'dress', 'shoes'],
      ['outer', 'dress', 'bag', 'shoes'],
      ['outer', 'dress', 'accessory', 'bag', 'shoes'],
    ]

    for (const dense of [true, false]) {
      for (const cats of withShoes) {
        const pieces = layoutOutfit(cats.map(item), { dense })
        const shoe = byCat(pieces, 'shoes')[0]
        const main = byCat(pieces, 'bottom')[0] ?? byCat(pieces, 'dress')[0]
        expect(shoe).toBeDefined()
        expect(main).toBeDefined()

        const separated =
          shoe.left >= main.left + main.width ||
          shoe.left + shoe.width <= main.left ||
          shoe.top >= main.top + main.height ||
          shoe.top + shoe.height <= main.top
        expect(separated).toBe(true)
      }
    }
  })

  it('有外套与叠穿时，外套与上衣保持间距且第二件上衣向右明显露出', () => {
    const outerSplitCombos: Category[][] = [
      ['outer', 'top', 'bottom'],
      ['outer', 'top', 'bottom', 'shoes'],
      ['outer', 'top', 'bottom', 'accessory'],
      ['outer', 'top', 'bottom', 'accessory', 'shoes'],
      ['outer', 'top', 'top', 'bottom', 'accessory', 'bag', 'shoes'],
    ]

    for (const cats of outerSplitCombos) {
      const pieces = layoutOutfit(cats.map(item), { dense: true })
      const outer = byCat(pieces, 'outer')[0]
      const top = byCat(pieces, 'top')[0]
      expect(outer.left + outer.width).toBeLessThan(top.left)
    }

    const layered = layoutOutfit(
      [item('outer'), item('top'), item('top'), item('bottom'), item('accessory'), item('bag'), item('shoes')],
      { dense: true },
    )
    const tops = byCat(layered, 'top')
    const acc = byCat(layered, 'accessory')[0]
    expect(tops).toHaveLength(2)
    expect(tops[1].left + tops[1].width - (tops[0].left + tops[0].width)).toBeGreaterThanOrEqual(4)
    expect(tops[1].left + tops[1].width).toBeLessThan(acc.left)
  })
})
