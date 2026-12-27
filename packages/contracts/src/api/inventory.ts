import * as z from 'zod'
import { Id, IsoDateTime } from '../common.ts'
import { DeviceInventory } from '../device.ts'
import { EventActor } from '../office-event.ts'
import { Done, endpoint } from './endpoint.ts'
import { DeviceCard } from './office.ts'

/** What a person says about a device. The rest comes from its CycloneDX documents (ADR 013). */
export const DeviceInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** The label stuck on it, like `NB-COM-01`. No two devices of a company share it. */
  code: z.string().trim().min(1).max(40).nullable(),
  kind: DeviceCard.shape.kind,
  /** Who uses it. Null when it is shared or belongs to nobody yet. */
  personId: Id.nullable(),
  departmentId: Id.nullable(),
  /** What the device is for. Never what its user does with it. */
  purpose: z.string().trim().max(200).nullable(),
})
export type DeviceInput = z.infer<typeof DeviceInput>

/** What can be typed by hand. The server writes it as CycloneDX, so there is one format behind. */
export const ManualInventory = z.strictObject({
  maker: DeviceInventory.shape.maker,
  model: DeviceInventory.shape.model,
  processor: DeviceInventory.shape.processor,
  memoryGb: z.number().min(0).max(100_000).nullable(),
  storageGb: z.number().min(0).max(10_000_000).nullable(),
  system: DeviceInventory.shape.system,
  programs: DeviceInventory.shape.programs.max(500),
})
export type ManualInventory = z.infer<typeof ManualInventory>

/** Hardware (HBOM), what is installed (OBOM) and what an application is made of (SBOM). */
export const BomKind = z.enum(['hardware', 'software', 'application'])
export type BomKind = z.infer<typeof BomKind>

export const DeviceBom = z.strictObject({
  id: Id,
  kind: BomKind,
  specVersion: z.enum(['1.5', '1.6', '1.7']),
  components: z.int().min(0),
  importedAt: IsoDateTime,
  importedBy: EventActor,
  /**
   * What was thrown away for telling what a person does and not what is installed (section 11). Only
   * of what kind and how many: repeating it here would be keeping it.
   */
  discarded: z.array(
    z.strictObject({
      kind: z.enum(['history', 'process', 'session', 'usage', 'path', 'network', 'unknown']),
      count: z.int().min(1),
    }),
  ),
})
export type DeviceBom = z.infer<typeof DeviceBom>

const summary = {
  ...DeviceInput.shape,
  id: Id,
  personName: z.string().nullable(),
  departmentName: z.string().nullable(),
  system: z.string().nullable(),
  /** Null while it is not placed on the plan. */
  objectId: Id.nullable(),
  updatedAt: IsoDateTime,
}
export const DeviceSummary = z.strictObject(summary)
export type DeviceSummary = z.infer<typeof DeviceSummary>

export const DeviceDetail = z.strictObject({
  ...summary,
  /**
   * What is in it. Null for whoever may not see it: what is installed in somebody's computer can say
   * things about them, so only they and whoever has `devices.edit` over it do. The rest of the
   * record is for the whole company, like the directory.
   */
  inventory: DeviceInventory.nullable(),
  /** Empty when `inventory` is null. */
  documents: z.array(DeviceBom),
})
export type DeviceDetail = z.infer<typeof DeviceDetail>

/** Ten megabytes: a software document of a desktop computer takes between one and five. */
export const BOM_MAX_CHARACTERS = 10 * 1024 * 1024

export const DeviceImportRow = z.strictObject({
  /** From 1, as a spreadsheet numbers them. */
  row: z.int().min(1),
  code: z.string().nullable(),
  outcome: z.enum(['created', 'updated', 'unchanged', 'refused']),
  message: z.string().nullable(),
})
export type DeviceImportRow = z.infer<typeof DeviceImportRow>

const deviceParams = z.strictObject({ deviceId: Id })
const bomParams = z.strictObject({ deviceId: Id, bomId: Id })

export const inventoryEndpoints = {
  listDevices: endpoint({
    method: 'get',
    path: '/api/devices',
    summary: 'Equipos. Los filtros son los mismos que usa un agente',
    query: z.strictObject({
      q: z.string().trim().max(200).optional(),
      /** A program or a system that has to be there: «Windows 10». */
      program: z.string().trim().max(120).optional(),
      /** The other way round: only those that do not have it. */
      without: z.string().trim().max(120).optional(),
      kind: DeviceCard.shape.kind.optional(),
      departmentId: Id.optional(),
    }),
    response: z.strictObject({ devices: z.array(DeviceSummary) }),
  }),
  getDevice: endpoint({
    method: 'get',
    path: '/api/devices/{deviceId}',
    summary: 'Un equipo: piezas, sistema, programas, quién lo usa y para qué',
    params: deviceParams,
    response: DeviceDetail,
  }),
  createDevice: endpoint({
    method: 'post',
    path: '/api/devices',
    summary: 'Da de alta un equipo',
    body: DeviceInput,
    response: DeviceDetail,
  }),
  updateDevice: endpoint({
    method: 'put',
    path: '/api/devices/{deviceId}',
    summary: 'Cambia de quién es un equipo, cómo se llama o para qué sirve',
    params: deviceParams,
    body: DeviceInput,
    response: DeviceDetail,
  }),
  deleteDevice: endpoint({
    method: 'delete',
    path: '/api/devices/{deviceId}',
    summary: 'Da de baja un equipo y lo quita de la planta',
    params: deviceParams,
    response: Done,
  }),
  writeInventory: endpoint({
    method: 'put',
    path: '/api/devices/{deviceId}/inventory',
    summary: 'Escribe a mano las piezas y los programas. Sustituye a los documentos de esas clases',
    params: deviceParams,
    body: ManualInventory,
    response: DeviceDetail,
  }),
  importDevices: endpoint({
    method: 'post',
    path: '/api/devices/import',
    summary: 'Da de alta o actualiza equipos desde una hoja. Con dryRun solo dice qué pasaría',
    body: z.strictObject({
      format: z.enum(['csv', 'json']),
      content: z.string().max(2 * 1024 * 1024),
      dryRun: z.boolean(),
    }),
    response: z.strictObject({ rows: z.array(DeviceImportRow) }),
  }),
  importBom: endpoint({
    method: 'post',
    path: '/api/devices/{deviceId}/documents',
    summary: 'Añade un documento CycloneDX. Sustituye al anterior de su clase, salvo aplicaciones',
    params: deviceParams,
    body: z.strictObject({ kind: BomKind, content: z.string().min(2).max(BOM_MAX_CHARACTERS) }),
    response: DeviceDetail,
  }),
  getBom: endpoint({
    method: 'get',
    path: '/api/devices/{deviceId}/documents/{bomId}',
    summary: 'El documento CycloneDX tal como se guardó',
    params: bomParams,
    response: z.strictObject({ document: DeviceBom, content: z.string() }),
  }),
  deleteBom: endpoint({
    method: 'delete',
    path: '/api/devices/{deviceId}/documents/{bomId}',
    summary: 'Borra un documento y lo que se sabía por él',
    params: bomParams,
    response: DeviceDetail,
  }),
}
