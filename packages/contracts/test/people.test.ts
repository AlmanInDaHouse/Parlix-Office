import { describe, expect, it } from 'vitest'
import { Person, PersonInput, ResponsibilityInput } from '../src/api/index.ts'
import { DEFAULT_AVATAR } from '../src/index.ts'

describe('a text that somebody has been warned about', () => {
  it('needs the same yes in a responsibility as in a record', () => {
    const duty = { name: 'Bajas de proveedores', description: null, departmentId: null }
    expect(ResponsibilityInput.parse(duty).acknowledgedFindings).toBe(false)
    const read = { ...duty, acknowledgedFindings: true }
    expect(ResponsibilityInput.parse(read).acknowledgedFindings).toBe(true)
    const field = PersonInput.shape.acknowledgedFindings
    expect(ResponsibilityInput.shape.acknowledgedFindings).toBe(field)
  })
})

describe('the account of a person', () => {
  const person = {
    id: 'p-laura',
    name: 'Laura Benítez',
    jobTitle: null,
    departmentId: null,
    responsibilityIds: [],
    schedule: null,
    channel: null,
    avatar: DEFAULT_AVATAR,
    account: { userId: 'u-1', email: 'laura.benitez@brisanorte.example', role: 'employee' },
    hasAccount: true,
    seat: null,
    updatedAt: '2026-12-31T09:00:00Z',
  }
  const valid = (change: object) => Person.safeParse({ ...person, ...change }).success

  it('can be there without being shown, and never the other way round', () => {
    expect(valid({})).toBe(true)
    expect(valid({ account: null })).toBe(true)
    expect(valid({ account: null, hasAccount: false })).toBe(true)
    expect(valid({ hasAccount: false })).toBe(false)
    expect(valid({ account: null, hasAccount: undefined })).toBe(false)
  })
})
