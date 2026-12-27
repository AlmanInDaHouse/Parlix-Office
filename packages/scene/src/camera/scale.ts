/** Up to here, the change waits until the camera stops. */
const MUCH = 1.1
const STOPPED_MS = 120

/**
 * Tells how many pixels a metre takes to whoever draws a scale beside the model: when the camera stops
 * and, on the way, only each time that it has changed a lot. Drawing a panel in every frame would be
 * as expensive as drawing the office.
 */
export function scaleTeller(tell: (pixelsPerMeter: number) => void) {
  let [told, seen] = [0, 0]
  let timer: ReturnType<typeof setTimeout> | undefined
  const say = (zoom: number) => {
    if (zoom === told) return
    told = zoom
    tell(zoom)
  }
  return {
    /** Called in every frame that is drawn. */
    see(zoom: number) {
      // Somebody may be walking: that there are frames does not mean that the camera moves.
      if (zoom === seen) return
      seen = zoom
      clearTimeout(timer)
      if (told === 0 || Math.max(zoom / told, told / zoom) > MUCH) say(zoom)
      else timer = setTimeout(say, STOPPED_MS, zoom)
    },
    stop: () => clearTimeout(timer),
  }
}
