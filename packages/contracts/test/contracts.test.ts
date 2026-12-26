import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { describe, expect, it } from 'vitest'
import { type ContractName, contractSchemas, toContractJsonSchema } from '../src/json-schema.ts'

interface Examples {
  valid: { title: string; document: unknown }[]
  invalid: { title: string; rejectedBy: 'schema' | 'semantics'; document: unknown }[]
}

const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'))

// Ajv plays the part of any other language: it only sees the generated JSON Schema.
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats.default(ajv)

describe.each(Object.keys(contractSchemas) as ContractName[])('%s/1', (name) => {
  const zodSchema = contractSchemas[name]
  const examples = readJson(`examples/${name}.json`) as Examples
  const published = readJson(`schema/${name}.1.schema.json`)
  const validate = ajv.compile(published)

  it('publishes a JSON Schema that matches the Zod one (pnpm contracts:generate)', () => {
    expect(published).toEqual(JSON.parse(JSON.stringify(toContractJsonSchema(name))))
  })

  it.each(examples.valid)('accepts: $title', ({ document }) => {
    expect(zodSchema.safeParse(document).error?.issues ?? []).toEqual([])
    validate(document)
    expect(validate.errors ?? []).toEqual([])
  })

  it.each(examples.invalid)('rejects ($rejectedBy): $title', ({ document, rejectedBy }) => {
    expect(zodSchema.safeParse(document).success).toBe(false)
    expect(validate(document)).toBe(rejectedBy === 'semantics')
  })
})
