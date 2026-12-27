import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Color, type InstancedMesh, Matrix4 } from 'three'
import type { Footprint } from '../geometry/footprint.ts'
import { type Materials, SEE_THROUGH } from '../materials/materials.ts'
import { VISIBLE_AND_STATIC } from '../shell/Shell.tsx'
import type { Stage } from '../stage.ts'
import { placedAt } from './placedAt.ts'
import { drawingOf } from './registry.ts'
import type { Solid } from './sketch.ts'

/**
 * Everything that stands still. Each body of each kind of piece is one call to the graphics card,
 * whether there is one chair or two hundred.
 */
export function Furniture({
  stage,
  footprints,
  materials,
}: {
  stage: Stage
  footprints: readonly Footprint[]
  materials: Materials
}) {
  const groups = useMemo(() => {
    const byPiece = new Map<string, Footprint[]>()
    for (const footprint of footprints) {
      const { piece } = footprint.object
      byPiece.set(piece, [...(byPiece.get(piece) ?? []), footprint])
    }
    return [...byPiece]
  }, [footprints])

  // Another arrangement casts another shadow.
  useEffect(() => stage.castShadows(), [stage, groups])

  return groups.flatMap(([piece, placed]) =>
    drawingOf(piece).solids.map((solid) => (
      <Instances
        key={`${piece}:${solid.material}:${placed.length}`}
        solid={solid}
        placed={placed}
        materials={materials}
      />
    )),
  )
}

const matrix = new Matrix4()
const color = new Color()
/** For whoever has no colour of its own: each part of it keeps the one it was drawn with. */
const NONE = new Color(-1, -1, -1)
/** Tops, seats and screens go before the legs and the bodies, that they hide from above. */
const COVERS = -1

function Instances({
  solid,
  placed,
  materials,
}: {
  solid: Solid
  placed: readonly Footprint[]
  materials: Materials
}) {
  const mesh = useRef<InstancedMesh>(null)
  const isClear = SEE_THROUGH.has(solid.material)

  useLayoutEffect(() => {
    const node = mesh.current
    if (!node) return
    const takesColor = solid.geometry.hasAttribute('finish')
    placed.forEach((footprint, index) => {
      node.setMatrixAt(index, placedAt(footprint, matrix))
      const own = footprint.object.color
      if (takesColor) node.setColorAt(index, own ? color.set(own) : NONE)
    })
    node.instanceMatrix.needsUpdate = true
    if (node.instanceColor) node.instanceColor.needsUpdate = true
    node.computeBoundingSphere()
  }, [placed, solid])

  return (
    <instancedMesh
      ref={mesh}
      args={[solid.geometry, materials[solid.material], placed.length]}
      layers-mask={isClear ? 1 : VISIBLE_AND_STATIC}
      castShadow={!isClear}
      receiveShadow
      renderOrder={isClear ? 5 : solid.material === 'paint' ? 0 : COVERS}
    />
  )
}
