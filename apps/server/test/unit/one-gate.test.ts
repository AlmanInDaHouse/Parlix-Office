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
  expect(placesOf(/\.carryOut\b|\[['"]carryOut['"]\]/g)).toEqual({
    'modules/approvals/carry-out.ts': 1,
  })
  expect(placesOf(/\bopenAction\(/g)).toEqual({
    'modules/approvals/carry-out.ts': 1,
    'modules/approvals/open.ts': 1,
    'modules/approvals/propose.ts': 1,
    // What a person has changed waits for a person, as what it takes the place of.
    'modules/approvals/revise.ts': 1,
  })
})

it('leaves something to be sent only from where somebody has thought about it', () => {
  // The links of an account and the invitations are of people, and no agent gets there. What answers a client leaves
  // from the only tool that does it, when the flow of its action carries it out.
  expect(placesOf(/\benqueue(?:Outgoing|AccountMail)\(/g)).toEqual({
    'accounts/links.ts': 1,
    'modules/comms/reply.ts': 1,
    'modules/org/invitations.ts': 1,
    'outbox/index.ts': 2,
  })
})
