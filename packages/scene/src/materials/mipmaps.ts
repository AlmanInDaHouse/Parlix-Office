import {
  CanvasTexture,
  ClampToEdgeWrapping,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from 'three'

/**
 * A canvas that lives in the computer's memory and not in the graphics card's.
 *
 * Both this and the smaller copies below avoid the same thing: with Direct3D on an Intel UHD 630, a
 * picture sent to the card right after baking the occlusion left the smaller copies the card makes black
 * in 3 of 14 loads (0 of 20 without the bake), and a whole wooden floor with them.
 */
export function drawing(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('El navegador no deja dibujar en un lienzo')
  context.imageSmoothingQuality = 'high'
  return { canvas, context }
}

/** A texture that repeats every `meters`, with all its smaller copies already made. */
export function repeating(
  source: HTMLCanvasElement | HTMLImageElement,
  meters: number,
  { isColor = true }: { isColor?: boolean } = {},
): CanvasTexture {
  const full = drawing(source.width, source.height)
  full.context.drawImage(source, 0, 0)
  const levels = [full.canvas]
  for (let last = full.canvas; last.width > 1 || last.height > 1; ) {
    const [width, height] = [Math.max(1, last.width >> 1), Math.max(1, last.height >> 1)]
    const half = drawing(width, height)
    half.context.drawImage(last, 0, 0, width, height)
    levels.push(half.canvas)
    last = half.canvas
  }
  const texture = new CanvasTexture(full.canvas)
  texture.mipmaps = levels
  texture.generateMipmaps = false
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.repeat.setScalar(1 / meters)
  texture.anisotropy = 8
  if (isColor) texture.colorSpace = SRGBColorSpace
  return texture
}

/** What a texture looks like from so far away that it is a single point: its smallest copy. */
export function averageOf({ mipmaps }: Texture): [r: number, g: number, b: number] {
  const last = mipmaps?.at(-1)
  const context = last instanceof HTMLCanvasElement && last.getContext('2d')
  if (!context) throw new Error('Esta textura no trae hechas sus copias pequeñas')
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

/** The same for something that is seen whole and does not repeat. */
export function picture(source: HTMLCanvasElement): CanvasTexture {
  const texture = repeating(source, 1)
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  return texture
}
