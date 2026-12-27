import { describe, expect, it } from 'vitest'
import { Stage } from '../src/stage.ts'

const bounds = { center: [11, 7.5] as [number, number], width: 22, depth: 15 }

function stageOf(size: { width: number; height: number }) {
  const stage = new Stage()
  stage.still = true
  stage.resize(size, bounds)
  return stage
}

describe('llevar la cámara a algo', () => {
  it('no se acerca más de lo que deja la rueda, tampoco en una pantalla grande', () => {
    for (const size of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
      { width: 3840, height: 2160 },
    ]) {
      const stage = stageOf(size)
      stage.goTo({ x: 5, z: 4 }, 6)
      const { zoom } = stage.rig.pose
      // Touching the wheel without turning it would put the camera back inside its limits.
      stage.zoom({ x: size.width / 2, y: size.height / 2 }, 1)
      expect(stage.rig.pose.zoom, `${size.width} × ${size.height}`).toBeCloseTo(zoom, 6)
      expect(stage.rig.pose.x).toBeCloseTo(5, 6)
      expect(stage.rig.pose.z).toBeCloseTo(4, 6)
    }
  })

  it('si está más cerca que eso, no se aleja', () => {
    const stage = stageOf({ width: 1440, height: 900 })
    stage.zoom({ x: 720, y: 450 }, 100)
    const { zoom } = stage.rig.pose
    stage.goTo({ x: 5, z: 4 }, 12)
    expect(stage.rig.pose.zoom).toBe(zoom)
  })
})
