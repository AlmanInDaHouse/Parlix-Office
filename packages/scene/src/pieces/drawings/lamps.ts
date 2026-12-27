import { type Draw, Sketch } from '../sketch.ts'

/**
 * Two arms with their joints and a head of opal glass. The whole of it gives light, so it is seen on
 * from above too, which is where the office is looked at from.
 */
export const deskLamp: Draw = ({ size: { d, h } }) => {
  const base = -d / 2 + 0.088
  const elbow = [0, 0.27, -d / 2 + 0.018] as const
  const neck = [0, h - 0.045, 0.085] as const
  return new Sketch()
    .of('steel')
    .lathe(
      [
        [0, 0],
        [0.086, 0],
        [0.088, 0.004],
        [0.082, 0.016],
        [0.02, 0.022],
        [0.014, 0.036],
        [0, 0.036],
      ],
      [0, 0, base],
    )
    .pipe([[0, 0.03, base], elbow], 0.0065, { sides: 6 })
    .pipe([elbow, neck], 0.0065, { sides: 6 })
    .of('brass')
    .tube([0, 0.036, base], 0.011, 0.034, { turn: [0, 0, Math.PI / 2] })
    .tube(elbow, 0.012, 0.034, { turn: [0, 0, Math.PI / 2] })
    .tube(neck, 0.01, 0.03, { turn: [0, 0, Math.PI / 2] })
    .of('dark')
    .lathe(
      [
        [0.024, 0],
        [0.03, 0.012],
        [0.018, 0.036],
        [0, 0.04],
      ],
      [0, h - 0.041, d / 2 - 0.105],
    )
    .pipe([neck, [0, h - 0.028, d / 2 - 0.12]], 0.0065, { sides: 6 })
    .of('lampshade')
    .lathe(
      [
        [0.088, -0.066],
        [0.1, -0.056],
        [0.086, -0.026],
        [0.05, -0.002],
        [0.024, 0.004],
      ],
      [0, h - 0.041, d / 2 - 0.105],
    )
    .lathe(
      [
        [0, -0.062],
        [0.09, -0.066],
      ].reverse() as [number, number][],
      [0, h - 0.041, d / 2 - 0.105],
    )
}

/** A drum of linen, open at the top: the bulb is seen from above. */
export const floorLamp: Draw = ({ size: { w, h } }) => {
  const [radius, low] = [w / 2, h - 0.31]
  return new Sketch()
    .of('steel')
    .lathe([
      [0, 0],
      [0.15, 0],
      [0.152, 0.005],
      [0.146, 0.014],
      [0.02, 0.022],
      [0.011, 0.045],
      [0.011, low + 0.12],
      [0, low + 0.12],
    ])
    .of('brass')
    .tube([0, low + 0.04, 0], 0.02, 0.05)
    .of('lampshade')
    .lathe(
      [
        [radius, low],
        [radius * 0.88, h],
        [radius * 0.88 - 0.005, h],
        [radius - 0.005, low],
        [radius, low],
      ],
      [0, 0, 0],
      { sides: 36 },
    )
    .ball([0, low + 0.17, 0], [0.036, 0.046, 0.036])
    .of('steel')
    .box([0, h - 0.03, 0], [radius * 1.72, 0.006, 0.006])
    .box([0, h - 0.03, 0], [0.006, 0.006, radius * 1.72])
}
