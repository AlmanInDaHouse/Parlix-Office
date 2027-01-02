import { randomUUID } from 'node:crypto'
import { loadConfig } from '../../../apps/server/src/config.ts'
import { openDatabase } from '../../../apps/server/src/db/index.ts'
import { openAction } from '../../../apps/server/src/modules/approvals/open.ts'
import { tasksOfActions } from '../../../apps/server/src/modules/work/index.ts'
import { task, taskDepartment, taskStep } from '../../../apps/server/src/modules/work/tables.ts'
import type { DataUsed } from '../../../packages/contracts/src/index.ts'
import { brisaNorte } from '../../../packages/testkit/src/index.ts'

/**
 * An agent that asks permission to answer a client. Until the agents have a mailbox (spec 302) the simulated model
 * proposes no mail, so this one is put in the database, by the same way in that the server uses: from there on
 * everything is real, its event, who can decide it and what comes of it.
 */
export const MAIL = {
  from: 'hola@brisanorte.example',
  to: 'marina@clinicasol.example',
  subject: 'Re: El aire de la sala de espera hace ruido',
  notice:
    'Te escribe un asistente de IA de Brisa Norte. Si prefieres hablar con una persona, contesta a este correo y te llamamos.',
  signature: 'Agente de atención\nBrisa Norte · Climatización',
}
export const BODY = `Hola, Marina:

Gracias por escribirnos. Por lo que cuentas, lo más probable es que el ruido venga del filtro o de un tornillo suelto en la rejilla.

Podemos pasar el martes a las 10:00 a revisarlo. Si la avería entra en la garantía, no tiene coste.

¿Te viene bien?`

const agentCalled = (name: string) => {
  const found = brisaNorte.agents.find((agent) => agent.name === name)
  if (!found) throw new Error(`En Brisa Norte no hay ningún ${name}`)
  return found
}
export const CARE = agentCalled('Agente de atención')
const CHIEF = agentCalled('Orquestador')
/** One that the example company does not have: whoever looks at it is told that there was something else. */
const GONE = '0a0000ff-0000-4000-8000-00000000dead'

export async function askPermission({
  title = 'El aire de la sala de espera hace ruido',
  body = BODY,
  documentId = null,
}: {
  title?: string
  body?: string
  /** One that the agent has looked at, and that can be opened. */
  documentId?: string | null
} = {}): Promise<{ taskId: string; approvalId: string }> {
  const database = openDatabase(loadConfig().database)
  const dataUsed: DataUsed[] = [
    {
      kind: 'document',
      id: GONE,
      label: 'Contrato de mantenimiento de Clínica Sol',
      sensitivity: 'sensitive',
      trusted: true,
    },
    ...(documentId
      ? [
          {
            kind: 'document',
            id: documentId,
            label: 'Condiciones de garantía',
            sensitivity: 'internal',
            trusted: true,
          } as const,
        ]
      : []),
  ]
  try {
    return await database.withOrg(brisaNorte.id, async (tx) => {
      const [taskId, planId, stepId] = [randomUUID(), randomUUID(), randomUUID()]
      await tx.insert(task).values({
        id: taskId,
        runId: taskId,
        title,
        request: `${title}. ¿Podéis pasar a mirarlo?`,
        trusted: false,
        origin: 'mail',
        requestedBy: { type: 'external', id: null, label: 'Marina Ruiz' },
        budgetUsd: 0.25,
      })
      // Whoever runs the department that has it can read it, as with any other one.
      if (CARE.departmentId) {
        await tx.insert(taskDepartment).values({ taskId, departmentId: CARE.departmentId })
      }
      // What the agents have already done when somebody gets to see what one of them asks.
      const [part, at] = ['Contestar al cliente', new Date()]
      const done = { taskId, status: 'done', startedAt: at, finishedAt: at } as const
      const by = ({ id, name }: { id: string; name: string }) => ({
        agentId: id,
        party: { type: 'agent' as const, id, label: name },
      })
      await tx.insert(taskStep).values([
        {
          ...done,
          ...by(CHIEF),
          id: planId,
          index: 0,
          kind: 'plan',
          title: 'Repartir el trabajo',
          summary: 'Lo lleva atención al cliente.',
          outcome: {
            title,
            summary: 'Lo lleva atención al cliente.',
            decision: 'work',
            steps: [{ agentId: CARE.id, title: part, instruction: 'Propón una visita.' }],
            handoffTo: null,
            question: null,
            closeReason: null,
          },
        },
        {
          ...done,
          ...by(CARE),
          id: stepId,
          index: 1,
          kind: 'work',
          title: part,
          summary: 'He preparado la respuesta. Falta el permiso para enviarla.',
          planStepId: planId,
          planPosition: 0,
          outcome: { summary: 'He preparado la respuesta.', missing: [], documentIds: [] },
        },
        {
          ...done,
          ...by(CHIEF),
          index: 2,
          kind: 'review',
          title: part,
          summary: 'Está bien.',
          reviewsStepId: stepId,
          reviewsAgentId: CARE.id,
          outcome: { ok: true, problems: [] },
        },
      ])
      const row = await tasksOfActions.change(tx, taskId, () =>
        openAction(
          tx,
          {
            taskId,
            stepId,
            agentId: CARE.id,
            agentName: CARE.name,
            departmentId: CARE.departmentId,
            tool: 'mail.reply',
            effect: 'external',
            args: { threadId: 'hilo-de-prueba', body },
            resolved: MAIL,
            reason: 'Ha avisado de una avería y hay hueco el martes por la mañana.',
            dataUsed,
            recipient: MAIL.to,
          },
          'new_recipient',
        ),
      )
      return { taskId, approvalId: row.id }
    })
  } finally {
    await database.close()
  }
}
