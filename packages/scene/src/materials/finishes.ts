import type { FloorFinish } from '@office/contracts'
import type { Texture } from 'three'
import { seeded } from '../random.ts'
import { drawing, repeating } from './mipmaps.ts'
import type { Photos } from './textures.ts'

export interface Finish {
  map: Texture
  roughness: number
}

type Draw = (context: CanvasRenderingContext2D, pixels: number, meters: number) => void

/** A square of floor that repeats, drawn on a canvas. Texture coordinates are metres. */
function tileOf(meters: number, pixels: number, draw: Draw): Texture {
  const { canvas, context } = drawing(pixels, pixels)
  draw(context, pixels, meters)
  return repeating(canvas, meters)
}

interface Boards {
  image: HTMLImageElement
  /** Width and usual length of each board, in metres. */
  width: number
  length: number
  tint: string
  /** How different one board is from the next. */
  variety: number
}

/** A wooden floor: every board is cut from another part of the photograph of the veneer. */
const boards =
  ({ image, width, length, tint, variety }: Boards): Draw =>
  (context, pixels, meters) => {
    const random = seeded(7)
    const scale = pixels / meters
    const rows = Math.round(meters / width)
    const high = pixels / rows
    for (let row = 0; row < rows; row++) {
      const count = Math.round(meters / length)
      const start = random() * length
      const joints = Array.from(
        { length: count },
        (_, i) => start + (i + (random() - 0.5) * 0.45) * (meters / count),
      )
      joints.forEach((from, i) => {
        const to = joints[i + 1] ?? (joints[0] ?? 0) + meters
        const [sx, sy] = [random() * 0.2, random() * (1 - width)]
        const light = 1 + (random() - 0.5) * variety
        // The board that leaves through one side comes back through the other.
        for (const x of [from - meters, from, from + meters]) {
          const [left, wide] = [x * scale, (to - from) * scale]
          context.save()
          context.beginPath()
          context.rect(left, row * high, wide, high)
          context.clip()
          for (let done = 0; done < to - from; done += 0.8) {
            context.drawImage(
              image,
              sx * image.width,
              sy * image.height,
              0.8 * image.width,
              width * image.height,
              left + done * scale,
              row * high,
              0.8 * scale + 1,
              high,
            )
          }
          context.fillStyle =
            light > 1 ? `rgb(255 250 240 / ${light - 1})` : `rgb(60 38 20 / ${1 - light})`
          context.fillRect(left, row * high, wide, high)
          context.fillStyle = 'rgb(48 30 16 / 0.34)'
          context.fillRect(left, row * high, Math.max(1, scale * 0.003), high)
          context.restore()
        }
      })
      context.fillStyle = 'rgb(48 30 16 / 0.3)'
      context.fillRect(0, row * high, pixels, Math.max(1, scale * 0.003))
    }
    context.globalCompositeOperation = 'multiply'
    context.fillStyle = tint
    context.fillRect(0, 0, pixels, pixels)
  }

/** Adds grain to every pixel, so that a flat colour does not look like plastic. */
function grain(context: CanvasRenderingContext2D, amount: number, seed: number) {
  const { width, height } = context.canvas
  const image = context.getImageData(0, 0, width, height)
  const random = seeded(seed)
  for (let i = 0; i < image.data.length; i += 4) {
    const shift = (random() - 0.5) * amount
    for (let channel = 0; channel < 3; channel++) {
      image.data[i + channel] = (image.data[i + channel] ?? 0) + shift
    }
  }
  context.putImageData(image, 0, 0)
}

/** Soft stains that wrap around the edges. */
function clouds(
  context: CanvasRenderingContext2D,
  pixels: number,
  count: number,
  strength: number,
) {
  const random = seeded(23)
  for (let i = 0; i < count; i++) {
    const [x, y, r] = [random() * pixels, random() * pixels, (0.08 + random() * 0.22) * pixels]
    const shade = random() > 0.5 ? '255 255 255' : '70 66 60'
    for (const dx of [-pixels, 0, pixels]) {
      for (const dy of [-pixels, 0, pixels]) {
        const glow = context.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r)
        glow.addColorStop(0, `rgb(${shade} / ${strength})`)
        glow.addColorStop(1, `rgb(${shade} / 0)`)
        context.fillStyle = glow
        context.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r)
      }
    }
  }
}

const concrete: Draw = (context, pixels) => {
  context.fillStyle = '#b4b2ac'
  context.fillRect(0, 0, pixels, pixels)
  clouds(context, pixels, 60, 0.035)
  grain(context, 12, 3)
}

const terrazzo: Draw = (context, pixels, meters) => {
  const random = seeded(11)
  context.fillStyle = '#d8d3c8'
  context.fillRect(0, 0, pixels, pixels)
  const tones = ['#a89d8d', '#f3efe6', '#b98f73', '#8b8f8c', '#c9bfae', '#e6ddcd', '#76706a']
  for (let i = 0; i < 1500 * meters * meters; i++) {
    const size = (0.0025 + random() ** 3 * 0.011) * (pixels / meters)
    const [x, y] = [random() * pixels, random() * pixels]
    const corners = 4 + Math.floor(random() * 3)
    const turn = random() * Math.PI
    const shape = Array.from({ length: corners }, (_, c) => {
      const angle = turn + (c / corners) * 2 * Math.PI
      const reach = size * (0.6 + random() * 0.6)
      return [Math.cos(angle) * reach, Math.sin(angle) * reach] as const
    })
    context.fillStyle = tones[Math.floor(random() * tones.length)] ?? '#a89d8d'
    for (const dx of [-pixels, 0, pixels]) {
      if (x + dx < -size * 2 || x + dx > pixels + size * 2) continue
      for (const dy of [-pixels, 0, pixels]) {
        if (y + dy < -size * 2 || y + dy > pixels + size * 2) continue
        context.beginPath()
        for (const [px, py] of shape) context.lineTo(x + dx + px, y + dy + py)
        context.fill()
      }
    }
  }
}

/** Porcelain tiles of 60 cm. */
const tiles: Draw = (context, pixels, meters) => {
  const random = seeded(5)
  const count = Math.round(meters / 0.6)
  const side = pixels / count
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      const tone = 224 + Math.floor(random() * 9)
      context.fillStyle = `rgb(${tone} ${tone - 1} ${tone - 6})`
      context.fillRect(i * side, j * side, side, side)
    }
  }
  clouds(context, pixels, 20, 0.02)
  context.fillStyle = 'rgb(120 116 108 / 0.55)'
  const joint = Math.max(2, (pixels / meters) * 0.004)
  for (let i = 0; i < count; i++) {
    context.fillRect(i * side, 0, joint, pixels)
    context.fillRect(0, i * side, pixels, joint)
  }
  grain(context, 5, 9)
}

/** Carpet tiles of 50 cm laid as in most offices: each one a quarter turn from the next. */
const carpet =
  (color: string): Draw =>
  (context, pixels) => {
    const random = seeded(17)
    const side = pixels / 2
    context.fillStyle = color
    context.fillRect(0, 0, pixels, pixels)
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        const turned = (i + j) % 2 === 1
        context.fillStyle = turned ? 'rgb(255 255 255 / 0.022)' : 'rgb(0 0 0 / 0.022)'
        context.fillRect(i * side, j * side, side, side)
        for (let k = 0; k < 2600; k++) {
          const [x, y] = [random() * side, random() * side]
          const long = 6 + random() * 12
          context.fillStyle = random() > 0.5 ? 'rgb(255 255 255 / 0.09)' : 'rgb(0 0 0 / 0.11)'
          const [w, h] = turned ? [long, 2] : [2, long]
          context.fillRect(i * side + Math.min(x, side - w), j * side + Math.min(y, side - h), w, h)
        }
      }
    }
    grain(context, 20, 31)
  }

const FINISHES: Record<FloorFinish, (photos: Photos) => Finish> = {
  oak: ({ oakDark }) => ({
    map: tileOf(
      4.8,
      2048,
      boards({ image: oakDark, width: 0.16, length: 1.6, tint: '#fff2d8', variety: 0.2 }),
    ),
    roughness: 0.58,
  }),
  walnut: ({ walnut }) => ({
    map: tileOf(
      4.8,
      2048,
      boards({ image: walnut, width: 0.16, length: 1.6, tint: '#b8927a', variety: 0.24 }),
    ),
    roughness: 0.5,
  }),
  concrete: () => ({ map: tileOf(4, 1024, concrete), roughness: 0.62 }),
  terrazzo: () => ({ map: tileOf(2, 1024, terrazzo), roughness: 0.38 }),
  tile: () => ({ map: tileOf(2.4, 1024, tiles), roughness: 0.36 }),
  'carpet-grey': () => ({ map: tileOf(1, 1024, carpet('#85888a')), roughness: 1 }),
  'carpet-blue': () => ({ map: tileOf(1, 1024, carpet('#62788f')), roughness: 1 }),
  'carpet-green': () => ({ map: tileOf(1, 1024, carpet('#74876a')), roughness: 1 }),
  'carpet-clay': () => ({ map: tileOf(1, 1024, carpet('#b08169')), roughness: 1 }),
}

export const finishOf = (floor: FloorFinish, photos: Photos): Finish => FINISHES[floor](photos)
