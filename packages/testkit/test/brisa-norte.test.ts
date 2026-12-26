import { Avatar, checkProfileText, OfficePlan, roomAt } from '@office/contracts'
import { describe, expect, it } from 'vitest'
import { brisaNorte } from '../src/index.ts'

const [floor] = brisaNorte.plan.floors
if (!floor) throw new Error('La empresa de ejemplo no tiene planta')

describe('Brisa Norte', () => {
  it('has a valid plan', () => {
    expect(OfficePlan.safeParse(brisaNorte.plan).error?.issues ?? []).toEqual([])
  })

  it('is the company of the brief: four departments, ten people, one orchestrator and five agents', () => {
    expect(brisaNorte.departments).toHaveLength(4)
    expect(brisaNorte.people).toHaveLength(10)
    expect(brisaNorte.agents.filter((agent) => agent.orchestrator)).toHaveLength(1)
    expect(brisaNorte.agents.filter((agent) => !agent.orchestrator)).toHaveLength(5)
  })

  it('has exactly one person who closes sales, and it is Laura', () => {
    const closing = brisaNorte.responsibilities.find((r) => r.name === 'Cierre de ventas')
    const closers = brisaNorte.people.filter((p) => p.responsibilityIds.includes(closing?.id ?? ''))
    expect(closers.map((person) => person.name)).toEqual(['Laura Benítez'])
  })

  it('seats everyone once, in the room of their department', () => {
    const everyone = [...brisaNorte.people, ...brisaNorte.agents]
    for (const someone of everyone) {
      const seats = floor.objects.filter((object) => object.ref?.id === someone.id)
      expect(seats, someone.name).toHaveLength(1)
      const seat = seats[0]
      const room = seat && roomAt(floor, seat.position.x, seat.position.z)
      expect(room?.id, someone.name).toBe(seat?.roomId)
      expect(room?.departmentId ?? null, someone.name).toBe(someone.departmentId)
    }
  })

  it('keeps every record within the limits of the brief', () => {
    for (const person of brisaNorte.people) {
      expect(Avatar.safeParse(person.avatar).success, person.name).toBe(true)
      expect(checkProfileText(person.jobTitle), person.name).toEqual([])
      expect(person.email).toMatch(/\.example$/)
    }
  })

  it('gives no agent the name of a person', () => {
    const firstNames = brisaNorte.people.map((person) => person.name.split(' ')[0])
    for (const agent of brisaNorte.agents) {
      expect(firstNames.some((name) => agent.name.includes(name ?? ''))).toBe(false)
    }
  })
})
