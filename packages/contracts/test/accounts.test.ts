import { describe, expect, it } from 'vitest'
import { ApiErrorCode, accountEndpoints, PASSWORD_LENGTH } from '../src/api/index.ts'

const signUp = accountEndpoints.signUp.body
const account = {
  name: 'Marta Quiroga',
  email: 'marta@brisanorte.example',
  password: 'brisa-norte',
}

describe('signing up', () => {
  it('writes the address always the same way, so that it is one account', () => {
    expect(signUp.parse({ ...account, email: 'Marta@BrisaNorte.example' }).email).toBe(
      'marta@brisanorte.example',
    )
  })

  it.each([PASSWORD_LENGTH.min - 1, PASSWORD_LENGTH.max + 1])(
    'does not take a password of %i characters',
    (length) => {
      expect(signUp.safeParse({ ...account, password: 'a'.repeat(length) }).success).toBe(false)
    },
  )

  it.each(['Marta\nQuiroga', 'Marta \u202Eagoriuq', ''])(
    'does not take a name that would break or turn around the text next to it: %j',
    (name) => {
      expect(signUp.safeParse({ ...account, name }).success).toBe(false)
    },
  )

  it('goes on to a page of this web', () => {
    for (const next of ['/', '/invitacion/0a000001?de=correo', undefined]) {
      expect(signUp.safeParse({ ...account, next }).success).toBe(true)
    }
  })

  it.each([
    'https://otra.example',
    '//otra.example',
    '/\\otra.example',
    '/\t/otra.example',
    'javascript:alert(1)',
    'invitacion',
  ])('never to another place: %j', (next) => {
    expect(signUp.safeParse({ ...account, next }).success).toBe(false)
    expect(
      accountEndpoints.sendConfirmation.body.safeParse({ email: account.email, next }).success,
    ).toBe(false)
  })
})

describe('signing in', () => {
  it('has its own answer when the address is not confirmed, so the web can offer another mail', () => {
    expect(ApiErrorCode.options).toContain('unconfirmed')
  })

  it('does not say that a password is too short: that would help whoever is guessing', () => {
    const { body } = accountEndpoints.signIn
    expect(body.safeParse({ email: account.email, password: 'corta' }).success).toBe(true)
  })
})
