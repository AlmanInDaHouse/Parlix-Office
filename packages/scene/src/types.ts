import type { OfficePlan } from '@office/contracts'
import type { AgentLive, DepartmentCard, DeviceCard, PersonCard } from '@office/contracts/api'

/** Something that can be pointed at in the office (R6). Rooms and objects use their id in the plan. */
export interface SceneSelection {
  type: 'agent' | 'person' | 'device' | 'room' | 'object'
  id: string
}

/** A light that travels from one desk to another when work changes hands (R5). */
export interface SceneSignal {
  /** The sequence of the event behind it: the same one is never played twice. */
  id: number
  from: SceneSelection
  to: SceneSelection
}

export interface OfficeSceneProps {
  plan: OfficePlan
  /** Defaults to the first floor. */
  floorId?: string
  /** Same scene, two cameras, with a continuous move between them (R1). */
  view?: 'isometric' | 'top'
  agents: readonly AgentLive[]
  people?: readonly PersonCard[]
  departments?: readonly DepartmentCard[]
  devices?: readonly DeviceCard[]
  selected?: SceneSelection | null
  /** Without it nothing looks as if it could be pressed. */
  onSelect?: (selection: SceneSelection | null) => void
  /** Brings something into view. A new object, even with the same content, moves the camera again. */
  focus?: SceneSelection | null
  signals?: readonly SceneSignal[]
  /** Local hour from 0 to 24, with decimals. It drives the sun and the lamps. */
  hour?: number
  theme?: 'light' | 'dark'
  /** Skips every movement: figures and camera appear where they have to be. */
  reducedMotion?: boolean
  /** Below 1 or above 1 while replaying (R8), and 0 in a pause. The camera does not depend on it. */
  speed?: number
  /** Once, when the office is drawn. Until then there is an empty canvas, waiting for its textures. */
  onReady?: () => void
  /**
   * How many pixels takes a metre that crosses the screen from side to side, for whoever draws a scale.
   * When the camera stops and when it has changed a lot, not in every frame. Seen from above it is
   * good for any direction. In the model, a metre of wall takes 0.8 times that.
   */
  onScale?: (pixelsPerMeter: number) => void
}
