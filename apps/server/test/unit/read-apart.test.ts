import { setTimeout } from 'node:timers/promises'
import { DOCUMENT_PART_MAX } from '@office/contracts'
import { describe, expect, it } from 'vitest'
import { ApiFailure } from '../../src/http/failure.ts'
import { splitText } from '../../src/modules/knowledge/passages.ts'
import { type Limits, readApart } from '../../src/modules/knowledge/read-apart.ts'

const utf8 = (text: string) => new TextEncoder().encode(text)
const empty = new Uint8Array()
/** In place of the program that reads files, one that does what some file would make it do. */
const doing = (code: string, limits: Partial<Limits> = {}): Partial<Limits> => ({
  program: new URL(
    `data:text/javascript,${encodeURIComponent(
      `import { parentPort } from 'node:worker_threads'
       const answer = (read) => parentPort.postMessage({ read })
       ${code}`,
    )}`,
  ),
  ...limits,
})
const refusal = (reading: Promise<unknown>) =>
  reading.then(
    () => 'se ha aceptado',
    (error) => (error instanceof ApiFailure ? error : `ha fallado: ${error}`),
  )
const TOO_MUCH = {
  code: 'invalid',
  message: expect.stringMatching(/demasiado contenido.*Divídelo/),
}

describe('a file is read in another thread', () => {
  it('which gives back its text ready to be kept', async () => {
    const text = '# Tarifa\n\nInstalar un split: 290 €\n'
    expect(await readApart(utf8(text), 'text/markdown')).toEqual(splitText(text, DOCUMENT_PART_MAX))
  })

  it('or says next to the file why it is not taken', async () => {
    const message = 'Este fichero no es un PDF, aunque diga que lo es.'
    expect(await refusal(readApart(utf8('Hola'), 'application/pdf'))).toMatchObject({
      code: 'invalid',
      message,
      issues: [{ path: ['contentBase64'], message }],
    })
  })

  it('and what is not the fault of the file is not blamed on it', async () => {
    const broken = readApart(empty, 'text/plain', doing(`throw new Error('nos hemos equivocado')`))
    expect(await refusal(broken)).toMatch(/ha fallado: .*nos hemos equivocado/)
  })

  it('and neither when the thread goes without a word, which is known at once', async () => {
    const started = Date.now()
    const gone = readApart(empty, 'text/plain', doing('process.exit(0)', { deadlineMs: 20_000 }))
    expect(await refusal(gone)).toMatch(/ha fallado/)
    expect(Date.now() - started).toBeLessThan(15_000)
  })
})

describe('a file made to take everything', () => {
  it('is dropped when its time is over', async () => {
    const endless = doing('for (;;);', { deadlineMs: 200 })
    expect(await refusal(readApart(empty, 'application/pdf', endless))).toMatchObject(TOO_MUCH)
  })

  it('is dropped when it fills the memory of the program', async () => {
    // It would end by itself, and nothing but its own limit is looking.
    const heavy = doing(
      'const all = []; while (all.length < 2_000_000) all.push([all.length]); answer(1)',
      { heapMb: 16, growthMb: 4000 },
    )
    expect(await refusal(readApart(empty, 'text/csv', heavy))).toMatchObject(TOO_MUCH)
  })

  it('is dropped when it fills that of the computer, which the program does not count', async () => {
    // As a PDF does when it unfolds: a thousand times bigger, and outside of what Node can limit.
    const unfolds = doing(
      `const all = []
       setInterval(() => all.push(new Uint8Array(8_000_000).fill(1)), 5)`,
      { growthMb: 60 },
    )
    const before = process.memoryUsage.rss()
    let most = 0
    const watch = setInterval(() => {
      most = Math.max(most, process.memoryUsage.rss() - before)
    }, 5)
    expect(await refusal(readApart(empty, 'application/pdf', unfolds))).toMatchObject(TOO_MUCH)
    clearInterval(watch)
    expect(most).toBeLessThan(250_000_000)
  })
})

describe('several files at once', () => {
  /** Says from when to when it was being read. */
  const slow = doing(`
    const from = Date.now()
    setTimeout(() => answer({ from, to: Date.now() }), 150)`)
  type Turn = { from: number; to: number }
  const readSlowly = (format: 'application/pdf' | 'text/plain') =>
    readApart(empty, format, slow) as unknown as Promise<Turn>

  it.each(['application/pdf', 'text/plain'] as const)(
    'wait for their turn, so that ten do not take ten times the memory: %s',
    async (format) => {
      const turns = await Promise.all([readSlowly(format), readSlowly(format), readSlowly(format)])
      expect(turns[1]?.from).toBeGreaterThanOrEqual(turns[0]?.to ?? 0)
      expect(turns[2]?.from).toBeGreaterThanOrEqual(turns[1]?.to ?? 0)
    },
  )

  it('and one that is dropped does not keep the rest from having theirs', async () => {
    const endless = readApart(empty, 'application/pdf', doing('for (;;);', { deadlineMs: 100 }))
    expect(
      (await Promise.allSettled([endless, readSlowly('application/pdf')])).at(1),
    ).toMatchObject({ status: 'fulfilled' })
  })

  it('but a text does not wait for a PDF, which may take half a minute', async () => {
    const ended: string[] = []
    const pdf = readApart(empty, 'application/pdf', doing('for (;;);', { deadlineMs: 2000 }))
    const text = readApart(empty, 'text/plain', doing('answer(1)'))
    await Promise.allSettled([
      pdf.catch(() => ended.push('el PDF')),
      text.then(() => ended.push('el texto')),
    ])
    expect(ended).toEqual(['el texto', 'el PDF'])
  })
})

it('the thread is closed when it has answered, even if it had more to do', async () => {
  const channel = new BroadcastChannel('de parte del hilo')
  let beats = 0
  channel.onmessage = () => {
    beats++
  }
  const restless = doing(`
    const channel = new BroadcastChannel('de parte del hilo')
    setInterval(() => channel.postMessage(1), 5)
    setTimeout(() => answer(1), 100)`)
  await readApart(empty, 'text/plain', restless)
  // The last ones may still be on their way.
  await setTimeout(50)
  const counted = beats
  expect(counted).toBeGreaterThan(0)
  await setTimeout(100)
  expect(beats).toBe(counted)
  channel.close()
})

it('nobody gives our keys to the program that opens files from outside', async () => {
  process.env.PARLIX_SECRET_OF_TEST = 'una clave'
  const seen = readApart(empty, 'text/plain', doing('answer({ ...process.env })'))
  expect(await seen).toEqual({})
  delete process.env.PARLIX_SECRET_OF_TEST
})
