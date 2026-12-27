/** Names go as people look for them: «Ñu» after «nube» and before «Oca». Postgres would go by bytes. */
export const { compare: inSpanish } = new Intl.Collator('es')

interface Named {
  name: string
  orchestrator: boolean
}
export const orchestratorFirst = (one: Named, other: Named) =>
  Number(other.orchestrator) - Number(one.orchestrator) || inSpanish(one.name, other.name)
