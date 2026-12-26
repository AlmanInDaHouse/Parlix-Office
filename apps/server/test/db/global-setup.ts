import { prepareTemplate } from './harness.ts'

export async function setup() {
  try {
    await prepareTemplate()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ECONNREFUSED') {
      throw new Error('Postgres no está en marcha. Arráncalo con «pnpm infra:up».', {
        cause: error,
      })
    }
    throw error
  }
}
