import * as z from 'zod'
import { Id } from './common.ts'

/**
 * What the server and `services/scan` say to each other. They share a computer and a data folder, so
 * files travel by path; the scan has no access to the database and answers with a `scan-result/1`.
 * Each one starts on its own, so both say which version of this they speak.
 */
export const SCAN_ORDER_SCHEMA = 'scan-order/1'
export const SCAN_REPORT_SCHEMA = 'scan-report/1'

/** Inside the data folder, always: no drive, no leading slash and no way up. */
const DataPath = z
  .string()
  .max(300)
  .regex(/^[A-Za-z0-9_-]+(?:[/.][A-Za-z0-9_-]+)*$/)

/** Taken with a tape measure. The most exact one that fits sets the scale; the others check it. */
export const ScanMeasures = z.strictObject({
  /** The gap of a door, from frame to frame. */
  doorMeters: z.number().gt(0.5).lt(4).nullable(),
  /** The longest wall, from corner to corner. */
  wallMeters: z.number().gt(1).lt(200).nullable(),
  /** From floor to ceiling. */
  ceilingMeters: z.number().gt(2).lt(10).nullable(),
})
export type ScanMeasures = z.infer<typeof ScanMeasures>

export const ScanOrder = z.strictObject({
  schema: z.literal(SCAN_ORDER_SCHEMA),
  scanId: Id,
  video: DataPath,
  /** Where it works and leaves what comes out. Sending the same order again goes on from there. */
  folder: DataPath,
  measures: ScanMeasures,
})
export type ScanOrder = z.infer<typeof ScanOrder>

export const ScanStage = z.strictObject({
  /** For the person who waits, in Spanish: «Tapando caras y pantallas». */
  label: z.string().min(1).max(80),
  number: z.int().min(1),
  of: z.int().min(1),
})
export type ScanStage = z.infer<typeof ScanStage>

const reported = {
  schema: z.literal(SCAN_REPORT_SCHEMA),
  scanId: Id,
  /** The original is not needed from here on, so it can be deleted without losing the scan. */
  videoUsed: z.boolean(),
}

/** How an order is going. One that fails always says why, and one that ends, where the result is. */
export const ScanReport = z.discriminatedUnion('state', [
  z.strictObject({ ...reported, state: z.literal('queued') }),
  z.strictObject({ ...reported, state: z.literal('running'), stage: ScanStage }),
  z.strictObject({
    ...reported,
    state: z.literal('failed'),
    /** Where it stopped. Null when it did not even start. */
    stage: ScanStage.nullable(),
    /** What happened and what can be done about it, in Spanish. */
    problem: z.string().min(1).max(500),
  }),
  z.strictObject({
    ...reported,
    state: z.literal('done'),
    /** A `scan-result/1` in JSON. */
    result: DataPath,
  }),
])
export type ScanReport = z.infer<typeof ScanReport>
