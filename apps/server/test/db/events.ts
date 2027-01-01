import { OfficeEvent } from '@office/contracts'
import { EVENT_STREAM_NAME, type Session } from '@office/contracts/api'
import type { OrgTx } from '../../src/db/index.ts'
import { type EventFilter, readEvents } from '../../src/events/index.ts'

/** What is written in the table, whole. Outside the tests nobody gets it without saying who reads. */
export async function readUncut(tx: OrgTx, filter: Partial<EventFilter> = {}) {
  const eventsFor = await readEvents(
    tx,
    { after: 0, limit: 1000, ...filter },
    async (_tx, _reader, events) => new Set(events.map(({ seq }) => seq)),
  )
  return eventsFor(tx, NOBODY)
}
const NOBODY: Session = {
  user: { id: '', name: '', email: '' },
  organization: null,
  organizations: [],
  role: null,
  personId: null,
  grants: [],
  models: 'simulated',
}

/** The events that have come through an open channel. */
export const eventsIn = (text: string) =>
  text
    .split('\n\n')
    .filter((block) => block.includes(`event: ${EVENT_STREAM_NAME}`))
    .map((block) => OfficeEvent.parse(JSON.parse(block.match(/^data: (.*)$/m)?.[1] ?? '')))
