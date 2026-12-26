import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OfficeEvent, withoutDetails } from '../src/index.ts'

const examples = JSON.parse(
  readFileSync(new URL('../examples/office-event.json', import.meta.url), 'utf8'),
) as { valid: { title: string; document: unknown }[] }
const events = examples.valid.map(({ title, document }) => ({
  title,
  event: OfficeEvent.parse(document),
}))

/** Anything with a space or an @ was written for people. Ids, dates and enums have neither. */
const written = (value: unknown): string[] => {
  if (typeof value === 'string') return /[\s@]/.test(value) ? [value] : []
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(written)
}

describe('an event for somebody without access to the department', () => {
  it('has an example of every type to look at', () => {
    const types = OfficeEvent.options.map((option) => option.shape.type.value)
    expect(new Set(events.map(({ event }) => event.type))).toEqual(new Set(types))
  })

  it.each(events)('keeps no text of the original: $title', ({ event }) => {
    const seen = JSON.stringify(withoutDetails(event).data)
    for (const text of written(event.data)) expect(seen).not.toContain(text)
  })

  it.each(events)('is still a valid event that moves the same: $title', ({ event }) => {
    const reduced = withoutDetails(event)
    expect(OfficeEvent.safeParse(reduced).error?.issues ?? []).toEqual([])
    expect(reduced).toMatchObject({ seq: event.seq, type: event.type, target: event.target })
    if (event.type === 'agent.state' && reduced.type === 'agent.state') {
      expect({ ...reduced.data, detail: null }).toEqual({ ...event.data, detail: null })
    }
  })

  it('does not say who the client is', () => {
    const mail = events.find(({ event }) => event.type === 'mail.received')?.event
    if (!mail) throw new Error('no mail.received example')
    const actor = { type: 'external', id: null, label: 'Ane Ugarte' } as const
    expect(JSON.stringify(withoutDetails({ ...mail, actor }))).not.toContain('Ugarte')
  })
})
