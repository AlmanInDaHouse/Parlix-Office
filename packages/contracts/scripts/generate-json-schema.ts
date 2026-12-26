import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type ContractName, contractSchemas, toContractJsonSchema } from '../src/json-schema.ts'

const outDir = new URL('../schema/', import.meta.url)
mkdirSync(outDir, { recursive: true })
for (const name of Object.keys(contractSchemas) as ContractName[]) {
  const file = new URL(`${name}.1.schema.json`, outDir)
  writeFileSync(file, `${JSON.stringify(toContractJsonSchema(name), null, 2)}\n`)
  console.info(`escrito ${fileURLToPath(file)}`)
}
