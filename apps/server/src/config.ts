import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import * as z from 'zod'

const Port = z.coerce.number().int().min(1).max(65535)
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

const Variables = z.object({
  NODE_ENV: z.string().default(''),
  PARLIX_ROLE: z.enum(['api', 'worker', 'all']).default('all'),
  /** Up to 58 characters: with `_dbos` behind it, a name in Postgres does not fit any more. */
  PARLIX_DB_NAME: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,57}$/)
    .default('parlix_office'),
  PARLIX_PG_HOST: z.string().default('127.0.0.1'),
  PARLIX_PG_PORT: Port.default(5433),
  /** Local passwords: the database only listens on this computer. */
  PARLIX_PG_ADMIN_PASSWORD: z.string().default('postgres'),
  PARLIX_PG_PASSWORD: z.string().default('parlix-local'),
  PARLIX_API_PORT: Port.default(8787),
  PARLIX_WEB_PORT: Port.default(5173),
  PARLIX_SMTP_PORT: Port.default(1025),
  PARLIX_MAILPIT_PORT: Port.default(8025),
  /** Only what fits in a header: with anything else, each call would fail showing it whole. */
  OPENROUTER_API_KEY: z
    .string()
    .trim()
    .default('')
    .refine(
      (key) => /^[\w.~+/=-]*$/.test(key),
      'Lleva espacios, saltos de línea o letras que una clave no tiene. ¿Falta cerrar unas comillas?',
    ),
  /** Signs the sessions. Without it, this computer makes its own and keeps it in `data/`. */
  PARLIX_AUTH_SECRET: z
    .string()
    .trim()
    .default('')
    .refine((secret) => secret === '' || secret.length >= 32, 'Necesita al menos 32 caracteres.'),
  /** Adds the way in of seed/dev-entry.ts. `pnpm dev` and the browser tests set it, nobody else. */
  PARLIX_DEV_ENTRY: z.enum(['', '0', '1']).default(''),
})

const Environment = Variables.refine(
  (e) =>
    e.PARLIX_DEV_ENTRY !== '1' ||
    (e.NODE_ENV !== 'production' && LOCAL_HOSTS.has(e.PARLIX_PG_HOST)),
  {
    path: ['PARLIX_DEV_ENTRY'],
    message: 'Deja entrar sin contraseña: ni en producción ni con la base de datos en otro equipo.',
  },
)

export type DatabaseRole = 'admin' | 'owner' | 'app' | 'auth' | 'worker' | 'dbos'

export interface Config {
  role: 'api' | 'worker' | 'all'
  database: { host: string; port: number; name: string; adminPassword: string; password: string }
  apiPort: number
  webPort: number
  smtpPort: number
  mailpitPort: number
  openRouterKey: string | null
  authSecret: string | null
  devEntry: boolean
}

/** What is only for development asks this first. */
export const isLocalDatabase = ({ host }: Config['database']) => LOCAL_HOSTS.has(host)

/** Adds what `.env.local` says, if it exists. Variables that are already set win. */
export function loadEnvFile(file: string | URL) {
  if (!existsSync(file)) return
  if (parseEnv(readFileSync(file, 'utf8')).PARLIX_DEV_ENTRY) {
    throw new Error(
      'PARLIX_DEV_ENTRY no va en .env.local, porque se quedaría encendida. La pone «pnpm dev» cada vez que arranca.',
    )
  }
  process.loadEnvFile(file)
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Environment.safeParse(env)
  if (!parsed.success) {
    throw new Error(`Configuración no válida:\n${z.prettifyError(parsed.error)}`)
  }
  const e = parsed.data
  return {
    role: e.PARLIX_ROLE,
    database: {
      host: e.PARLIX_PG_HOST,
      port: e.PARLIX_PG_PORT,
      name: e.PARLIX_DB_NAME,
      adminPassword: e.PARLIX_PG_ADMIN_PASSWORD,
      password: e.PARLIX_PG_PASSWORD,
    },
    apiPort: e.PARLIX_API_PORT,
    webPort: e.PARLIX_WEB_PORT,
    smtpPort: e.PARLIX_SMTP_PORT,
    mailpitPort: e.PARLIX_MAILPIT_PORT,
    openRouterKey: e.OPENROUTER_API_KEY || null,
    authSecret: e.PARLIX_AUTH_SECRET || null,
    devEntry: e.PARLIX_DEV_ENTRY === '1',
  }
}
