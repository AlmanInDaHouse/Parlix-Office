import { floorBounds, type GridRect } from '@office/contracts'
import { cx } from '../ui/index.ts'
import type { Place } from './places.ts'

/** All the rectangles of a room in a single stroke. */
const outline = (rects: readonly GridRect[]) =>
  rects.map(({ x, z, w, d }) => `M${x} ${z}h${w}v${d}h${-w}z`).join('')

/**
 * The floor in small with one room filled in, as the key plan in a corner of every sheet of a project
 * says which part of the building it is about. It is only for whoever looks: next to it, it is written.
 */
export function KeyPlan({ place, className }: { place: Place; className?: string }) {
  const { floor, room, object } = place
  const bounds = floorBounds(floor)
  if (!bounds || floor.rooms.length === 0) return null
  const [wide, deep] = [bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ]
  const unit = Math.max(wide, deep) / 100
  return (
    <svg
      aria-hidden="true"
      viewBox={[bounds.minX - unit, bounds.minZ - unit, wide + 2 * unit, deep + 2 * unit].join(' ')}
      preserveAspectRatio="xMinYMid meet"
      className={cx('max-h-40 w-full', className)}
    >
      {floor.rooms.map(({ id, rects }) => (
        <g key={id}>
          {/* The second one covers the lines between the parts of a room in L. */}
          <path
            d={outline(rects)}
            vectorEffect="non-scaling-stroke"
            className="fill-none stroke-2 stroke-rule"
          />
          <path d={outline(rects)} className={id === room?.id ? 'fill-mat' : 'fill-card'} />
        </g>
      ))}
      {object && (
        <circle
          cx={object.position.x}
          cy={object.position.z}
          r={2 * unit}
          vectorEffect="non-scaling-stroke"
          className="fill-card stroke-2 stroke-mat"
        />
      )}
    </svg>
  )
}
