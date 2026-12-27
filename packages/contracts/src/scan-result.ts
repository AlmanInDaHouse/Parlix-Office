import * as z from 'zod'
import { Id, IsoDateTime } from './common.ts'
import { OfficePlan } from './office-plan.ts'

export const SCAN_RESULT_SCHEMA = 'scan-result/1'

const Ratio = z.number().min(0).max(1)

/**
 * Measured only when the right answer is known: synthetic videos, or a plan checked by a person. Null
 * is what nobody has looked for, or what cannot be worked out. A zero says that it was looked for.
 */
export const ScanAccuracy = z.strictObject({
  wallsWithin25cm: Ratio.nullable(),
  doorsFound: Ratio.nullable(),
  desksInPlace: Ratio.nullable(),
  chairsFound: Ratio.nullable(),
  medianWallErrorMeters: z.number().min(0).nullable(),
})
export type ScanAccuracy = z.infer<typeof ScanAccuracy>

export const ScanWarning = z.strictObject({
  code: z
    .string()
    .max(60)
    .regex(/^[a-z][a-z0-9-]*$/),
  severity: z.enum(['info', 'warning', 'error']),
  /** Shown to the person who corrects the draft, hence in Spanish. */
  message: z.string().min(1).max(500),
  elementId: Id.nullable(),
})
export type ScanWarning = z.infer<typeof ScanWarning>

export const ScanResult = z.strictObject({
  schema: z.literal(SCAN_RESULT_SCHEMA),
  scanId: Id,
  createdAt: IsoDateTime,
  /** Always a draft: every element says `source: "scan"` and how sure the scan was. */
  plan: OfficePlan,
  realView: z
    .strictObject({
      format: z.enum(['spz', 'sog']),
      /** Relative to the scan's output folder. */
      path: z
        .string()
        .max(200)
        .regex(/^[A-Za-z0-9_-]+(?:[/.][A-Za-z0-9_-]+)*$/),
      splats: z.int().min(1),
      /** Column-major 4x4 matrix from splat space to plan space, both in metres and y up. */
      toPlan: z.array(z.number()).length(16),
    })
    .nullable(),
  metrics: z.strictObject({
    videoSeconds: z.number().min(0),
    framesUsed: z.int().min(0),
    framesDiscarded: z.int().min(0),
    /** The real measure that fixed the scale. Null means the scale comes from the model alone. */
    scaleReference: z
      .strictObject({
        what: z.string().min(1).max(120),
        realMeters: z.number().positive(),
        estimatedMeters: z.number().positive(),
      })
      .nullable(),
    stageSeconds: z.record(z.string(), z.number().min(0)),
    accuracy: ScanAccuracy.nullable(),
  }),
  /** Every model that took part, as pinned in services/scan/models.lock.json. */
  models: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(160),
        revision: z.string().min(1).max(80),
        license: z.string().min(1).max(80),
      }),
    )
    .max(20),
  warnings: z.array(ScanWarning).max(500),
})
export type ScanResult = z.infer<typeof ScanResult>
