import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { explainIssue } from '../../src/http/issues.ts'

const said = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value, { error: explainIssue }).error?.issues.map((issue) => issue.message)

describe('explainIssue', () => {
  it.each([
    [z.string().min(1), '', 'No puede quedar vacío.'],
    [z.string().min(10), 'corta', 'Necesita al menos 10 caracteres.'],
    [z.string().max(3), 'larga', 'No puede pasar de 3 caracteres.'],
    [z.array(z.string()).max(1), ['a', 'b'], 'No puede haber más de 1.'],
    [z.array(z.string()).min(2), ['a'], 'Hacen falta al menos 2.'],
    [z.int().min(3), 1, 'No puede ser menor que 3.'],
    [z.int().max(3), 9, 'No puede ser mayor que 3.'],
    [z.email(), 'ana', 'No parece una dirección de correo.'],
    [z.string().regex(/^#/), 'x', 'No tiene el formato que toca.'],
    [z.string(), undefined, 'Falta este dato.'],
    [z.string(), 7, 'No es del tipo que toca.'],
    [z.enum(['a', 'b']), 'c', 'No es una de las opciones.'],
    [z.strictObject({}), { otro: 1 }, 'No se admite «otro».'],
  ])('says what is wrong as a person would: %#', (schema, value, message) => {
    expect(said(schema, value)).toEqual([message])
  })

  it('leaves alone what the contract already explains', () => {
    const schema = z.string().refine(() => false, 'La puerta se sale de la pared')
    expect(said(schema, 'x')).toEqual(['La puerta se sale de la pared'])
  })
})
