import type { Floor } from '@office/contracts'
import type { AgentLive, PersonCard } from '@office/contracts/api'
import { seatOf, spotFor } from '../geometry/places.ts'
import { type FloorPoint, toWorld } from '../geometry/world.ts'
import { type NavGrid, navGrid } from '../nav/grid.ts'
import { findPath } from '../nav/path.ts'
import { regionsFrom, standAt } from '../nav/spots.ts'
import { Way } from '../nav/way.ts'
import { type StatusKey, statusOf } from '../status.ts'
import { type AgentLook, lookOfAgent, lookOfPerson, type PersonLook } from './looks.ts'
import { type ArmsName, AT, mix, type Pose, type Post, posture, walking } from './poses.ts'
import { postAt } from './posts.ts'

/** Where a figure has to be, and how. */
interface Goal extends FloorPoint {
  rotation: number
  post: Post
  /** Who it is with, to look at them. */
  host: FloorPoint | null
}

interface Gesture {
  kind: 'typing' | 'talking'
  elapsed: number
  seconds: number
}

export interface Actor {
  key: string
  type: 'agent' | 'person'
  id: string
  look: PersonLook | AgentLook
  live: AgentLive | null
  x: number
  z: number
  /** Radians, as everything in the plan. */
  heading: number
  /** What is on screen, always on its way to what it should be. */
  pose: Pose
  /** From 0, on its feet, to 1. */
  sitting: number
  goal: Goal
  arms: ArmsName
  lookAt: FloorPoint | null
  way: Way | null
  walked: number
  speed: number
  /** Where in a step it is, and how much of a walk there is in the pose. */
  phase: number
  pace: number
  gesture: Gesture | null
  /** Something of the above is still changing. */
  isMoving: boolean
}

/** What each state looks like from far away, before reading anything. */
const ARMS: Record<StatusKey, ArmsName> = {
  idle: 'rest',
  working: 'keys',
  waiting_approval: 'raised',
  waiting_person: 'together',
  stuck: 'holdingHead',
  budget_stopped: 'hanging',
  done: 'behindHead',
  halted: 'straight',
}

const TYPING_SECONDS = 6
const TALKING_SECONDS = 5
const ACCELERATION = 6
const TURN_RATE = 9
/** How fast a pose becomes the next one, and when nobody would notice that it is not there yet. */
const EASE = 11
const CLOSE = 0.0015

/** Long ways are walked faster: nobody wants to watch a crossing of half a minute. */
const cruise = (meters: number) => Math.min(3, Math.max(1.5, 1.35 + 0.1 * meters))

/**
 * Everybody in the office: where they are, where they are going and what their body does meanwhile.
 * It does not draw and it does not decide: it only takes each one from what was on screen to what the
 * data says now. When everything is where it should be, `step` says so and no more frames are drawn.
 */
export class Crowd {
  readonly actors = new Map<string, Actor>()
  /** With reduced motion, everything happens at once. */
  still = false
  #floor: Floor | null = null
  #grid: NavGrid | null = null
  /** Who has to go somewhere and has not been told the way yet. */
  readonly #leaving = new Set<Actor>()

  /** Another plan is another office: everybody appears in their place. */
  setFloor(floor: Floor) {
    if (this.#floor === floor) return
    this.#floor = floor
    this.#grid = null
    this.#leaving.clear()
    this.actors.clear()
  }

  setPeople(people: readonly PersonCard[], agents: readonly AgentLive[]) {
    const floor = this.#floor
    if (!floor) return
    const cards = new Map(people.map((card) => [card.personId, card]))
    const lives = new Map(agents.map((agent) => [agent.agentId, agent]))
    const present = new Set<string>()

    // Nobody stands in the place of somebody else, also when they are out: they will be back. And
    // whoever stays where they went keeps that spot; the others find theirs around them.
    const seated = floor.objects.filter((object) => object.ref && object.ref.type !== 'device')
    const isSame = (id: string) => {
      const known = this.actors.get(`agent:${id}`)
      return known?.live && samePlace(known.live, lives.get(id))
    }
    const taken: FloorPoint[] = seated.map(({ position }) => ({
      x: toWorld(position.x),
      z: toWorld(position.z),
    }))
    for (const { ref } of seated) {
      const known = ref?.type === 'agent' && isSame(ref.id) && this.actors.get(`agent:${ref.id}`)
      if (known && known.live?.place.kind !== 'desk') taken.push(known.goal)
    }

    for (const { ref } of [...seated].sort((a, b) => compare(a.ref?.id, b.ref?.id))) {
      if (!ref || ref.type === 'device') continue
      const key = `${ref.type}:${ref.id}`
      if (present.has(key)) continue
      present.add(key)
      const known = this.actors.get(key)
      if (ref.type === 'person') {
        const look = lookOfPerson(cards.get(ref.id))
        if (known) known.look = look
        else this.#appear(key, 'person', ref.id, look, null, this.#seat(floor, 'person', ref.id))
        continue
      }
      const live = lives.get(ref.id) ?? null
      const look = lookOfAgent(live ?? undefined)
      if (known && isSame(ref.id)) {
        this.#changeState(known, live, look)
        continue
      }
      const goal = this.#goalOf(floor, ref.id, live, taken)
      if (live && live.place.kind !== 'desk') taken.push(goal)
      if (known) {
        this.#changeState(known, live, look)
        this.#send(known, goal)
      } else this.#appear(key, 'agent', ref.id, look, live, goal)
    }
    for (const [key, actor] of this.actors) {
      if (present.has(key)) continue
      this.actors.delete(key)
      this.#leaving.delete(actor)
    }
    this.#lookAtVisitors()
  }

  /** Lets some seconds go by. True while anything is still moving. */
  step(seconds: number): boolean {
    this.#letOneLeave()
    let isMoving = false
    for (const actor of this.actors.values()) {
      if (!actor.isMoving) continue
      if (this.still) this.#finish(actor)
      else if (!this.#leaving.has(actor)) this.#advance(actor, seconds)
      isMoving ||= actor.isMoving
    }
    return isMoving
  }

  /**
   * Finding a way across a big office takes a good part of a frame, so there is one in each. When
   * everybody has to go at once they get up one after another, instead of the office stopping first.
   */
  #letOneLeave() {
    const [actor] = this.#leaving
    if (!actor || !this.#floor || this.still) return
    this.#leaving.delete(actor)
    const { goal } = actor
    const path = findPath(this.#nav(this.#floor), actor, goal)
    if (path) {
      actor.way = new Way([{ x: actor.x, z: actor.z }, ...path.slice(1)])
      actor.walked = 0
    } else Object.assign(actor, { x: goal.x, z: goal.z, heading: goal.rotation, speed: 0 })
  }

  #nav(floor: Floor): NavGrid {
    this.#grid ??= navGrid(floor)
    return this.#grid
  }

  #seat(floor: Floor, type: 'agent' | 'person', id: string): Goal {
    const seat = seatOf(floor, type, id)
    if (!seat) throw new Error(`${type} ${id} no tiene sitio en la planta`)
    const at = {
      x: toWorld(seat.position.x),
      z: toWorld(seat.position.z),
      rotation: (seat.rotation * Math.PI) / 180,
    }
    return { ...at, post: postAt(floor, at, at.rotation), host: null }
  }

  #goalOf(
    floor: Floor,
    agentId: string,
    live: AgentLive | null,
    taken: readonly FloorPoint[],
  ): Goal {
    const home = this.#seat(floor, 'agent', agentId)
    if (!live || live.place.kind === 'desk') return home
    const wanted = spotFor(floor, agentId, live.place)
    if (!wanted) return home
    const grid = this.#nav(floor)
    const host =
      live.place.kind === 'visiting' ? this.#seat(floor, live.place.type, live.place.id) : null
    const near = host ?? wanted
    // The data says where it is. If it cannot walk there it is there anyway, without crossing anything.
    const spot =
      standAt(grid, wanted, taken, near, regionsFrom(grid, home)) ??
      standAt(grid, wanted, taken, near) ??
      wanted
    const facing = host ?? (spot === wanted ? null : wanted)
    return {
      ...spot,
      rotation: facing ? Math.atan2(facing.x - spot.x, facing.z - spot.z) : wanted.rotation,
      post: { seat: null, desk: null },
      host,
    }
  }

  #appear(
    key: string,
    type: Actor['type'],
    id: string,
    look: Actor['look'],
    live: AgentLive | null,
    goal: Goal,
  ) {
    const arms = live ? ARMS[statusOf(live).key] : type === 'person' ? personArms(id) : 'rest'
    const actor: Actor = {
      key,
      type,
      id,
      look,
      live,
      x: goal.x,
      z: goal.z,
      heading: goal.rotation,
      pose: posture(look.build, goal.post, arms),
      sitting: goal.post.seat === null ? 0 : 1,
      goal,
      arms,
      lookAt: goal.host,
      way: null,
      walked: 0,
      speed: 0,
      phase: 0,
      pace: 0,
      gesture: null,
      isMoving: false,
    }
    this.actors.set(key, actor)
  }

  #changeState(actor: Actor, live: AgentLive | null, look: AgentLook) {
    const before = actor.live
    actor.live = live
    actor.look = look
    if (!live || before === live) return
    const arms = ARMS[statusOf(live).key]
    const isNews =
      before?.since !== live.since || before.detail !== live.detail || before.state !== live.state
    if (arms !== actor.arms) {
      actor.arms = arms
      this.#awake(actor)
    }
    // Something has just happened: its hands say so for a few seconds, and then it is still again.
    if (isNews && arms === 'keys' && !this.still) {
      const isAway = live.place.kind !== 'desk'
      actor.gesture = {
        kind: isAway ? 'talking' : 'typing',
        elapsed: 0,
        seconds: isAway ? TALKING_SECONDS : TYPING_SECONDS,
      }
      this.#awake(actor)
    }
  }

  #send(actor: Actor, goal: Goal) {
    actor.goal = goal
    actor.lookAt = goal.host
    actor.way = null
    if (Math.hypot(goal.x - actor.x, goal.z - actor.z) < 0.01) {
      Object.assign(actor, { x: goal.x, z: goal.z, speed: 0 })
      this.#leaving.delete(actor)
    } else this.#leaving.add(actor)
    this.#awake(actor)
  }

  #awake(actor: Actor) {
    actor.isMoving = true
    if (this.still) this.#finish(actor)
  }

  /** The end of every movement, without the movement. */
  #finish(actor: Actor) {
    const { goal } = actor
    this.#leaving.delete(actor)
    Object.assign(actor, {
      x: goal.x,
      z: goal.z,
      heading: goal.rotation,
      pose: this.#postureOf(actor),
      sitting: goal.post.seat === null ? 0 : 1,
      way: null,
      speed: 0,
      pace: 0,
      gesture: null,
      isMoving: false,
    })
  }

  /** People turn their head to whoever comes to see them. Nobody else moves for them. */
  #lookAtVisitors() {
    for (const actor of this.actors.values()) {
      if (actor.type !== 'person') continue
      let visitor: FloorPoint | null = null
      for (const { live, goal } of this.actors.values()) {
        const place = live?.place
        if (place?.kind === 'visiting' && place.type === 'person' && place.id === actor.id) {
          visitor = { x: goal.x, z: goal.z }
        }
      }
      const isSame = visitor?.x === actor.lookAt?.x && visitor?.z === actor.lookAt?.z
      if (isSame) continue
      actor.lookAt = visitor
      this.#awake(actor)
    }
  }

  #postureOf(actor: Actor): Pose {
    const { look, goal, arms, lookAt, way } = actor
    const post = way ? { seat: null, desk: null } : goal.post
    const pose = posture(look.build, post, way ? 'rest' : arms)
    if (!way && lookAt) {
      const turn = nearest(Math.atan2(lookAt.x - goal.x, lookAt.z - goal.z) - goal.rotation)
      const reach = Math.min(1.35, Math.max(-1.35, turn))
      pose[AT.look] = reach * 0.68
      pose[AT.twist] = reach * 0.32
    }
    return pose
  }

  #advance(actor: Actor, seconds: number) {
    const { goal } = actor
    let isMoving = false

    // First it gets up, and only then it walks.
    if (actor.way) {
      isMoving = true
      if (actor.sitting < 0.35) this.#walk(actor, actor.way, seconds)
    } else {
      const turn = nearest(goal.rotation - actor.heading)
      const step = TURN_RATE * seconds
      if (Math.abs(turn) <= Math.max(step, 1e-4)) actor.heading = goal.rotation
      else {
        actor.heading += Math.sign(turn) * step
        isMoving = true
      }
    }

    const ease = 1 - Math.exp(-EASE * seconds)
    const sitting = actor.way || goal.post.seat === null ? 0 : 1
    actor.sitting += (sitting - actor.sitting) * ease
    if (Math.abs(sitting - actor.sitting) < 0.01) actor.sitting = sitting
    const pace = actor.way ? Math.min(1, actor.speed / 1.3) : 0
    actor.pace += (pace - actor.pace) * ease
    if (pace === 0 && actor.pace < 0.02) actor.pace = 0

    const wanted = this.#postureOf(actor)
    const next = mix(actor.pose, wanted, ease)
    const isDone = next.every((value, i) => Math.abs(value - (wanted[i] ?? 0)) < CLOSE)
    actor.pose = isDone ? wanted : next
    if (!isDone || actor.pace > 0 || actor.sitting !== sitting) isMoving = true

    if (actor.gesture) {
      actor.gesture.elapsed += seconds
      if (actor.gesture.elapsed >= actor.gesture.seconds) actor.gesture = null
      else isMoving = true
    }
    actor.isMoving = isMoving
  }

  #walk(actor: Actor, way: Way, seconds: number) {
    const left = way.length - actor.walked
    const top = Math.min(cruise(way.length), Math.sqrt(2 * ACCELERATION * left) + 0.25)
    actor.speed = Math.min(top, actor.speed + ACCELERATION * seconds)
    const step = actor.speed * seconds
    actor.walked += step
    // Longer steps when it hurries, so that the legs do not spin.
    actor.phase = (actor.phase + step / (0.75 + 0.26 * actor.speed)) % 1
    if (actor.walked >= way.length) {
      actor.x = actor.goal.x
      actor.z = actor.goal.z
      actor.way = null
      actor.speed = 0
      return
    }
    const { x, z, heading } = way.at(actor.walked)
    actor.x = x
    actor.z = z
    const turn = nearest(heading - actor.heading)
    const most = TURN_RATE * seconds
    actor.heading += Math.min(most, Math.max(-most, turn))
  }
}

/** The pose to draw: what the body is doing, plus the steps and what the hands are saying. */
export function poseNow({ look, pose, pace, phase, gesture }: Actor): Pose {
  const walk = pace > 0 ? mix(pose, walking(look.build, phase, Math.min(1, pace)), pace) : pose
  if (!gesture) return walk
  const { kind, elapsed, seconds } = gesture
  // It starts and ends little by little.
  const amount = Math.min(1, elapsed / 0.4, (seconds - elapsed) / 0.6)
  const next = walk.slice()
  const add = (at: number, value: number) => {
    next[at] = (next[at] ?? 0) + value * amount
  }
  if (kind === 'typing') {
    // Two hands that do not go together, and a pause every so often to read.
    const reads = Math.sin(elapsed * 1.7) > 0.72 ? 0 : 1
    add(AT.leftHand + 1, 0.016 * reads * Math.max(0, Math.sin(elapsed * 23)))
    add(AT.rightHand + 1, 0.016 * reads * Math.max(0, Math.sin(elapsed * 19 + 1.3)))
    add(AT.leftHand, 0.02 * Math.sin(elapsed * 3.1))
    add(AT.rightHand, 0.02 * Math.sin(elapsed * 2.7 + 2))
    add(AT.look, 0.08 * Math.sin(elapsed * 1.3))
  } else {
    add(AT.rightHand + 1, 0.05 * Math.sin(elapsed * 4.2) + 0.03 * Math.sin(elapsed * 7.1))
    add(AT.rightHand, 0.045 * Math.sin(elapsed * 2.9 + 1))
    add(AT.nod, 0.07 * Math.sin(elapsed * 3.4))
    add(AT.twist, 0.06 * Math.sin(elapsed * 1.6))
  }
  return next
}

/** How high a figure gets right now, in metres: it changes when it sits down. */
export function topOf({ look: { build }, pose }: Actor): number {
  const hips = pose[AT.hips + 1] ?? 0
  return hips + (build.spine + build.neck) * Math.cos(pose[AT.lean] ?? 0) + build.head[1]
}

/** Nobody says what people are doing, so it only varies so that they are not all the same. */
function personArms(id: string): ArmsName {
  const options: ArmsName[] = ['rest', 'together', 'rest']
  let sum = 0
  for (const letter of id) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0
  return options[sum % options.length] ?? 'rest'
}

const nearest = (angle: number) => {
  const turn = angle % (2 * Math.PI)
  if (turn > Math.PI) return turn - 2 * Math.PI
  return turn < -Math.PI ? turn + 2 * Math.PI : turn
}

const compare = (a = '', b = '') => (a < b ? -1 : a > b ? 1 : 0)

function samePlace(before: AgentLive, after: AgentLive | undefined): boolean {
  const [a, b] = [before.place, after?.place]
  if (!b || a.kind !== b.kind) return false
  if (a.kind === 'visiting' && b.kind === 'visiting') return a.type === b.type && a.id === b.id
  if (a.kind === 'room' && b.kind === 'room') return a.roomId === b.roomId
  return true
}
