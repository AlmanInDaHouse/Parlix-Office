import * as z from 'zod'

const Port = z.coerce.number().int().min(1).max(65535)

const Environment = z.object({
  PARLIX_ROLE: z.enum(['api', 'worker', 'all']).default('all'),
  PARLIX_DB_NAME: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/)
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
  OPENROUTER_API_KEY: z.string().default(''),
  /** Signs the sessions. Without it, this computer makes its own and keeps it in `data/`. */
  PARLIX_AUTH_SECRET: z
    .string()
    .trim()
    .default('')
    .refine((secret) => secret === '' || secret.length >= 32, 'Necesita al menos 32 caracteres.'),
})

export type DatabaseRole = 'admin' | 'owner' | 'app' | 'auth'

export interface Config {
  role: 'api' | 'worker' | 'all'
  database: { host: string; port: number; name: string; adminPassword: string; password: string }
  apiPort: number
  webPort: number
  smtpPort: number
  mailpitPort: number
  openRouterKey: string | null
  authSecret: string | null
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
    openRouterKey: e.OPENROUTER_API_KEY.trim() || null,
    authSecret: e.PARLIX_AUTH_SECRET || null,
  }
}
