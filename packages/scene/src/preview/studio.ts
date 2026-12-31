import { DEFAULT_AVATAR, type PieceId } from '@office/contracts'
import {
  Box3,
  Color,
  DirectionalLight,
  Group,
  Matrix4,
  Mesh,
  NeutralToneMapping,
  type Object3D,
  OrthographicCamera,
  PCFShadowMap,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  Vector3,
  WebGLRenderer,
} from 'three'
import { Cast } from '../figures/Cast.ts'
import { lookOfAgent, lookOfPerson } from '../figures/looks.ts'
import { createFigureMaterials, type FigureMaterials } from '../figures/materials.ts'
import { posture } from '../figures/poses.ts'
import { daylightAt } from '../light/daylight.ts'
import { SkyDome, towards } from '../light/SkyDome.ts'
import { createOfficeLight, SUN_DEPTH_METERS } from '../light/shading.ts'
import { turnOn } from '../light/turnOn.ts'
import {
  createMaterials,
  disposeMaterials,
  type Materials,
  SEE_THROUGH,
} from '../materials/materials.ts'
import { loadTextures } from '../materials/textures.ts'
import { drawingOf } from '../pieces/registry.ts'
import { specOf } from '../pieces/specs.ts'
import { framingOf } from './framing.ts'

/** In a list they are drawn at 60 or 80, and many screens have two or three of these for each one. */
const PIXELS = 192
/** The sun comes from the left of whoever looks, and leaves the other side in the shade. */
const HOUR = 16
const DISTANCE = 12

/** A photographer's table: the same materials and the same light as in the office, for one piece. */
export interface Studio {
  shoot(piece: PieceId): Promise<Blob>
  close(): void
}

interface Model {
  node: Object3D
  dispose(): void
}

function pieceModel(piece: PieceId, materials: Materials): Model {
  const node = new Group()
  const copies = drawingOf(piece).solids.map(({ material, geometry }) => {
    // A copy: the original is of the office, which has it in another graphics context.
    const copy = geometry.clone()
    const mesh = new Mesh(copy, materials[material])
    const isClear = SEE_THROUGH.has(material)
    mesh.castShadow = !isClear
    mesh.receiveShadow = true
    mesh.renderOrder = isClear ? 5 : 0
    node.add(mesh)
    return copy
  })
  return {
    node,
    dispose() {
      for (const copy of copies) copy.dispose()
    },
  }
}

/** Somebody standing, without being anybody: the light of an agent is off until it has a state. */
function figureModel(kind: 'agent' | 'person', materials: FigureMaterials): Model {
  const look = kind === 'agent' ? lookOfAgent(undefined) : lookOfPerson({ avatar: DEFAULT_AVATAR })
  const cast = new Cast(materials)
  cast.begin()
  cast.draw(look, posture(look.build, { seat: null, desk: null }, 'rest'), new Matrix4(), 1)
  cast.end()
  return { node: cast.group, dispose: () => cast.dispose() }
}

export async function openStudio(): Promise<Studio> {
  const textures = await loadTextures()
  const canvas = document.createElement('canvas')
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setSize(PIXELS, PIXELS, false)
  renderer.toneMapping = NeutralToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap

  const now = daylightAt(HOUR)
  const light = createOfficeLight()
  const materials = createMaterials(light, textures)
  turnOn(light, materials, now.lamps)
  const figureMaterials = createFigureMaterials(light)
  const dome = new SkyDome(renderer)
  const scene = new Scene()
  scene.environment = dome.paint(now)
  scene.environmentIntensity = now.sky.intensity
  const sun = new DirectionalLight(new Color(...now.key.color), now.key.intensity)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.bias = -0.0002
  const [dx, dy, dz] = towards(now.key)
  const ground = new Mesh(
    new PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
    new ShadowMaterial({ opacity: 0.2 }),
  )
  ground.receiveShadow = true
  scene.add(sun, sun.target, ground)
  const camera = new OrthographicCamera()

  return {
    async shoot(piece) {
      const { stands, mount } = specOf(piece)
      const isFigure = stands === 'agent' || stands === 'person'
      const model = isFigure ? figureModel(stands, figureMaterials) : pieceModel(piece, materials)
      scene.add(model.node)
      const box = new Box3().setFromObject(model.node)
      // What hangs on a wall has nothing under it to drop its shadow on.
      ground.visible = mount !== 'wall'

      const { center, reach, up, towards: eye } = framingOf(box)
      const middle = new Vector3(...center)
      camera.position.copy(middle).addScaledVector(new Vector3(...eye), DISTANCE)
      camera.up.set(...up)
      camera.lookAt(middle)
      camera.left = camera.bottom = -reach
      camera.right = camera.top = reach
      camera.far = 2 * DISTANCE
      camera.updateProjectionMatrix()

      const wide = box.getSize(new Vector3()).length()
      sun.target.position.copy(middle)
      sun.position.copy(middle).addScaledVector(new Vector3(dx, dy, dz), SUN_DEPTH_METERS / 2)
      Object.assign(sun.shadow.camera, {
        left: -wide,
        bottom: -wide,
        right: wide,
        top: wide,
        near: 0,
        far: SUN_DEPTH_METERS,
      })
      sun.shadow.camera.updateProjectionMatrix()
      // See shading.ts: how much of the shadow map one metre takes.
      sun.shadow.radius = 1 / (2 * wide)

      try {
        // Without this, the page would stop while the graphics card gets ready.
        await renderer.compileAsync(scene, camera)
        renderer.render(scene, camera)
        return await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Sin imagen'))))
        })
      } finally {
        scene.remove(model.node)
        model.dispose()
      }
    },

    close() {
      disposeMaterials(materials)
      for (const material of Object.values(figureMaterials)) material.dispose()
      for (const texture of Object.values(textures)) texture.dispose()
      ground.geometry.dispose()
      ground.material.dispose()
      dome.dispose()
      renderer.dispose()
      // Browsers allow a few of these at the same time: it is given back without waiting.
      renderer.forceContextLoss()
    },
  }
}
