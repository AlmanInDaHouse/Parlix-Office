import { createSimulatedModel, type SimulatedModelOptions } from '@office/testkit/model'
import type { ModelPort, RoleModel } from '../../../ports/model.ts'

/** The same for every role, and nothing leaves this computer. The only one that knows it exists. */
export function openSimulatedModels(options: SimulatedModelOptions = {}): ModelPort {
  const model = createSimulatedModel(options)
  const { usdPerCall = 0 } = options
  const forAnyRole: RoleModel = {
    name: model.modelId,
    model,
    maxOutputTokens: 8000,
    timeoutMs: 120_000,
    ceilingUsd: () => usdPerCall,
    costUsd: (metadata) => {
      const cost = metadata?.simulated?.costUsd
      return typeof cost === 'number' ? cost : null
    },
  }
  return { kind: 'simulated', forRole: () => forAnyRole }
}
