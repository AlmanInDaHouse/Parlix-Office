import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// There is one gate, and no way round it (spec 301). Nothing at run time could tell that somebody has opened
// another one, so this reads the code. It knows the ways that there are; a new one has to be thought over here.

const src = fileURLToPath(new URL('../../src/', import.meta.url))
const code = globSync('**/*.ts', { cwd: src }).map((file) => ({
  file: file.replaceAll('\\', '/'),
  // Without comments, which talk about all of this.
  text: readFileSync(`${src}${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''),
}))
/** In which files it is said, and how many times in each. */
const placesOf = (said: RegExp) =>
  Object.fromEntries(
    code.flatMap(({ file, text }) => {
      const times = [...text.matchAll(said)].length
      return times > 0 ? [[file, times]] : []
    }),
  )

/** Whoever changes a table, with Drizzle or in SQL, or gives it another name to do it later. */
const changes = (table: string, inCode = table) =>
  new RegExp(
    [
      String.raw`\.(?:insert|update|delete)\(\s*(?:${inCode})\b`,
      String.raw`\b(?:insert\s+into|update|delete\s+from)\s+(?:"?\w+"?\.)?"?${table}\b`,
      String.raw`\b(?:${inCode})\s+as\s+\w`,
    ].join('|'),
    'gi',
  )
// Any mention of them counts, and not only to call them: taken out of where they are, they have another name.
const CARRIES_OUT = /\bcarryOut\b/g
const OPENS = /\bopenAction\b/g
const ENQUEUES = /\benqueue(?:Outgoing|AccountMail)\b/g
const CHANGES_ACTION = changes('action')
const CHANGES_OUTBOX = changes('outbox', 'outbox|accountOutbox')
/** In SQL, of a table that is only known when it runs. */
const CHANGES_ANY = /\b(?:insert\s+into|update|delete\s+from)\s+\$\{/gi

it('has read the code', () => {
  expect(code.length).toBeGreaterThan(150)
  expect(placesOf(/export async function useTool\b/g)).toEqual({ 'modules/work/tools.ts': 1 })
})

it('gives the model nothing that it can run by itself', () => {
  expect(placesOf(/\bexecute\s*(?::|\()(?<!\.execute\()|['"]execute['"]\s*:/g)).toEqual({})
  // And only one file talks to the library that would run it.
  expect(placesOf(/from 'ai'/g)).toEqual({ 'modules/agents/model/call.ts': 1, 'ports/model.ts': 1 })
})

it('runs what stays inside from one place, behind the gate', () => {
  expect(placesOf(/\bRUN\b/g)).toEqual({ 'modules/work/tools.ts': 2 })
  expect(placesOf(/\bexport\b[^\n]*\bRUN\b/g)).toEqual({})
  expect(placesOf(/\buseTool\(/g)).toEqual({
    'modules/work/tools.ts': 1,
    'modules/work/turn-use.ts': 1,
  })
})

it('carries out what reaches outside from one place, which is the flow of an action', () => {
  expect(placesOf(CARRIES_OUT)).toEqual({
    // The function of the flow, whoever calls it, and the tool that it calls.
    'modules/approvals/carry-out.ts': 3,
    'modules/approvals/outside.ts': 1,
    // How a client is answered, which is the only tool that there is. Here it is said, and nobody calls it.
    'modules/comms/reply.ts': 1,
  })
  expect(placesOf(OPENS)).toEqual({
    'modules/approvals/carry-out.ts': 2,
    'modules/approvals/open.ts': 1,
    'modules/approvals/propose.ts': 2,
    // What a person has changed waits for a person, as what it takes the place of.
    'modules/approvals/revise.ts': 2,
  })
})

it('lets an action, or says that it is done, only where it is decided and where it is carried out', () => {
  expect(placesOf(CHANGES_ACTION)).toEqual({
    'modules/approvals/carry-out.ts': 1,
    'modules/approvals/open.ts': 1,
    'modules/approvals/settle.ts': 1,
  })
})

it('leaves something to be sent only from where somebody has thought about it', () => {
  // The links of an account and the invitations are of people, and no agent gets there. What answers a client leaves
  // from the only tool that does it, when the flow of its action carries it out.
  expect(placesOf(ENQUEUES)).toEqual({
    'accounts/links.ts': 2,
    'modules/comms/reply.ts': 2,
    'modules/org/invitations.ts': 2,
    'outbox/index.ts': 2,
  })
  expect(placesOf(CHANGES_OUTBOX)).toEqual({ 'outbox/index.ts': 2 })
  expect(placesOf(CHANGES_ANY)).toEqual({
    'accounts/expired.ts': 1,
    'modules/knowledge/documents.ts': 1,
    // Two of them leave it unsent, and another one says that one that was given up has got there.
    'outbox/attempt.ts': 6,
    'outbox/index.ts': 1,
  })
})

it.each([
  ['a tool whose way of doing it is taken out of it', CARRIES_OUT, 'const { carryOut: go } = how'],
  ['one that is handed over by its name', CARRIES_OUT, "await how['carryOut'](tx, wanted)"],
  ['an action that is opened with another name', OPENS, 'import { openAction as add } from'],
  ['a mail whose function is passed on', ENQUEUES, 'const send = enqueueOutgoing'],
  ['a mail put in its table', CHANGES_OUTBOX, 'await tx.insert(outbox).values(row)'],
  ['that of an account', CHANGES_OUTBOX, 'tx\n  .insert(\n    accountOutbox)'],
  ['a mail put there in SQL', CHANGES_OUTBOX, 'sql`INSERT INTO outbox (message) VALUES (1)`'],
  ['with its schema', CHANGES_OUTBOX, 'insert into "auth"."outbox" (message)'],
  ['a table under another name', CHANGES_OUTBOX, "import { outbox as box } from './tables.ts'"],
  ['in SQL, one that is not said', CHANGES_ANY, 'sql`INSERT INTO ${' + 'outbox} (message)`'],
  [
    'an approval that nobody gives',
    CHANGES_ACTION,
    "tx.update(action).set({ status: 'approved' })",
  ],
  ['the same in SQL', CHANGES_ACTION, "sql`UPDATE action SET status = 'approved'`"],
  ['over two lines', CHANGES_ACTION, 'UPDATE\n  public.action\n  SET outcome = NULL'],
])('would see %s', (_what, said, detour) => {
  expect([...detour.matchAll(said)]).toHaveLength(1)
})

it('does not take for one what only looks or talks about it', () => {
  for (const innocent of [
    'tx.select().from(action)',
    'const { actions } = held',
    'FROM outbox WHERE',
  ])
    for (const said of [CHANGES_ACTION, CHANGES_OUTBOX, CHANGES_ANY, CARRIES_OUT])
      expect([...innocent.matchAll(said)], innocent).toEqual([])
})
