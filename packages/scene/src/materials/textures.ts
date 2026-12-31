import { useLoader } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { ImageLoader, type Texture } from 'three'
import { repeating } from './mipmaps.ts'

/** Photographs of real materials, from assets/ (origin and licence in its manifest). */
const FILES = {
  oak: new URL('../../../../assets/textures/oak.webp', import.meta.url).href,
  oakDark: new URL('../../../../assets/textures/oak-dark.webp', import.meta.url).href,
  walnut: new URL('../../../../assets/textures/walnut.webp', import.meta.url).href,
  maple: new URL('../../../../assets/textures/maple.webp', import.meta.url).href,
  linen: new URL('../../../../assets/textures/linen.webp', import.meta.url).href,
  linenNormal: new URL('../../../../assets/textures/linen-normal.webp', import.meta.url).href,
}
type PhotoName = keyof typeof FILES
export type Photos = Record<PhotoName, HTMLImageElement>
export type Textures = Record<'oak' | 'walnut' | 'maple' | 'linen' | 'linenNormal', Texture>

const NAMES = Object.keys(FILES) as PhotoName[]
const LINEN_METERS = 0.27

const texturesOf = (photos: Photos): Textures => ({
  oak: repeating(photos.oak, 1),
  walnut: repeating(photos.walnut, 1),
  maple: repeating(photos.maple, 1),
  linen: repeating(photos.linen, LINEN_METERS),
  linenNormal: repeating(photos.linenNormal, LINEN_METERS, { isColor: false }),
})
const byName = (images: readonly HTMLImageElement[]) =>
  Object.fromEntries(NAMES.map((name, index) => [name, images[index]])) as Photos

/** For whoever draws apart from the office. The images are the same files: they are not asked for twice. */
export async function loadTextures(): Promise<Textures> {
  const loader = new ImageLoader()
  return texturesOf(
    byName(await Promise.all(Object.values(FILES).map((url) => loader.loadAsync(url)))),
  )
}

/** Suspends until every image is here, so that the office never appears half painted. */
export function useTextures(): { photos: Photos; textures: Textures } {
  const loaded = useLoader(ImageLoader, Object.values(FILES))
  const all = useMemo(() => {
    const photos = byName(loaded)
    return { photos, textures: texturesOf(photos) }
  }, [loaded])
  useEffect(
    () => () => {
      for (const texture of Object.values(all.textures)) texture.dispose()
    },
    [all],
  )
  return all
}
