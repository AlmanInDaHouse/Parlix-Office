import * as z from 'zod'
import { Action } from './action.ts'
import { Handoff } from './handoff.ts'
import { OfficeEvent } from './office-event.ts'
import { OfficePlan } from './office-plan.ts'
import { ScanResult } from './scan-result.ts'

/** The five formats shared with other languages. Everything else is only TypeScript. */
export const contractSchemas = {
  'office-plan': OfficePlan,
  'office-event': OfficeEvent,
  handoff: Handoff,
  action: Action,
  'scan-result': ScanResult,
} as const
export type ContractName = keyof typeof contractSchemas

export function toContractJsonSchema(name: ContractName) {
  return {
    $id: `https://parlix-office.local/contracts/${name}.1.schema.json`,
    title: `${name}/1`,
    ...z.toJSONSchema(contractSchemas[name], { target: 'draft-2020-12' }),
  }
}
