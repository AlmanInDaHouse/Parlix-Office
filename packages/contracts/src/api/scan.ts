import * as z from 'zod'
import { Id, IsoDateTime } from '../common.ts'
import { EventActor } from '../office-event.ts'
import { ScanResult } from '../scan-result.ts'
import { ScanMeasures, ScanStage } from '../scan-service.ts'
import { Done, endpoint } from './endpoint.ts'
import { PlanVersionInfo, SavePlanRequest } from './office.ts'

/** Ten minutes of a phone recording in 4K take about four gigabytes. */
export const SCAN_VIDEO_MAX_BYTES = 6 * 1024 ** 3

export const ScanInput = z.strictObject({
  fileName: z.string().trim().min(1).max(200),
  bytes: z.int().min(1).max(SCAN_VIDEO_MAX_BYTES),
  measures: ScanMeasures,
})
export type ScanInput = z.infer<typeof ScanInput>

export const ScanStatus = z.enum([
  /** Created, and the video has not arrived in full. */
  'uploading',
  'queued',
  'running',
  'failed',
  /** The draft can be corrected in the editor. */
  'ready',
  'accepted',
])
export type ScanStatus = z.infer<typeof ScanStatus>

export const Scan = z
  .strictObject({
    id: Id,
    fileName: z.string(),
    bytes: z.int().min(1),
    measures: ScanMeasures,
    status: ScanStatus,
    stage: ScanStage.nullable(),
    /** Why it stopped and what can be done, in Spanish. */
    problem: z.string().min(1).nullable(),
    /** Whether what it needs to go on is still there. */
    canRetry: z.boolean(),
    /** When the original goes, at the latest: seven days after it arrived. Null once it is gone. */
    videoUntil: IsoDateTime.nullable(),
    createdBy: EventActor,
    createdAt: IsoDateTime,
    acceptedAt: IsoDateTime.nullable(),
  })
  .refine(
    ({ status, problem }) => (status === 'failed') === (problem !== null),
    'Un escaneo que falla dice por qué, y uno que no falla no tiene nada que decir',
  )
export type Scan = z.infer<typeof Scan>

/** Whether a video can be scanned here at all. Everything else works the same without it. */
export const ScanService = z.strictObject({
  state: z.enum(['ready', 'simulated', 'off', 'incomplete']),
  /** What is missing and how to put it, in Spanish. Null when `ready`. */
  problem: z.string().min(1).max(500).nullable(),
})
export type ScanService = z.infer<typeof ScanService>

/** Column-major 4x4 matrix from splat space to plan space, both in metres and y up. */
const ToPlan = z.array(z.number()).length(16)

/** The place as it is, for whoever has `realview.see`. Agents have no way to it (ADR 014). */
export const RealView = z.strictObject({
  scanId: Id,
  /** The floor of the current plan it lies on. */
  floorId: Id,
  format: z.enum(['spz', 'sog']),
  bytes: z.int().min(1),
  toPlan: ToPlan,
})
export type RealView = z.infer<typeof RealView>

/** The recording, as the body of the request, not inside a form: it is written as it arrives. */
export const SCAN_VIDEO_PATH = '/api/scans/{scanId}/video'
/** The file for Spark. */
export const REAL_VIEW_PATH = '/api/scans/{scanId}/real-view'

const scanParams = z.strictObject({ scanId: Id })

export const scanEndpoints = {
  listScans: endpoint({
    method: 'get',
    path: '/api/scans',
    summary: 'Escaneos de la oficina, del más reciente al más antiguo',
    response: z.strictObject({ scans: z.array(Scan), service: ScanService }),
  }),
  createScan: endpoint({
    method: 'post',
    path: '/api/scans',
    summary: 'Prepara un escaneo. Después se sube el vídeo a `SCAN_VIDEO_PATH`, y empieza solo',
    body: ScanInput,
    response: Scan,
  }),
  getScan: endpoint({
    method: 'get',
    path: '/api/scans/{scanId}',
    summary: 'Cómo va un escaneo y, cuando termina, el borrador de la planta',
    params: scanParams,
    response: z.strictObject({ scan: Scan, result: ScanResult.nullable() }),
  }),
  retryScan: endpoint({
    method: 'post',
    path: '/api/scans/{scanId}/retry',
    summary: 'Sigue un escaneo que falló, desde donde se quedó',
    params: scanParams,
    response: Scan,
  }),
  acceptScan: endpoint({
    method: 'post',
    path: '/api/scans/{scanId}/accept',
    summary: 'Guarda la planta corregida como versión nueva, y borra el vídeo y los fotogramas',
    params: scanParams,
    body: z.strictObject({
      ...SavePlanRequest.shape,
      /** Which floor of that plan is the one in the video. */
      floorId: Id,
    }),
    response: PlanVersionInfo,
  }),
  deleteScan: endpoint({
    method: 'delete',
    path: '/api/scans/{scanId}',
    summary: 'Borra un escaneo con su vídeo, su borrador y su vista real. La planta no se toca',
    params: scanParams,
    response: Done,
  }),
  listRealViews: endpoint({
    method: 'get',
    path: '/api/office/real-views',
    summary: 'La vista real de cada planta que la tiene',
    response: z.strictObject({ realViews: z.array(RealView) }),
  }),
  alignRealView: endpoint({
    method: 'put',
    path: '/api/scans/{scanId}/alignment',
    summary: 'Corrige cómo cae la vista real sobre la planta',
    params: scanParams,
    body: z.strictObject({ toPlan: ToPlan }),
    response: RealView,
  }),
}
