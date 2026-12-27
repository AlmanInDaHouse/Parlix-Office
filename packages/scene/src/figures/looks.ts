import type { Avatar } from '@office/contracts'
import type { AgentLive, PersonCard } from '@office/contracts/api'
import { Color } from 'three'
import { statusOf } from '../status.ts'
import { AGENT, type Build, buildOf } from './body.ts'
import type { ShapeName } from './shapes.ts'

/** What a figure is painted with. The pose says where each part goes; this, how it looks. */
export interface PersonLook {
  kind: 'person'
  build: Build
  skin: Color
  hair: { shape: ShapeName; color: Color } | null
  top: Color
  /** Bare forearms or sleeves. */
  sleeve: Color
  collar: Color | null
  shirtFront: Color | null
  bottom: Color
  shoes: Color
  glasses: Color | null
}

export interface AgentLook {
  kind: 'agent'
  build: Build
  shell: Color
  limbs: Color
  joints: Color
  /** The band of light. Null when nobody has said how it is. */
  light: Color | null
  /** Brass, only for the one that runs the office. */
  ring: Color | null
}

const SKIN: Record<Avatar['skin'], string> = {
  'tone-1': '#f1d2bc',
  'tone-2': '#e4b795',
  'tone-3': '#cf9b75',
  'tone-4': '#ad7650',
  'tone-5': '#805237',
  'tone-6': '#553625',
}
const SHOES = '#2a2928'
const FRAME = '#1c1d1e'
/** Unpainted, as they come out of the box: someone the plan names and nobody has described. */
const PLAIN = '#d9d6ce'

const HAIR: Record<Exclude<Avatar['hair'], 'none'>, ShapeName> = {
  buzz: 'buzz',
  short: 'short',
  bob: 'bob',
  long: 'long',
  bun: 'bun',
  curly: 'curly',
}

const GREY = new Color()

/**
 * A little of the grey of each colour. Clothes come from a colour picker and agents from another; side
 * by side under the sun, this is what makes them look painted by the same hand.
 */
function paint(hex: string, grey = 0.24): Color {
  const color = new Color(hex)
  const light = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b
  return color.lerp(GREY.setScalar(light), grey).multiplyScalar(0.92)
}

export function lookOfPerson(card: Pick<PersonCard, 'avatar'> | undefined): PersonLook {
  const plain = new Color(PLAIN)
  if (!card) {
    return {
      kind: 'person',
      build: buildOf('regular'),
      skin: plain,
      hair: null,
      top: plain,
      sleeve: plain,
      collar: null,
      shirtFront: null,
      bottom: plain,
      shoes: plain,
      glasses: null,
    }
  }
  const { build, skin, hair, hairColor, top, topColor, bottomColor, glasses } = card.avatar
  const cloth = paint(topColor)
  const tone = new Color(SKIN[skin])
  return {
    kind: 'person',
    build: buildOf(build),
    skin: tone,
    hair: hair === 'none' ? null : { shape: HAIR[hair], color: paint(hairColor, 0.1) },
    top: cloth,
    sleeve: top === 'tshirt' ? tone : cloth,
    collar:
      top === 'shirt'
        ? cloth.clone().lerp(new Color('#ffffff'), 0.35)
        : top === 'blazer'
          ? new Color('#f2f0ea')
          : top === 'sweater'
            ? cloth.clone().multiplyScalar(0.8)
            : null,
    shirtFront: top === 'blazer' ? new Color('#f2f0ea') : null,
    bottom: paint(bottomColor),
    shoes: new Color(SHOES),
    glasses: glasses ? new Color(FRAME) : null,
  }
}

const LIMBS = '#ece9e2'
const JOINTS = '#8b9192'
const BRASS = '#d9ab4c'

export function lookOfAgent(agent: AgentLive | undefined): AgentLook {
  return {
    kind: 'agent',
    build: AGENT,
    shell: paint(agent?.color ?? PLAIN, 0.14),
    limbs: new Color(agent ? LIMBS : PLAIN),
    joints: new Color(JOINTS),
    // The colours for dark panels are the ones that look lit, on any background.
    light: agent ? new Color(statusOf(agent).dark) : null,
    ring: agent?.orchestrator ? new Color(BRASS) : null,
  }
}
