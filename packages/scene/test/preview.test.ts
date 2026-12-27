import { Box3, Vector3 } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PIECES } from '../src/catalog/index.ts'
import { framingOf } from '../src/preview/framing.ts'
import { Pictures } from '../src/preview/pictures.ts'
import type { Studio } from '../src/preview/studio.ts'

const boxOf = ({ w, d, h }: { w: number; d: number; h: number }) =>
  new Box3(new Vector3(-w / 2, 0, -d / 2), new Vector3(w / 2, h, d / 2))

describe('how a piece is framed in its picture', () => {
  it('shows all of it, and fills the picture', () => {
    for (const { id, size } of PIECES) {
      const { center, reach, right, up } = framingOf(boxOf(size))
      const corners = [-1, 1].flatMap((x) =>
        [0, 1].flatMap((y) => [-1, 1].map((z) => [(x * size.w) / 2, y * size.h, (z * size.d) / 2])),
      )
      const reached = corners.flatMap((corner) =>
        [right, up].map((axis) =>
          Math.abs(corner.reduce((sum, v, i) => sum + (v - (center[i] ?? 0)) * (axis[i] ?? 0), 0)),
        ),
      )
      expect(Math.max(...reached), id).toBeLessThan(reach)
      if (Math.max(size.w, size.d, size.h) > 0.7) {
        expect(Math.max(...reached), id).toBeGreaterThan(reach * 0.9)
      }
    }
  })

  it('leaves a phone smaller than a chair', () => {
    const share = (size: { w: number; d: number; h: number }) =>
      size.w / framingOf(boxOf(size)).reach
    expect(share({ w: 0.2, d: 0.18, h: 0.12 })).toBeLessThan(share({ w: 0.64, d: 0.64, h: 1 }))
  })
})

describe('the pictures of a list', () => {
  let count = 0
  const opened: { shots: string[]; isClosed: boolean }[] = []
  const open = (fails: (piece: string) => boolean = () => false) =>
    new Pictures(async (): Promise<Studio> => {
      const studio = { shots: [] as string[], isClosed: false }
      opened.push(studio)
      return {
        async shoot(piece) {
          if (fails(piece)) throw new Error('No sale')
          studio.shots.push(piece)
          return new Blob()
        },
        close: () => {
          studio.isClosed = true
        },
      }
    })

  beforeEach(() => {
    vi.useFakeTimers()
    opened.length = count = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++count}`)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('are taken once, in one studio, that is closed at the end', async () => {
    const pictures = open()
    const asked = [pictures.of('a'), pictures.of('b'), pictures.of('a')]
    await vi.runAllTimersAsync()
    expect(await Promise.all(asked)).toEqual(['blob:1', 'blob:2', 'blob:1'])
    expect(opened).toEqual([{ shots: ['a', 'b'], isClosed: true }])

    pictures.of('a')
    await vi.runAllTimersAsync()
    expect(opened).toHaveLength(1)
    pictures.of('c')
    await vi.runAllTimersAsync()
    expect(opened).toHaveLength(2)
    expect(opened[1]).toEqual({ shots: ['c'], isClosed: true })
  })

  it('go on when one of them fails, and that one can be asked for again', async () => {
    let isBroken = true
    const pictures = open((piece) => piece === 'a' && isBroken)
    const failed = expect(pictures.of('a')).rejects.toThrow('No sale')
    const other = pictures.of('b')
    await vi.runAllTimersAsync()
    await failed
    expect(await other).toBe('blob:1')
    isBroken = false
    const again = pictures.of('a')
    await vi.runAllTimersAsync()
    expect(await again).toBe('blob:2')
  })
})
