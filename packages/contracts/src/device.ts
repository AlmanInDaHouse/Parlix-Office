import * as z from 'zod'

const Bytes = z.int().min(0)
const Text = z.string().max(300)

/** The searchable version of the documents, the same for every maker and tool. */
export const DeviceInventory = z.strictObject({
  maker: Text.nullable(),
  model: Text.nullable(),
  processor: Text.nullable(),
  memoryBytes: Bytes.nullable(),
  /** All the disks together. */
  storageBytes: Bytes.nullable(),
  system: z.strictObject({ name: Text, version: Text.nullable() }).nullable(),
  /** Every part of the hardware document, also the ones above. */
  parts: z.array(z.strictObject({ kind: Text, name: Text, detail: Text.nullable() })),
  programs: z.array(
    z.strictObject({ name: Text, version: Text.nullable(), publisher: Text.nullable() }),
  ),
  applications: z.array(
    z.strictObject({
      name: Text,
      version: Text.nullable(),
      libraries: z.array(z.strictObject({ name: Text, version: Text.nullable() })),
    }),
  ),
})
export type DeviceInventory = z.infer<typeof DeviceInventory>
