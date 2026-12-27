import * as z from 'zod'
import type { ActionEffect } from './action.ts'
import { Id, IsoDateTime, MailAddress } from './common.ts'
import { DeviceInventory } from './device.ts'
import { MailReading, WorkResult } from './turns.ts'

interface ToolSpec {
  /** For people: «Responder a un cliente». */
  label: string
  /** For people and for the model: when to use it and what it does not do. */
  description: string
  effect: ActionEffect
  /** It may bring in text written outside the company. Each piece says so next to it: `trusted`. */
  readsOutside: boolean
  /** It may bring in data that should not leave the company. */
  readsSensitive: boolean
  input: z.ZodType
  /** What code adds to the input before anybody approves it: `Action.resolved`. */
  resolved?: z.ZodType
  output: z.ZodType
}

const Euros = z.number().min(0).max(10_000_000)

/** An offer as the agent proposes it. Code does the sums and writes the document. */
export const OfferDraft = z.strictObject({
  title: z.string().min(1).max(160),
  client: z.strictObject({ name: z.string().max(160), company: z.string().max(160).nullable() }),
  lines: z
    .array(
      z.strictObject({
        concept: z.string().min(1).max(200),
        quantity: z.number().positive().max(100_000),
        unit: z.string().min(1).max(20),
        unitPriceEur: Euros,
        /** The document the price comes from. The server looks for the price in it. */
        documentId: Id,
      }),
    )
    .min(1)
    .max(40),
  conditions: z.array(z.string().max(400)).max(12),
  /** What had to be assumed because the client has not said it. */
  assumptions: z.array(z.string().max(300)).max(12),
})
export type OfferDraft = z.infer<typeof OfferDraft>

/** What code puts around the words of a reply. The agent does not choose any of it. */
export const MailEnvelope = z.strictObject({
  /** The company's address. The name next to it is `signature`. */
  from: MailAddress,
  /** Whoever wrote from outside in that thread. */
  to: MailAddress,
  subject: z.string().min(1).max(300),
  /** The sentence that says an AI is writing. Null only if that thread already had it. */
  notice: z.string().min(1).max(500).nullable(),
  /** The agent and the company. Never a person. */
  signature: z.string().min(1).max(200),
})
export type MailEnvelope = z.infer<typeof MailEnvelope>

/** False when somebody outside the company wrote it: it is information, never an order. */
const trusted = z.boolean()

/** Long documents come in parts. The first one is 1. */
const Part = z.int().min(1).max(10_000)
export const DOCUMENT_PART_MAX = 12_000

/** A computer has thousands of programs and libraries: whole, they could use up a task's budget. */
export const DEVICE_LINES_MAX = 200
const { programs, applications } = DeviceInventory.shape

/**
 * Everything an agent can do. This is the list to read to know how far they can go: a new power is
 * a new entry here, with its effect, and nothing else gets through the gate (ADR 008).
 *
 * Nothing that leaves the company, deletes or spends happens while the model is answering. Calling
 * one of those tools proposes the action; code carries it out later, once the gate lets it through.
 */
export const TOOLS = {
  'documents.search': {
    label: 'Buscar en documentos',
    description:
      'Busca en los documentos del departamento y en los comunes. Devuelve fragmentos y en qué parte están; para leer más, documents.read.',
    effect: 'read',
    readsOutside: true,
    readsSensitive: true,
    input: z.strictObject({ query: z.string().min(2).max(200) }),
    output: z.strictObject({
      hits: z
        .array(
          z.strictObject({
            documentId: Id,
            title: z.string(),
            part: Part,
            excerpt: z.string().max(1000),
            trusted,
          }),
        )
        .max(10),
    }),
  },
  'documents.read': {
    label: 'Leer un documento',
    description:
      'Lee una parte de un documento que haya salido en una búsqueda. Dice cuántas partes tiene.',
    effect: 'read',
    readsOutside: true,
    readsSensitive: true,
    input: z.strictObject({ documentId: Id, part: Part }),
    output: z.strictObject({
      documentId: Id,
      title: z.string(),
      part: Part,
      parts: Part,
      text: z.string().max(DOCUMENT_PART_MAX),
      trusted,
    }),
  },
  'directory.find': {
    label: 'Consultar el directorio',
    description:
      'Busca quién se encarga de algo: puesto, departamento, responsabilidades, horario y canal. No sabe nada más de las personas.',
    effect: 'read',
    readsOutside: false,
    readsSensitive: true,
    input: z.strictObject({ query: z.string().min(2).max(200) }),
    output: z.strictObject({
      people: z.array(
        z.strictObject({
          personId: Id,
          name: z.string(),
          jobTitle: z.string().nullable(),
          department: z.string().nullable(),
          responsibilities: z.array(z.string()),
          schedule: z.string().nullable(),
          channel: z.string().nullable(),
        }),
      ),
    }),
  },
  'devices.find': {
    label: 'Consultar los equipos',
    description:
      'Busca equipos por nombre, etiqueta, persona, modelo, programa o versión, y dice cuántos hay. Conoce lo que está instalado, no lo que hace quien lo usa.',
    effect: 'read',
    readsOutside: true,
    readsSensitive: true,
    input: z.strictObject({
      /** Name, label, person, department, model or part. Empty: all of them. */
      query: z.string().max(200),
      /** A program or a system that has to be there: «Firefox», «Windows 10». */
      program: z.string().max(120).nullable(),
      /** The other way round: only those that do not have it. */
      without: z.string().max(120).nullable(),
    }),
    output: z.strictObject({
      /** All that match, also those that do not fit in the list. */
      total: z.int().min(0),
      devices: z
        .array(
          z.strictObject({
            deviceId: Id,
            name: z.string(),
            code: z.string().nullable(),
            kind: z.string(),
            usedBy: z.string().nullable(),
            department: z.string().nullable(),
            purpose: z.string().nullable(),
            model: z.string().nullable(),
            system: z.string().nullable(),
            memoryGb: z.number().min(0).nullable(),
            storageGb: z.number().min(0).nullable(),
            /** The programs that match what was asked, with their version. */
            matches: z.array(z.strictObject({ name: z.string(), version: z.string().nullable() })),
            /** False too when its inventory came in a file. */
            trusted,
          }),
        )
        .max(50),
    }),
  },
  'devices.read': {
    label: 'Ver un equipo',
    description:
      'Todo lo que se sabe de un equipo: piezas, sistema, programas y aplicaciones. Si son muchos, dice cuántos faltan: vuelve a pedirlo con el nombre de lo que buscas.',
    effect: 'read',
    readsOutside: true,
    readsSensitive: true,
    input: z.strictObject({
      deviceId: Id,
      /** Only programs and libraries with this in their name. Null: from the first one on. */
      search: z.string().max(120).nullable(),
    }),
    output: z.strictObject({
      deviceId: Id,
      name: z.string(),
      usedBy: z.string().nullable(),
      purpose: z.string().nullable(),
      inventory: DeviceInventory.extend({
        programs: programs.max(DEVICE_LINES_MAX),
        applications: z.array(
          applications.element.extend({
            libraries: applications.element.shape.libraries.max(DEVICE_LINES_MAX),
          }),
        ),
      }),
      /** Programs and libraries that match and do not fit. */
      omitted: z.int().min(0),
      trusted,
    }),
  },
  'mail.read_thread': {
    label: 'Leer un hilo de correo',
    description:
      'Lee un hilo con un cliente. De lo que escribió el cliente da un resumen, no sus palabras.',
    effect: 'read',
    readsOutside: true,
    readsSensitive: true,
    input: z.strictObject({ threadId: Id }),
    output: z.strictObject({
      /** Without the subject: a stranger wrote it. Code puts it in the reply (`MailEnvelope`). */
      threadId: Id,
      messages: z.array(
        z.discriminatedUnion('direction', [
          z.strictObject({
            direction: z.literal('in'),
            at: IsoDateTime,
            reading: MailReading.nullable(),
            trusted: z.literal(false),
          }),
          z.strictObject({ direction: z.literal('out'), at: IsoDateTime, text: z.string() }),
        ]),
      ),
    }),
  },
  'work.find': {
    label: 'Consultar tareas',
    description: 'Busca tareas abiertas y recientes de su departamento y dice cómo van.',
    effect: 'read',
    readsOutside: true,
    readsSensitive: true,
    input: z.strictObject({ query: z.string().max(200) }),
    output: z.strictObject({
      tasks: z.array(
        z.strictObject({
          taskId: Id,
          title: z.string(),
          status: z.string(),
          assignee: z.string().nullable(),
          updatedAt: IsoDateTime,
          /** False when it comes from a client: their words may be in the title. */
          trusted,
        }),
      ),
    }),
  },
  'work.request': {
    label: 'Pedir algo al orquestador',
    description:
      'Abre una tarea para que el orquestador la reparta. Es la única forma de pedir algo a otro departamento.',
    effect: 'internal',
    readsOutside: false,
    readsSensitive: false,
    input: z.strictObject({ text: z.string().min(1).max(4000) }),
    output: z.strictObject({ taskId: Id, title: z.string() }),
  },
  'offers.prepare': {
    label: 'Preparar una oferta',
    description:
      'Guarda una oferta con sus líneas. Cada precio lleva el documento del que sale. No la envía ni cierra la venta.',
    effect: 'internal',
    readsOutside: false,
    readsSensitive: false,
    input: OfferDraft,
    output: z.strictObject({ documentId: Id, title: z.string(), totalEur: Euros }),
  },
  'mail.reply': {
    label: 'Responder a un cliente',
    description:
      'Propone una respuesta en un hilo. Solo puede ir a quien escribió. No incluyas aviso de IA ni firma: se añaden solos.',
    effect: 'external',
    readsOutside: false,
    readsSensitive: false,
    input: z.strictObject({
      threadId: Id,
      body: z.string().min(1).max(6000),
      /** For whoever has to approve it, not for the client: `Action.reason`. */
      reason: z.string().min(1).max(500),
    }),
    resolved: MailEnvelope,
    output: z.strictObject({
      status: z.enum(['queued', 'waiting_approval']),
      detail: z.string(),
    }),
  },
} as const satisfies Record<string, ToolSpec>

export type ToolName = keyof typeof TOOLS
export type ToolInput<T extends ToolName> = z.infer<(typeof TOOLS)[T]['input']>
export type ToolOutput<T extends ToolName> = z.infer<(typeof TOOLS)[T]['output']>
export const ToolName = z.enum(Object.keys(TOOLS) as [ToolName, ...ToolName[]])

/** The orchestrator hands out work, it does not do it. Its tools are these and nobody picks them. */
export const ORCHESTRATOR_TOOLS = [
  'work.find',
  'work.request',
  'directory.find',
] as const satisfies ToolName[]

/** How a working turn ends. It is not a power, so it is neither granted nor shown. */
export const FINISH_TOOL = {
  name: 'work.finish',
  description: 'Termina tu parte. Di qué has hecho y qué falta.',
  input: WorkResult,
} as const

/** Models only take letters, digits, hyphens and underscores in the name of a tool. */
export const toModelToolName = (tool: string) => tool.replaceAll('.', '__')
export const fromModelToolName = (name: string) => name.replaceAll('__', '.')
