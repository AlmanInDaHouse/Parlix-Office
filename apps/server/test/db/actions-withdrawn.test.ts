import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cancelTask } from '../../src/modules/work/manage.ts'
import { composeMail, enqueueOutgoing, wakeOutgoing } from '../../src/outbox/index.ts'
import { type ActionBench, openActionBench, support } from './action-bench.ts'
import { addAction, reply } from './actions.ts'
import { finishes, plansFor, reviews, uses } from './task-bench.ts'
import { untilWaiting } from './waiting.ts'
import { addTask, agentCalled } from './work.ts'

// What an agent had asked to do outside and nobody wants any more, because its task is cancelled or its part is done
// again (spec 301). Either it has left or it is taken back, and never both.

let bench: ActionBench
beforeAll(async () => {
  bench = await openActionBench()
})
beforeEach(() => bench.reset())
afterAll(() => bench?.close())

const POSTPONED = { outcome: 'postponed', reason: 'Ahora no lo aceptan.' } as const
const cancel = (taskId: string) => cancelTask(bench.marta, taskId)
const mailTo = (to: string) => composeMail({ to, subject: 'Prueba', paragraphs: [], closing: '' })
/** Comes back when another one has left: by then, whatever was waiting before it has had its chance. */
async function anotherLeaves() {
  const to = bench.newClient()
  await bench.inCompany((tx) => enqueueOutgoing(tx, `prueba:${to}`, mailTo(to)))
  await expect.poll(() => bench.inbox(to)).toHaveLength(1)
}
const flowOf = async (actionId: string) =>
  (await bench.admin.query('SELECT state FROM flow WHERE id = $1', [actionId])).rows[0]?.state

describe('when its task is cancelled', () => {
  it('what was waiting for a person is taken back, by whoever cancels it', async () => {
    const { taskId, row } = await bench.proposed()
    await cancel(taskId)
    expect(await bench.actionOf(taskId)).toMatchObject({
      status: 'withdrawn',
      decidedBy: { type: 'user', label: 'Marta Quiroga' },
      outcome: null,
      note: null,
    })
    await expect(bench.decide(row)).rejects.toMatchObject({ code: 'conflict' })
    expect(await bench.mailsOf(row.id)).toEqual([])
    await expect.poll(() => flowOf(row.id)).toBe('finished')
    const audited = (await bench.auditOf(row.id)).map(({ action, actor }) => [action, actor.label])
    expect(audited).toEqual([['approval.withdrawn', 'Marta Quiroga']])
  })

  it('is taken back in the same transaction: if that is not saved, it goes on waiting', async () => {
    const { taskId, row } = await bench.proposed()
    await bench.admin.query(`CREATE FUNCTION public.no_closing() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'no se cierra'; END $$`)
    await bench.admin.query(`CREATE CONSTRAINT TRIGGER no_closing AFTER UPDATE ON task
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'cancelled')
      EXECUTE FUNCTION public.no_closing()`)
    await expect(cancel(taskId)).rejects.toThrow()
    await bench.admin.query('DROP FUNCTION public.no_closing CASCADE')
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'pending' })
    await bench.decide(row)
    await bench.until(taskId, 'done')
    expect(await bench.mailsOf(row.id)).toHaveLength(1)
  })

  it('nor is the task cancelled if what it had asked for cannot be taken back', async () => {
    const { taskId } = await bench.proposed()
    await bench.admin.query(`CREATE FUNCTION public.no_taking() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'no se retira'; END $$`)
    await bench.admin.query(`CREATE TRIGGER no_taking BEFORE UPDATE ON action
      FOR EACH ROW WHEN (NEW.status = 'withdrawn') EXECUTE FUNCTION public.no_taking()`)
    await expect(cancel(taskId)).rejects.toThrow()
    await bench.admin.query('DROP FUNCTION public.no_taking CASCADE')
    expect(await bench.read(taskId)).toMatchObject({ task: { status: 'waiting_approval' } })
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'pending' })
    await cancel(taskId)
  })

  it('so is what had been asked for in a task that came out of it', async () => {
    const daughters = new Set<string>()
    bench.model(({ kind, used, parts, taskId }) => {
      // It is only said in its plan: whoever does it gets what the plan says.
      if (parts.some(({ text }) => text.includes('Contesta tú a Inés.'))) daughters.add(taskId)
      if (kind === 'plan') return plansFor(support.id)
      if (kind !== 'work') return undefined
      if (used.length > 0) return finishes('Hecho.')
      return daughters.has(taskId)
        ? uses('mail.reply', reply())
        : uses('work.request', { text: 'Contesta tú a Inés.' })
    })
    const taskId = await bench.ask('Que alguien conteste a Inés.')
    await expect.poll(async () => (await bench.read(taskId)).childTaskIds).toHaveLength(1)
    const [daughterId = ''] = (await bench.read(taskId)).childTaskIds
    await bench.until(daughterId, 'waiting_approval')
    const row = await bench.actionOf(daughterId)
    await cancel(taskId)
    expect(await bench.actionOf(daughterId)).toMatchObject({ status: 'withdrawn', outcome: null })
    await expect(bench.decide(row)).rejects.toMatchObject({ code: 'conflict' })
    await expect.poll(() => flowOf(row.id)).toBe('finished')
  })

  it('what was approved and waits for its agent to be let go is taken back too', async () => {
    const to = bench.newClient()
    const { taskId, row } = await bench.proposed()
    await bench.halt(true)
    await bench.looksAfter(row.id, () => bench.decide(row))
    await cancel(taskId)
    await bench.halt(false)
    await expect.poll(() => flowOf(row.id)).toBe('finished')
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'withdrawn', outcome: null })
    expect(await bench.mailsOf(row.id)).toEqual([])
    expect(bench.inbox(to)).toEqual([])
  })

  it('nothing is decided nor done for a task that is closed, whoever forgot to take it back', async () => {
    const close = (taskId: string) =>
      bench.admin.query("UPDATE task SET status = 'failed', closed_at = now() WHERE id = $1", [
        taskId,
      ])
    const waiting = await bench.proposed()
    await close(waiting.taskId)
    await expect(bench.decide(waiting.row)).rejects.toMatchObject({ code: 'conflict' })
    expect(await bench.actionOf(waiting.taskId)).toMatchObject({ status: 'pending' })

    const { taskId, row } = await bench.proposed()
    await bench.halt(true)
    await bench.looksAfter(row.id, () => bench.decide(row))
    await close(taskId)
    await bench.halt(false)
    await expect.poll(() => flowOf(row.id)).toBe('finished')
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'withdrawn', outcome: null })
    expect(await bench.mailsOf(row.id)).toEqual([])
  })

  it('waits for whoever has it in their hands, and does not undo what they have done', async () => {
    const { taskId, row } = await bench.proposed()
    await bench.admin.query('BEGIN')
    await bench.admin.query(
      `UPDATE action SET status = 'approved', decided_at = now(), carried_out_at = now(), outcome = 'done',
         decided_by = '{"type":"user","id":"1","label":"Prueba"}' WHERE id = $1`,
      [row.id],
    )
    const cancelled = cancel(taskId)
    await untilWaiting(bench.test, 1, cancelled)
    await bench.admin.query('COMMIT')
    await cancelled
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'approved', outcome: 'done' })
  })

  it('what was done and is still in the outbox does not leave', async () => {
    const to = bench.newClient()
    bench.mail.plan(to, POSTPONED)
    const { taskId, row } = await holdingTheTask()
    await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ status: 'pending', attempts: 1 })
    await cancel(taskId)
    expect(await bench.mailOf(row.id)).toMatchObject({ status: 'discarded' })
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'withdrawn', outcome: null })
    expect(bench.inbox(to)).toEqual([])
  })

  it('what is on its way out stops before its last word', async () => {
    const to = bench.newClient()
    const slow = bench.slowly(to)
    const { taskId, row } = await holdingTheTask()
    await slow.begun
    await cancel(taskId)
    slow.end()
    await expect
      .poll(() => bench.mailOf(row.id))
      .toMatchObject({ status: 'discarded', unwanted: true })
    expect(bench.inbox(to)).toEqual([])
  })

  describe('and it had been asked for in one that came out of it and is already closed', () => {
    const helper = agentCalled('Agente de administración').id

    /** The mother goes on with something else, and its daughter is over as soon as its mail is in the outbox. */
    async function closedDaughter() {
      const daughters = new Set<string>()
      const other = Promise.withResolvers<void>()
      bench.model(async ({ kind, used, parts, taskId }) => {
        const says = (what: string) => parts.some(({ text }) => text.includes(what))
        if (says('Contesta tú a Inés.')) daughters.add(taskId)
        const isDaughter = daughters.has(taskId)
        if (kind === 'plan') return isDaughter ? plansFor(support.id) : plansFor(support.id, helper)
        if (kind !== 'work') return undefined
        if (isDaughter) return used.length > 0 ? finishes('Hecho.') : uses('mail.reply', reply())
        if (says('Haz la parte 2.')) await other.promise
        else if (used.length === 0) return uses('work.request', { text: 'Contesta tú a Inés.' })
        return finishes('Hecho.')
      })
      const taskId = await bench.ask('Que alguien conteste a Inés, y mira otra cosa.')
      await expect.poll(async () => (await bench.read(taskId)).childTaskIds).toHaveLength(1)
      const [daughterId = ''] = (await bench.read(taskId)).childTaskIds
      await bench.until(daughterId, 'waiting_approval')
      const row = await bench.actionOf(daughterId)
      await bench.decide(row)
      await bench.until(daughterId, 'done')
      return { taskId, daughterId, row }
    }
    /** What whoever reads the task gets to know of how it ended, and what stays in the log. */
    async function saidOf(taskId: string) {
      const { steps } = await bench.read(taskId)
      const entries = await bench.auditOf(taskId)
      const entry = entries.find(({ action }) => action === 'task.cancelled')
      return { summary: steps.at(-1)?.summary, details: entry?.details }
    }
    const ALL_BACK = { summary: 'La ha cancelado Marta Quiroga.', details: [] }
    const TOO_LATE = {
      summary:
        'La ha cancelado Marta Quiroga. No se ha podido retirar lo que ya había salido o estaba saliendo: «Responder a un cliente».',
      details: [{ label: 'Qué no se ha podido retirar', value: '«Responder a un cliente»' }],
    }

    it('does not leave if they had put it off', async () => {
      const to = bench.newClient()
      bench.mail.plan(to, POSTPONED)
      const { taskId, daughterId, row } = await closedDaughter()
      const put = { status: 'pending', attempts: 1 }
      await expect.poll(() => bench.mailOf(row.id)).toMatchObject(put)
      await cancel(taskId)
      expect(await bench.mailOf(row.id)).toMatchObject({ status: 'discarded' })
      expect(await bench.actionOf(daughterId)).toMatchObject({
        status: 'withdrawn',
        decidedBy: { type: 'user', label: 'Marta Quiroga' },
        outcome: null,
      })
      await bench.admin.query('UPDATE outbox SET not_before = NULL WHERE action_id = $1', [row.id])
      await bench.inCompany(wakeOutgoing)
      await anotherLeaves()
      expect(bench.inbox(to)).toEqual([])
      expect(await saidOf(taskId)).toEqual(ALL_BACK)
      // It had already ended, and that is how it ended.
      expect(await bench.read(daughterId)).toMatchObject({ task: { status: 'done' } })
    })

    it('stops before its last word if it was being sent', async () => {
      const to = bench.newClient()
      const slow = bench.slowly(to)
      const { taskId, row } = await closedDaughter()
      await slow.begun
      await cancel(taskId)
      // Nobody can tell yet whether it is in time.
      expect(await saidOf(taskId)).toEqual(TOO_LATE)
      slow.end()
      const stopped = { status: 'discarded', unwanted: true }
      await expect.poll(() => bench.mailOf(row.id)).toMatchObject(stopped)
      expect(bench.inbox(to)).toEqual([])
    })

    it('has left if it had said its last word, and whoever cancels gets to know', async () => {
      const to = bench.newClient()
      bench.mail.plan(to, 'unheard')
      const [gone, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
      const { hasArrived } = bench.mail
      bench.mail.hasArrived = async (...which) => {
        gone.resolve()
        await goOn.promise
        return hasArrived.apply(bench.mail, which)
      }
      try {
        const { taskId, daughterId, row } = await closedDaughter()
        await gone.promise
        await cancel(taskId)
        expect(await saidOf(taskId)).toEqual(TOO_LATE)
        goOn.resolve()
        await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ status: 'sent' })
        const done = { status: 'approved', outcome: 'done' }
        expect(await bench.actionOf(daughterId)).toMatchObject(done)
        expect(bench.inbox(to)).toHaveLength(1)
      } finally {
        goOn.resolve()
        bench.mail.hasArrived = hasArrived
      }
    })

    it('is taken back as well if that one closes at the very moment of cancelling', async () => {
      await bench.halt(true)
      const { taskId, actionId } = await bench.inCompany(async (tx) => {
        const mother = await addTask(tx)
        const actionId = await addAction(tx, {
          taskId: await addTask(tx, { parentTaskId: mother }),
          agentId: support.id,
          rule: null,
          status: 'allowed',
          outcome: 'done',
          carriedOutAt: new Date(),
        })
        await enqueueOutgoing(tx, `prueba:${actionId}`, mailTo(bench.newClient()), { actionId })
        return { taskId: mother, actionId }
      })
      await bench.admin.query('BEGIN')
      const closing = "UPDATE task SET status = 'done', closed_at = now() WHERE parent_task_id = $1"
      await bench.admin.query(closing, [taskId])
      const cancelled = cancel(taskId)
      await untilWaiting(bench.test, 1, cancelled)
      await bench.admin.query('COMMIT')
      await cancelled
      await bench.halt(false)
      expect(await bench.mailOf(actionId)).toMatchObject({ status: 'discarded' })
    })
  })

  /** One that is approved and done while its task goes on with something else, and can still be cancelled. */
  async function holdingTheTask() {
    const other = Promise.withResolvers<void>()
    bench.model(async ({ kind, used, taskId }) => {
      if (kind === 'plan') return plansFor(support.id, support.id)
      if (kind !== 'work') return undefined
      if (bench.turnsOf(taskId, 'work').length > 2) await other.promise
      return used.length > 0 ? finishes('Hecho.') : uses('mail.reply', reply())
    })
    const taskId = await bench.ask('Contesta a Inés, y mira otra cosa.')
    await expect.poll(() => bench.turnsOf(taskId, 'work').length).toBe(3)
    const row = await bench.actionOf(taskId)
    await bench.decide(row)
    await expect.poll(() => bench.actionOf(taskId)).toMatchObject({ outcome: 'done' })
    return { taskId, row }
  }

  describe('at the same time as somebody approves it', () => {
    /** Both of them wait for the task, in this order, and then there is nobody in their way. */
    async function race(
      taskId: string,
      first: () => Promise<unknown>,
      second: () => Promise<unknown>,
    ) {
      await bench.admin.query('BEGIN')
      await bench.admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [taskId])
      const one = first()
      await untilWaiting(bench.test, 1, one)
      const other = second()
      await untilWaiting(bench.test, 2, other)
      const both = Promise.allSettled([one, other])
      await bench.admin.query('COMMIT')
      return (await both).map((end) => (end.status === 'fulfilled' ? 'sí' : end.reason.code))
    }

    it.each(['approve', 'cancel'])('it is either done or taken back (first to %s)', async (who) => {
      const to = bench.newClient()
      const { taskId, row } = await bench.proposed()
      const approve = () => bench.decide(row)
      const stop = () => cancel(taskId)
      const ends = await race(
        taskId,
        ...((who === 'approve' ? [approve, stop] : [stop, approve]) as [
          () => Promise<unknown>,
          () => Promise<unknown>,
        ]),
      )
      // Whoever is the second one may still be in time: it has been approved, and it has not been done yet.
      expect(ends).toEqual(who === 'approve' ? ['sí', 'sí'] : ['sí', 'conflict'])
      await expect.poll(() => flowOf(row.id)).toBe('finished')
      expect(await bench.actionOf(taskId)).toMatchObject({ status: 'withdrawn', outcome: null })
      expect(await bench.mailsOf(row.id)).toEqual([])
      expect(bench.inbox(to)).toEqual([])
      expect(await bench.read(taskId)).toMatchObject({ task: { status: 'cancelled' } })
    })

    it('and it was already being done, it is done, and only then taken back from the outbox', async () => {
      const to = bench.newClient()
      const { taskId, row } = await bench.proposed()
      const doing = Promise.withResolvers<void>()
      const goOn = Promise.withResolvers<void>()
      bench.world.beforeCarryingOut = () => {
        doing.resolve()
        return goOn.promise
      }
      // So that it is still there when it is taken back.
      bench.mail.plan(to, POSTPONED)
      await bench.decide(row)
      await doing.promise
      const cancelled = cancel(taskId).catch((error) => error.code)
      await untilWaiting(bench.test, 1, cancelled)
      goOn.resolve()
      // It closes by itself as soon as it is done, unless whoever cancels it gets there first.
      const end = await cancelled
      await expect.poll(() => flowOf(row.id)).toBe('finished')
      const now = await bench.actionOf(taskId)
      const mail = await bench.mailOf(row.id)
      expect(mail).toBeDefined()
      if (end === 'conflict') expect(now).toMatchObject({ status: 'approved', outcome: 'done' })
      else {
        // One or the other: taken back with its mail, or on its way out with its last word still to say.
        if (now.status === 'withdrawn') expect(mail.status).toBe('discarded')
        else expect(mail).toMatchObject({ unwanted: true })
        await expect.poll(() => bench.mailOf(row.id)).toMatchObject({ status: 'discarded' })
        expect(bench.inbox(to)).toEqual([])
      }
    })
  })
})

describe('when its part is done again because it does not pass its review', () => {
  const lastUse = (taskId: string) => bench.turnsOf(taskId, 'work').at(-1)?.used.at(-1)

  it('what it had proposed is taken back, and only what it proposes now can be approved', async () => {
    const to = bench.newClient()
    bench.going([['Hola, Inés.'], ['Buenos días, Inés.']], [['Falta saludar mejor.']])
    const taskId = await bench.ask('Contesta a Inés.')
    await bench.until(taskId, 'waiting_approval')
    await expect.poll(() => bench.actionsOf(taskId)).toHaveLength(2)
    await bench.until(taskId, 'waiting_approval')
    const [first, second] = await bench.actionsOf(taskId)
    if (!first || !second) throw new Error('Faltan acciones')
    expect(first).toMatchObject({ status: 'withdrawn', decidedBy: { type: 'system' } })
    expect(second).toMatchObject({ status: 'pending', args: { body: 'Buenos días, Inés.' } })
    await expect(bench.decide(first)).rejects.toMatchObject({ code: 'conflict' })
    await bench.decide(second)
    await bench.until(taskId, 'done')
    await expect.poll(() => bench.inbox(to)).toHaveLength(1)
    expect(bench.inbox(to)[0]?.text).toContain('Buenos días')
  })

  it('what was let and waits for its agent is taken back, and so is what has not left the outbox', async () => {
    await bench.autonomy('autonomous')
    const to = bench.newClient()
    bench.mail.plan(to, POSTPONED)
    bench.going([['Hola, Inés.'], ['Buenos días, Inés.']], [['Falta saludar mejor.']])
    const taskId = await bench.ask('Contesta a Inés.')
    await bench.until(taskId, 'done')
    const [first, second] = await bench.actionsOf(taskId)
    expect(first).toMatchObject({ status: 'withdrawn', outcome: null })
    expect(await bench.mailOf(first?.id ?? '')).toMatchObject({ status: 'discarded' })
    expect(second).toMatchObject({ status: 'allowed', outcome: 'done' })
    await expect.poll(() => bench.inbox(to)).toHaveLength(1)
    expect(bench.inbox(to)[0]?.text).toContain('Buenos días')
  })

  it('cannot do it again if it has already left, and gets to know', async () => {
    await bench.autonomy('autonomous')
    const to = bench.newClient()
    const reviewed = Promise.withResolvers<void>()
    bench.going([['Hola, Inés.'], ['Buenos días, Inés.']], [['Falta saludar mejor.']])
    const answer = bench.currentModel()
    bench.model(async (turn) => {
      if (turn.kind === 'review') await reviewed.promise
      return answer(turn)
    })
    const taskId = await bench.ask('Contesta a Inés.')
    await expect.poll(() => bench.inbox(to)).toHaveLength(1)
    reviewed.resolve()
    await bench.until(taskId, 'done')
    expect(lastUse(taskId)?.failed).toContain('ya está hecho')
    expect(await bench.actionsOf(taskId)).toHaveLength(1)
    expect(await bench.actionOf(taskId)).toMatchObject({ status: 'allowed', outcome: 'done' })
    expect(bench.inbox(to)).toHaveLength(1)
  })

  it('nor write to somebody else instead: what was wrong may be that it was for them', async () => {
    await bench.autonomy('autonomous')
    const [ines, luis] = [bench.newClient(), bench.newClient()]
    bench.world.writers.set('hilo-ines', ines).set('hilo-luis', luis)
    let looks = 0
    bench.model(async ({ kind, used, taskId }) => {
      if (kind === 'plan') return plansFor(support.id)
      if (kind === 'review') {
        await expect.poll(() => bench.inbox(ines)).toHaveLength(1)
        looks += 1
        return looks === 1 ? reviews('Era para Luis.') : reviews()
      }
      const goes = bench.turnsOf(taskId, 'work').filter((turn) => turn.used.length === 0)
      const threadId = goes.length === 1 ? 'hilo-ines' : 'hilo-luis'
      return used.length === 0
        ? uses('mail.reply', reply('Hola.', { threadId }))
        : finishes('Hecho.')
    })
    const taskId = await bench.ask('Contesta a Luis.')
    await bench.until(taskId, 'done')
    expect(lastUse(taskId)?.failed).toContain('ya está hecho')
    expect(await bench.actionsOf(taskId)).toHaveLength(1)
    await anotherLeaves()
    expect(bench.inbox(luis)).toEqual([])
  })

  it('nor if it is leaving right now, whatever happens to it in the end', async () => {
    await bench.autonomy('autonomous')
    const to = bench.newClient()
    const slow = bench.slowly(to)
    const reviewed = Promise.withResolvers<void>()
    bench.going([['Hola, Inés.'], ['Buenos días, Inés.']], [['Falta saludar mejor.']])
    const answer = bench.currentModel()
    bench.model(async (turn) => {
      if (turn.kind === 'review') await reviewed.promise
      return answer(turn)
    })
    const taskId = await bench.ask('Contesta a Inés.')
    await slow.begun
    reviewed.resolve()
    await bench.until(taskId, 'done')
    expect(lastUse(taskId)?.failed).toContain('ya está hecho')
    slow.end()
    await expect.poll(() => bench.inbox(to)).toHaveLength(1)
    expect(await bench.actionsOf(taskId)).toHaveLength(1)
  })

  it.each(['approve', 'review'])(
    'while somebody approves it, there is never more than one (first to %s)',
    async (who) => {
      const to = bench.newClient()
      const reviewed = Promise.withResolvers<void>()
      bench.going([['Hola, Inés.'], ['Buenos días, Inés.']], [['Falta saludar mejor.']])
      const answer = bench.currentModel()
      bench.model(async (turn) => {
        if (turn.kind === 'review' && bench.turnsOf(turn.taskId, 'review').length === 1) {
          await reviewed.promise
        }
        return answer(turn)
      })
      const taskId = await bench.ask('Contesta a Inés.')
      await expect.poll(() => bench.turnsOf(taskId, 'review').length).toBe(1)
      const first = await bench.actionOf(taskId)

      await bench.admin.query('BEGIN')
      await bench.admin.query('SELECT FROM task WHERE id = $1 FOR UPDATE', [taskId])
      const approve = () =>
        bench.decide(first).then(
          () => 'sí',
          (error) => error.code as string,
        )
      let approved: Promise<string>
      if (who === 'approve') {
        approved = approve()
        await untilWaiting(bench.test, 1, approved)
        reviewed.resolve()
        await untilWaiting(bench.test, 2, approved)
      } else {
        reviewed.resolve()
        await untilWaiting(bench.test, 1)
        approved = approve()
        await untilWaiting(bench.test, 2, approved)
      }
      await bench.admin.query('COMMIT')
      await approved

      // Whoever won, what there is left to decide is decided, and only one gets to the client.
      await expect.poll(() => bench.turnsOf(taskId, 'review').length).toBe(2)
      for (const one of await bench.actionsOf(taskId)) {
        if (one.status === 'pending') await bench.decide(one)
      }
      await bench.until(taskId, 'done')
      await expect.poll(() => bench.inbox(to)).toHaveLength(1)
      const all = await bench.actionsOf(taskId)
      expect(all.filter(({ outcome }) => outcome === 'done')).toHaveLength(1)
      for (const { id, outcome } of all) {
        const mail = await bench.mailOf(id)
        if (outcome !== 'done') expect(mail === undefined || mail.status === 'discarded').toBe(true)
      }
    },
  )
})
