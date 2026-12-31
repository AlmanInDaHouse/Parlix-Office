import type { Box3 } from 'three'
import { VIEW_ANGLES } from '../camera/rig.ts'

/** Smaller than this, a thing does not fill its picture: a phone has to look smaller than a chair. */
const LEAST_METERS = 0.62
const MARGIN = 1.08

export interface Framing {
  /** The point of the piece that goes in the middle of the picture. */
  center: [x: number, y: number, z: number]
  /** From the middle to the edges of the picture, in metres: it is a square. */
  reach: number
  /** Unit vectors, in the axes of the office: to the right of the picture, up and towards the eye. */
  right: readonly [number, number, number]
  up: readonly [number, number, number]
  towards: readonly [number, number, number]
}

/** How to look at a piece so that all of it is in the picture, from where the office is looked at. */
export function framingOf(box: Pick<Box3, 'min' | 'max'>): Framing {
  const { azimuth, elevation } = VIEW_ANGLES.isometric
  const [sin, cos] = [Math.sin(azimuth), Math.cos(azimuth)]
  const [rise, flat] = [Math.sin(elevation), Math.cos(elevation)]
  const right = [cos, 0, -sin] as const
  const up = [-sin * rise, flat, -cos * rise] as const
  const towards = [sin * flat, rise, cos * flat] as const

  const span = (axis: readonly [number, number, number]) => {
    const values = [box.min.x, box.max.x].flatMap((x) =>
      [box.min.y, box.max.y].flatMap((y) =>
        [box.min.z, box.max.z].map((z) => x * axis[0] + y * axis[1] + z * axis[2]),
      ),
    )
    return { from: Math.min(...values), to: Math.max(...values) }
  }
  const [across, high, deep] = [span(right), span(up), span(towards)]
  const middle = ({ from, to }: { from: number; to: number }) => (from + to) / 2
  const [a, b, c] = [middle(across), middle(high), middle(deep)]
  return {
    center: [0, 1, 2].map(
      (axis) => a * (right[axis] ?? 0) + b * (up[axis] ?? 0) + c * (towards[axis] ?? 0),
    ) as Framing['center'],
    reach: (MARGIN * Math.max(across.to - across.from, high.to - high.from, LEAST_METERS)) / 2,
    right,
    up,
    towards,
  }
}
