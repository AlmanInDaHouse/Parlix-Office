import { describe, expect, it, vi } from 'vitest'
import { insist, isOutage } from '../../src/db/outage.ts'

const failure = (code: string, cause?: Error) =>
  Object.assign(new Error('Failed query', { cause }), code ? { code } : {})

describe('isOutage', () => {
  it.each(['08006', '53300', '57P01', '57P03', '40001', '40P01', 'ECONNREFUSED', 'ECONNRESET'])(
    '%s passes by itself, also from within another error',
    (code) => {
      expect(isOutage(failure(code))).toBe(true)
      expect(isOutage(failure('', failure(code)))).toBe(true)
    },
  )
  it.each(['23505', '42501', '22P02', '57014', '3D000', ''])('%s does not', (code) => {
    expect(isOutage(failure('', failure(code)))).toBe(false)
  })
})

describe('insist', () => {
  const open = new AbortController().signal

  it('does it again until it works', async () => {
    const work = vi.fn().mockRejectedValueOnce(failure('57P01')).mockResolvedValue('hecho')
    await expect(insist(work, open)).resolves.toBe('hecho')
    expect(work).toHaveBeenCalledTimes(2)
  })

  it('gives up at once if what fails is something else', async () => {
    const work = vi.fn().mockRejectedValue(failure('23505'))
    await expect(insist(work, open)).rejects.toMatchObject({ code: '23505' })
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('does not do it again, nor for the first time, once it is told to stop', async () => {
    const stop = new AbortController()
    const work = vi.fn(async () => {
      stop.abort()
      throw failure('57P01')
    })
    await expect(insist(work, stop.signal)).rejects.toThrow()
    await expect(insist(work, stop.signal)).rejects.toThrow()
    expect(work).toHaveBeenCalledTimes(1)
  })
})
