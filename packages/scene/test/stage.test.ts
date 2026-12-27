import { describe, expect, it } from 'vitest'
import { framePose, VIEW_ANGLES, VIEW_SECONDS } from '../src/camera/rig.ts'
import { worldBounds } from '../src/geometry/world.ts'
import { Stage } from '../src/stage.ts'
import { floorOf, object, room } from './floors.ts'

const bounds = {
  center: [11, 7.5] as [number, number],
  width: 22,
  depth: 15,
  areas: [{ minX: 0, maxX: 22, minZ: 0, maxZ: 15 }],
}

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

  it('llega también a quien se sienta donde no hay ninguna sala', () => {
    const hall = worldBounds(
      floorOf({
        rooms: [room('a', [0, 0, 16, 28]), room('b', [44, 0, 16, 28])],
        objects: [object('mostrador', 'desk', [30, 14])],
      }),
    )
    for (const size of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      const stage = new Stage()
      stage.still = true
      stage.resize(size, hall)
      stage.goTo({ x: 15, z: 7 }, 6)
      expect(stage.rig.pose).toMatchObject({ x: 15, z: 7 })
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

describe('mover la cámara con el teclado', () => {
  it('pulsar dos veces seguidas la lleva el doble de lejos', () => {
    const stage = stageOf({ width: 1440, height: 900 })
    stage.still = false
    stage.goTo({ x: 11, z: 7.5 }, 6)
    for (let frame = 0; frame < 60; frame++) stage.tick(1 / 60)
    const start = stage.rig.pose
    const after = (presses: number) => {
      stage.rig = { pose: start, move: null }
      for (let i = 0; i < presses; i++) stage.nudge({ dx: 40 })
      for (let frame = 0; frame < 60; frame++) stage.tick(1 / 60)
      return Math.hypot(stage.rig.pose.x - start.x, stage.rig.pose.z - start.z)
    }
    const once = after(1)
    expect(once).toBeGreaterThan(0.1)
    expect(after(2)).toBeCloseTo(2 * once, 6)
  })
})

describe('el reloj de la oficina', () => {
  it('va más deprisa o más despacio que el de la cámara', () => {
    const stage = stageOf({ width: 1440, height: 900 })
    stage.setPace({ still: false, speed: 4 })
    stage.keepGoing()
    stage.tick(0.02)
    expect(stage.step).toBeCloseTo(0.02, 9)
    expect(stage.life).toBeCloseTo(0.08, 9)
  })

  it('en pausa no avanza, y la cámara sí', () => {
    const stage = stageOf({ width: 1440, height: 900 })
    stage.setPace({ still: false, speed: 0 })
    expect(stage.isPaused).toBe(true)
    stage.goTo({ x: 5, z: 4 }, 6)
    for (let frame = 0; frame < 60; frame++) {
      stage.tick(1 / 60)
      expect(stage.life).toBe(0)
    }
    expect(stage.rig.pose.x).toBeCloseTo(5, 6)
  })

  it('avisa al cambiar, para que siga lo que se había quedado a medias', () => {
    const stage = stageOf({ width: 1440, height: 900 })
    let frames = 0
    stage.wake = () => {
      frames++
    }
    stage.setPace({ still: false, speed: 0 })
    stage.setPace({ still: false, speed: 1 })
    stage.setPace({ still: true, speed: 1 })
    expect(frames).toBe(3)
    expect(stage.still).toBe(true)
  })
})

describe('cambiar de tamaño con la cámara en marcha', () => {
  const wide = { width: 1440, height: 900 }
  /** An inspector has opened beside the model. */
  const narrow = { width: 1120, height: 900 }
  const open = () => {
    const stage = new Stage()
    stage.resize(wide, bounds)
    return stage
  }
  const run = (stage: Stage, seconds: number) => {
    const seen = [stage.rig.pose]
    for (let frame = 0; frame < seconds * 60; frame++) {
      stage.tick(1 / 60)
      seen.push(stage.rig.pose)
    }
    return seen
  }

  it('no deja a medias el paso a la vista desde arriba', () => {
    const stage = open()
    stage.drag(120, 60)
    stage.look('top')
    run(stage, 0.2)
    stage.resize(narrow, bounds)
    run(stage, 1)
    expect(stage.rig.pose).toMatchObject(VIEW_ANGLES.top)
  })

  it('llega a lo que se le ha pedido', () => {
    const stage = open()
    stage.goTo({ x: 19, z: 12.5 }, 8)
    run(stage, 0.12)
    stage.resize(narrow, bounds)
    run(stage, 1)
    expect(stage.rig.pose.x).toBeCloseTo(19, 6)
    expect(stage.rig.pose.z).toBeCloseTo(12.5, 6)
  })

  it('no tarda más por eso', () => {
    const stage = open()
    stage.goTo({ x: 19, z: 12.5 }, 8)
    run(stage, VIEW_SECONDS / 2)
    // Dragging the edge of the window is a change of size in every frame.
    for (let width = 1430; width > 1420; width--) stage.resize({ width, height: 900 }, bounds)
    run(stage, VIEW_SECONDS / 2 + 0.05)
    expect(stage.rig.move).toBeNull()
  })

  it('no da un salto', () => {
    const stage = open()
    stage.goTo({ x: 19, z: 12.5 }, 8)
    const seen = run(stage, 0.2)
    stage.resize(narrow, bounds)
    seen.push(...run(stage, 1).slice(1))
    const steps = seen.slice(1).map((pose, i) => pose.x - (seen[i]?.x ?? 0))
    const jolts = steps.slice(1).map((step, i) => Math.abs(step - (steps[i] ?? 0)))
    expect(Math.max(...steps)).toBeLessThan(0.4)
    expect(Math.max(...jolts)).toBeLessThan(0.08)
  })

  it('si se veía entera, acaba viéndose entera en el tamaño nuevo', () => {
    const stage = open()
    stage.look('top')
    run(stage, 0.2)
    stage.resize(narrow, bounds)
    run(stage, 1)
    expect(stage.rig.pose).toEqual(framePose(bounds, narrow, VIEW_ANGLES.top))
  })

  it('al abrirse ya está en su sitio, sin llegar hasta él', () => {
    const stage = new Stage()
    stage.look('top')
    stage.resize(wide, bounds)
    expect(stage.rig).toEqual({ pose: framePose(bounds, wide, VIEW_ANGLES.top), move: null })
  })

  it('con movimiento reducido, lo que estaba en marcha acaba al momento', () => {
    const stage = open()
    stage.goTo({ x: 19, z: 12.5 }, 8)
    run(stage, 0.1)
    stage.still = true
    stage.tick(1 / 60)
    expect(stage.rig.move).toBeNull()
    expect(stage.rig.pose.x).toBeCloseTo(19, 6)
  })
})
