/**
 * node services/scan/scripts/export-plan.ts — writes the plan of Brisa Norte for the Python side.
 * Run it again when the example office changes: a test notices if you forget. The videos that are
 * already recorded keep their own copy next to them, in `verdad/planta.json`.
 */
import { writeFileSync } from 'node:fs'
import { brisaNorte } from '../../../packages/testkit/src/index.ts'

const target = new URL('../data/brisa-norte.plan.json', import.meta.url)
const text = `${JSON.stringify(brisaNorte.plan, null, 2)}\n`
if (process.argv.includes('--stdout')) process.stdout.write(text)
else writeFileSync(target, text)
