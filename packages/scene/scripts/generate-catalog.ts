/** pnpm catalog:generate — writes catalog.json, which is how services/scan knows the pieces. */
import { writeFileSync } from 'node:fs'
import { catalogJson } from '../src/catalog/json.ts'

writeFileSync(new URL('../catalog.json', import.meta.url), catalogJson())
console.info('packages/scene/catalog.json al día')
