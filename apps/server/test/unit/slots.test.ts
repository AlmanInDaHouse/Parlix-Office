import { expect, it } from 'vitest'
import { openSlots } from '../../src/modules/work/slots.ts'
import { door } from '../db/waiting.ts'

const never = new AbortController().signal

it('lets in as many as there is room for, and the rest in the order in which they came', async () => {
  const slots = openSlots(2)
  const doors = [door(), door(), door(), door()]
  const inside: number[] = []
  const all = doors.map((one, index) =>
    slots.use(never, async () => {
      inside.push(index)
      await one.opened
    }),
  )
  await expect.poll(() => inside).toEqual([0, 1])
  doors[1]?.open()
  await expect.poll(() => inside).toEqual([0, 1, 2])
  for (const one of doors) one.open()
  await Promise.all(all)
  expect(inside).toEqual([0, 1, 2, 3])
})

it('gives the place back when it goes wrong, and to nobody who has left', async () => {
  const slots = openSlots(1)
  const first = door()
  const failing = slots.use(never, async () => {
    await first.opened
    throw new Error('no sale')
  })
  const leaving = new AbortController()
  const gone = slots.use(leaving.signal, async () => 'nunca')
  const next = slots.use(never, async () => 'entra')
  leaving.abort(new Error('se cierra'))
  await expect(gone).rejects.toThrow('se cierra')
  first.open()
  await expect(failing).rejects.toThrow('no sale')
  expect(await next).toBe('entra')
  expect(await slots.use(never, async () => 'y otro')).toBe('y otro')
})
