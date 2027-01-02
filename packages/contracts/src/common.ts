import * as z from 'zod'

/** Side of a floor tile. Fixed by the brief: every plan uses the same grid. */
export const TILE_METERS = 0.5

/** Opaque identifier: a UUID for database rows, a short slug inside templates and drafts. */
export const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/)
export type Id = z.infer<typeof Id>

/** An address as a mail brings it. Real ones break the rules: `MAILER-DAEMON`, `ramon@localhost`. */
export const MailAddress = z.string().trim().min(1).max(320)

export const IsoDateTime = z.iso.datetime({ offset: true })
export const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/)
export const Usd = z.number().nonnegative()

/** Any JSON value. Tool arguments are stored and hashed as JSON, so nothing else is allowed. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
export const JsonValue = z.json() as z.ZodType<JsonValue>
// It has itself inside, so whoever describes the API would never end if it could not call it by its name. Not with
// `meta`: that gives a copy, and the one inside would still be without one.
z.globalRegistry.add(JsonValue, { id: 'JsonValue' })

/** Where a plan element comes from. `scan` elements always say how sure the scan was. */
export const Source = z.enum(['manual', 'template', 'scan'])
export type Source = z.infer<typeof Source>

const provenance = {
  source: Source,
  confidence: z.number().min(0).max(1).optional(),
}

/**
 * JSON Schema counterpart of the refinement below. Zod refinements do not survive the
 * conversion, and the Python service has to enforce the same rule from the JSON Schema alone.
 */
const provenanceJsonSchema = {
  if: { properties: { source: { const: 'scan' } }, required: ['source'] },
  // biome-ignore lint/suspicious/noThenProperty: JSON Schema keyword, never awaited.
  then: { required: ['confidence'] },
  else: { not: { required: ['confidence'] } },
}

/** Builds a plan element: its own fields plus `source` and, only for scans, `confidence`. */
export function planElement<Shape extends z.ZodRawShape>(shape: Shape) {
  return z
    .strictObject({ ...shape, ...provenance })
    .refine((value) => hasValidProvenance(value as { source: Source; confidence?: number }), {
      path: ['confidence'],
      message: 'confidence es obligatorio si source es "scan" y no se admite en los demás casos',
    })
    .meta(provenanceJsonSchema)
}

export function hasValidProvenance(value: { source: Source; confidence?: number | undefined }) {
  return (value.source === 'scan') === (value.confidence !== undefined)
}
