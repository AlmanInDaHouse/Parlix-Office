import { describe, expect, it } from 'vitest'
import {
  listSearch,
  officeSearch,
  parseSearch,
  readThing,
  stringifySearch,
  writeThing,
} from '../src/address.ts'

describe('the address of a thing', () => {
  const agent = { type: 'agent', id: '0a000005-0000-4000-8000-000000000002' } as const

  it('is written as anybody would, and read back', () => {
    const search = stringifySearch({ ver: writeThing(agent) })
    expect(search).toBe('?ver=agent:0a000005-0000-4000-8000-000000000002')
    expect(readThing(parseSearch(search).ver)).toEqual(agent)
  })

  it('is read as well when the program it was sent with has rewritten it', () => {
    expect(readThing(parseSearch('?ver=room%3Asala-it').ver)).toEqual({
      type: 'room',
      id: 'sala-it',
    })
  })

  it.each(['patata', 'agent:', 'boss:1', 'agent:1:2', 'agent:../../api', '', undefined])(
    'is not any text: %s',
    (text) => {
      expect(readThing(text)).toBeNull()
    },
  )
})

describe('what a page shows, in its address', () => {
  it('is only what the page understands', () => {
    expect(officeSearch({ vista: 'planta', ver: 'room:a' })).toEqual({
      vista: 'planta',
      ver: 'room:a',
    })
    expect(officeSearch({ vista: 'abajo', ver: 7 })).toEqual({})
    expect(listSearch({ departamento: 'd-1', estado: 'stuck' })).toEqual({
      departamento: 'd-1',
      estado: 'stuck',
    })
    expect(listSearch({ estado: 'toString' })).toEqual({})
  })

  it('is text, although it looks like something else', () => {
    expect(parseSearch('?departamento=12&estado=true')).toEqual({
      departamento: '12',
      estado: 'true',
    })
  })

  it('leaves no trace of what has not been asked for', () => {
    expect(stringifySearch({ ver: undefined, vista: '' })).toBe('')
    expect(stringifySearch(officeSearch({ vista: 'maqueta' }))).toBe('')
  })
})
