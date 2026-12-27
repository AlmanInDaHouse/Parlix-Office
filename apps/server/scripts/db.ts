/** pnpm db:migrate | pnpm demo:seed | pnpm db:reset --si */
import { rm } from 'node:fs/promises'
import { brisaNorte } from '@office/testkit'
import { loadConfig, loadEnvFile } from '../src/config.ts'
import { openAccounts } from '../src/db/accounts.ts'
import { ensureDatabase, flowsDatabase, migrate, openDatabase } from '../src/db/index.ts'
import { dropLocalDatabase } from '../src/db/reset.ts'
import { filesOf, openDiskStorage } from '../src/ports/storage.ts'
import { seedCompany } from '../src/seed/demo.ts'
import { DEMO_ACCOUNTS, DEMO_PASSWORD, seedDemoAccounts } from '../src/seed/demo-accounts.ts'
import { seedDemoDocuments } from '../src/seed/demo-documents.ts'

loadEnvFile(new URL('../../../.env.local', import.meta.url))
const config = loadConfig().database

async function applyMigrations() {
  await ensureDatabase(config)
  const applied = await migrate(config)
  console.info(
    applied.length > 0
      ? `Migraciones aplicadas en ${config.name}: ${applied.join(', ')}`
      : `La base de datos ${config.name} ya estaba al día`,
  )
}

async function seed() {
  await applyMigrations()
  const [database, accounts] = [openDatabase(config), openAccounts(config)]
  try {
    await seedCompany(config, database, brisaNorte)
    await seedDemoAccounts(config, accounts)
    await seedDemoDocuments(database, openDiskStorage(filesOf(config)))
    const emails = DEMO_ACCOUNTS.map(({ email }) => email).join(', ')
    console.info(`Empresa de ejemplo cargada: ${brisaNorte.name}`)
    console.info(`Sus cuentas, con la contraseña «${DEMO_PASSWORD}»: ${emails}`)
  } finally {
    await Promise.all([database.close(), accounts.close()])
  }
}

const [command, ...flags] = process.argv.slice(2)
if (command === 'migrate') await applyMigrations()
else if (command === 'seed') await seed()
else if (command === 'reset') {
  if (!flags.includes('--si')) {
    console.error(
      `Esto borra todo lo que hay en ${config.name} y en ${flowsDatabase(config)}. Si es lo que quieres: pnpm db:reset --si`,
    )
    process.exit(1)
  }
  await dropLocalDatabase(config)
  await rm(filesOf(config), { recursive: true, force: true })
  await seed()
} else {
  console.error('Uso: node scripts/db.ts migrate | seed | reset --si')
  process.exit(2)
}
