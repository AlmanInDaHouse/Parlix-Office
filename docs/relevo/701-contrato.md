# Borrador del contrato del alta guiada (701)

Para `packages/contracts/src/api/setup.ts`. No está en el código.

```ts
import * as z from 'zod'
import { ToolName } from '../tools.ts'
import { endpoint } from './endpoint.ts'
import { PlanVersionInfo } from './office.ts'

/** A first idea of a company, out of what somebody tells about it (R10). It is there to be corrected. */
export const CompanyProposal = z.strictObject({
  departments: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(200).nullable(),
        /** Desks for people. Nobody is given a record from here: names are not asked for. */
        people: z.int().min(0).max(15),
        /** Null: no agent there yet. Always starts supervised, whatever the model would like. */
        agent: z
          .strictObject({
            name: z.string().trim().min(1).max(120),
            instructions: z.string().trim().min(1).max(4000),
            tools: z.array(ToolName).max(40),
          })
          .nullable(),
        /** What its people are in charge of: the only thing handoffs are routed by (R18). */
        responsibilities: z.array(z.string().trim().min(1).max(120)).max(8),
      }),
    )
    .min(1)
    .max(10),
  meetingRooms: z.int().min(0).max(4),
  kitchen: z.boolean(),
})
export type CompanyProposal = z.infer<typeof CompanyProposal>

export const setupEndpoints = {
  proposeCompany: endpoint({
    method: 'post',
    path: '/api/setup/proposal',
    summary: 'De una descripción, los departamentos y los agentes con los que se podría empezar',
    body: z.strictObject({ description: z.string().trim().min(20).max(4000) }),
    response: CompanyProposal,
  }),
  setUpCompany: endpoint({
    method: 'post',
    path: '/api/setup',
    summary:
      'Crea de una vez los departamentos, los agentes y la primera planta. Solo en una vacía',
    body: CompanyProposal,
    response: PlanVersionInfo,
  }),
}
```
