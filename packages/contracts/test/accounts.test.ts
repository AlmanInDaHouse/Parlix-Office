import { describe, expect, it } from 'vitest'
import type * as z from 'zod'
import { accountEndpoints, Done, PASSWORD_LENGTH } from '../src/api/index.ts'

const { requestAccountLink, openAccountLink, choosePassword, signIn } = accountEndpoints
const email = 'marta@brisanorte.example'
const chosen = { token: 'k'.repeat(43), name: 'Marta Quiroga', password: 'brisa-norte' }
const accepts = (schema: z.ZodType, value: object) => schema.safeParse(value).success

describe('asking for the link', () => {
  it('takes nothing that could end up in the account: whoever asks may not be its owner', () => {
    expect(Object.keys(requestAccountLink.body.shape).sort()).toEqual(['email', 'next'])
  })

  it('answers the same whether or not the address has an account', () => {
    expect(requestAccountLink.response).toBe(Done)
  })

  it('writes the address always the same way, so that it is one account', () => {
    expect(requestAccountLink.body.parse({ email: 'Marta@BrisaNorte.example' }).email).toBe(email)
  })

  it('goes on to a page of this web', () => {
    for (const next of ['/', '/invitacion/0a000001?de=correo', undefined])
      expect(accepts(requestAccountLink.body, { email, next })).toBe(true)
  })

  it.each([
    'https://otra.example',
    '//otra.example',
    '/\\otra.example',
    '/\t/otra.example',
    'javascript:alert(1)',
    'invitacion',
  ])('never to another place, neither on the way in nor on the way out: %j', (next) => {
    expect(accepts(requestAccountLink.body, { email, next })).toBe(false)
    expect(accepts(choosePassword.response, { next })).toBe(false)
  })
})

describe('opening the link', () => {
  it('says whose it is before asking for a password, and whether the account is new', () => {
    for (const name of ['Marta Quiroga', null])
      expect(accepts(openAccountLink.response, { email, name })).toBe(true)
  })

  it('carries the token in the body: addresses end up in logs', () => {
    for (const route of [openAccountLink, choosePassword]) {
      expect([route.method, route.params, route.query]).toEqual(['post', undefined, undefined])
      expect(Object.keys(route.body.shape)).toContain('token')
    }
  })

  it.each([PASSWORD_LENGTH.min - 1, PASSWORD_LENGTH.max + 1])(
    'does not take a password of %i characters',
    (length) => {
      const password = 'a'.repeat(length)
      expect(accepts(choosePassword.body, { ...chosen, password })).toBe(false)
    },
  )

  it.each(['Marta\nQuiroga', 'Marta \u202Eagoriuq', ''])(
    'does not take a name that would break or turn around the text next to it: %j',
    (name) => {
      expect(accepts(choosePassword.body, { ...chosen, name })).toBe(false)
    },
  )

  it('does not ask for the name again when the account exists', () => {
    expect(accepts(choosePassword.body, { ...chosen, name: null })).toBe(true)
  })
})

describe('signing in', () => {
  it('does not say that a password is too short: that would help whoever is guessing', () => {
    expect(accepts(signIn.body, { email, password: 'corta' })).toBe(true)
  })
})
