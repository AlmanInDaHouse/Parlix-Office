import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Color, type InstancedMesh, Matrix4, Vector3 } from 'three'
import type { Footprint } from '../geometry/footprint.ts'
import type { Materials } from '../materials/materials.ts'
import { VISIBLE_AND_STATIC } from '../shell/Shell.tsx'
import type { Stage } from '../stage.ts'
import { drawingOf } from './registry.ts'
import type { Solid } from './sketch.ts'
import { specOf } from './specs.ts'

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
        key={`${piece}:${solid.material}:${solid.color}:${solid.tint}:${placed.length}`}
        solid={solid}
        placed={placed}
        materials={materials}
      />
    )),
  )
}

const SEE_THROUGH = new Set(['glass', 'water', 'perforated'])
const matrix = new Matrix4()
const color = new Color()
const scale = new Vector3()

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
    placed.forEach(({ object, x, z, rotation, bottom, top }, index) => {
      // Only what hangs on a low wall is flattened: everything else keeps its height.
      const flat = (top - bottom) / specOf(object.piece).size.h
      matrix
        .makeRotationY(rotation)
        .scale(scale.set(1, flat, 1))
        .setPosition(x, bottom, z)
      node.setMatrixAt(index, matrix)
      node.setColorAt(index, color.set((solid.tint && object.color) || solid.color))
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
      renderOrder={isClear ? 5 : 0}
    />
  )
}
