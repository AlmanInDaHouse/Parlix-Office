import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Ajv } from 'ajv'
import addFormats from 'ajv-formats'
import { describe, expect, it } from 'vitest'
import { brisaNorte, brisaNorteDevices } from '../src/index.ts'

const library = createRequire(import.meta.url).resolve('@cyclonedx/cyclonedx-library/package.json')
const schema = (name: string) =>
  JSON.parse(readFileSync(library.replace('package.json', `res/schema/${name}`), 'utf8'))

const ajv = new Ajv({ strict: false, allErrors: true })
addFormats.default(ajv)
// Inside the package the official schemas point at each other by file name.
for (const name of ['spdx', 'jsf-0.82'].map((id) => `${id}.SNAPSHOT.schema.json`))
  ajv.addSchema(schema(name), `http://cyclonedx.org/schema/${name}`)
const validate = ajv.compile(schema('bom-1.6.SNAPSHOT.schema.json'))

const documents = brisaNorteDevices.flatMap(({ code, documents }) =>
  Object.entries(documents).flatMap(([kind, document]) =>
    document ? [{ title: `${code} ${kind}`, document }] : [],
  ),
)

describe('the devices of Brisa Norte', () => {
  it('are twelve, each with its own id and label', () => {
    expect(brisaNorteDevices).toHaveLength(12)
    expect(new Set(brisaNorteDevices.map(({ id }) => id)).size).toBe(12)
    expect(new Set(brisaNorteDevices.map(({ code }) => code)).size).toBe(12)
  })

  it('stand on something of the plan that can stand for a device', () => {
    const objects = new Map(
      brisaNorte.plan.floors.flatMap((floor) => floor.objects.map((o) => [o.id, o] as const)),
    )
    for (const { code, objectId } of brisaNorteDevices) {
      expect(objects.get(objectId)?.piece, code).toMatch(/^device\./)
    }
    expect(new Set(brisaNorteDevices.map(({ objectId }) => objectId)).size).toBe(12)
  })

  it('belong to people who exist, and everyone has one', () => {
    const owners = brisaNorteDevices.flatMap(({ personId }) => personId ?? [])
    expect(owners.toSorted()).toEqual(brisaNorte.people.map(({ id }) => id).toSorted())
  })

  it.each(documents)('$title is valid CycloneDX 1.6', ({ document }) => {
    validate(document)
    expect(validate.errors ?? []).toEqual([])
  })

  it('would notice a document that is not', () => {
    const document = documents[0]?.document
    expect(validate({ ...document, bomFormat: 'Otro' })).toBe(false)
    expect(validate({ ...document, components: [{ type: 'ordenador', name: 'x' }] })).toBe(false)
  })

  it('say what is installed, never what anyone does with it (section 11 of the brief)', () => {
    expect(JSON.stringify(documents)).not.toMatch(
      /history|historial|lastUsed|uptime|process(es)?"/i,
    )
  })
})
