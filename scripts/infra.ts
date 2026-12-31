/**
 * Starts and stops what the product needs around it: Postgres 17 and Mailpit.
 *
 *   pnpm infra:up       uses Docker (infra/compose.yaml) when it is running, native binaries otherwise
 *   pnpm infra:down
 *   pnpm infra:status
 *
 * The native way needs no administrator rights: Postgres comes from npm, pinned in the lockfile, and
 * Mailpit is downloaded once and checked against a pinned hash. Data lives in .infra/ of the main
 * checkout, so every worktree shares the same servers and only the database name changes.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { arch, platform } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { infraPorts, loadLocalEnv, mainCheckout, repoRoot } from './lib/env.ts'

loadLocalEnv()
const ports = infraPorts()
const home = join(mainCheckout(), '.infra')
const composeFile = join(repoRoot, 'infra/compose.yaml')

const MAILPIT_VERSION = 'v1.35.1'
const MAILPIT_SHA256: Record<string, string> = {
  'windows-amd64.zip': '9d2c3cff5066130b4ec441a6d4e8bc53bc291ad9eaaab640ae120f912d708d27',
  'windows-arm64.zip': 'bceff850783c924a67ca5dbe9ee56efdaf651bc90f6d91d40058a17afaac41cd',
  'linux-amd64.tar.gz': 'f4c0d62fcb32faa9747037990dc7667a255224055c9ed482511448fd85e94e20',
  'linux-arm64.tar.gz': '50d1fbf5d9bb63c0eb283ec6061ae3bbe22ad37ec18115687303355514730874',
  'darwin-amd64.tar.gz': '53ef44158d9219f17f6373f7f5abee0febe65f1affecff3808b2390e7932484b',
  'darwin-arm64.tar.gz': 'b4a10f859ceaef30f19aa320571a4ea0c885d127e67dcede2bb4da66dd15443a',
}

function dockerIsRunning() {
  if (process.env.PARLIX_INFRA === 'native') return false
  return spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 5000 }).status === 0
}

function compose(...args: string[]) {
  execFileSync('docker', ['compose', '-f', composeFile, ...args], { stdio: 'inherit' })
}

function isListening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ port, host: '127.0.0.1', timeout: 1000 })
    const finish = (result: boolean) => {
      socket.destroy()
      resolve(result)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.once('timeout', () => finish(false))
  })
}

async function waitFor(port: number, name: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await isListening(port)) return
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`${name} no responde en el puerto ${port}. Mira los registros en ${home}`)
}

interface PostgresBinaries {
  initdb: string
  pg_ctl: string
}

async function postgresBinaries(): Promise<PostgresBinaries> {
  // The platform package is a dependency of embedded-postgres, so it is resolved from there.
  const require = createRequire(import.meta.resolve('embedded-postgres'))
  const names: Record<string, string> = { win32: 'windows', darwin: 'darwin', linux: 'linux' }
  const packageName = `@embedded-postgres/${names[platform()]}-${arch()}`
  return import(pathToFileURL(require.resolve(packageName)).href)
}

async function startPostgres() {
  if (await isListening(ports.postgres)) return 'ya estaba en marcha'
  const binaries = await postgresBinaries()
  const data = join(home, 'postgres-17')
  if (!existsSync(join(data, 'PG_VERSION'))) {
    mkdirSync(home, { recursive: true })
    const passwordFile = join(home, 'initdb-password.txt')
    writeFileSync(passwordFile, 'postgres\n', { mode: 0o600 })
    try {
      execFileSync(
        binaries.initdb,
        [
          `--pgdata=${data}`,
          '--username=postgres',
          `--pwfile=${passwordFile}`,
          '--auth=scram-sha-256',
          '--encoding=UTF8',
          '--locale=C',
        ],
        { stdio: ['ignore', 'ignore', 'inherit'] },
      )
    } finally {
      rmSync(passwordFile, { force: true })
    }
  }
  // A crash can lose the last fraction of a second of work, never corrupt the database.
  const options = [
    `-p ${ports.postgres}`,
    '-c listen_addresses=127.0.0.1',
    '-c max_connections=80',
    '-c synchronous_commit=off',
  ].join(' ')
  const log = join(home, 'postgres.log')
  const started = spawnSync(
    binaries.pg_ctl,
    ['start', '-D', data, '-l', log, '-o', options, '-w'],
    {
      stdio: 'ignore',
    },
  )
  if (started.status !== 0) throw new Error(`Postgres no arranca. Mira ${log}`)
  await waitFor(ports.postgres, 'Postgres')
  return 'arrancado'
}

async function mailpitBinary() {
  const os = platform() === 'win32' ? 'windows' : platform()
  const cpu = arch() === 'x64' ? 'amd64' : arch()
  const asset = `${os}-${cpu}.${os === 'windows' ? 'zip' : 'tar.gz'}`
  const expected = MAILPIT_SHA256[asset]
  if (!expected) throw new Error(`No hay Mailpit para ${asset}`)

  const folder = join(home, `mailpit-${MAILPIT_VERSION}`)
  const binary = join(folder, os === 'windows' ? 'mailpit.exe' : 'mailpit')
  if (existsSync(binary)) return binary

  console.info(`Descargando Mailpit ${MAILPIT_VERSION} (solo la primera vez)…`)
  const url = `https://github.com/axllent/mailpit/releases/download/${MAILPIT_VERSION}/mailpit-${asset}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`No se pudo descargar ${url}: ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== expected) throw new Error(`La huella de Mailpit no coincide: ${actual}`)

  mkdirSync(folder, { recursive: true })
  const archive = join(folder, asset)
  writeFileSync(archive, bytes)
  // The tar that ships with Windows also opens zip files; the one from Git Bash does not.
  const tar =
    os === 'windows' ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe') : 'tar'
  execFileSync(tar, ['-xf', archive, '-C', folder])
  rmSync(archive)
  if (os !== 'windows') chmodSync(binary, 0o755)
  return binary
}

const mailpitPidFile = join(home, 'mailpit.pid')

/**
 * Mailpit is also told what to do by `MP_…` variables, and some make it pass on what it gets. One that somebody
 * has for something else must not get here: nothing leaves this computer (ADR 010).
 */
const withoutItsOwn = () =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^MP_/i.test(name)))

/** The server only sends to one that is called like this (`ports/mailpit.ts`). */
const MAILPIT_LABEL = 'parlix-office'

async function isOurMailpit() {
  const settings = await fetch(`http://127.0.0.1:${ports.mailpit}/api/v1/webui`)
    .then((response) => response.json())
    .catch(() => null)
  return settings?.Label === MAILPIT_LABEL
}

async function startMailpit() {
  if (await isListening(ports.smtp)) {
    if (await isOurMailpit()) return 'ya estaba en marcha'
    throw new Error(
      `En el puerto ${ports.smtp} hay otro servidor de correo, o un Mailpit de antes del 31/12/2026. Páralo con «pnpm infra:down», o ciérralo si no es nuestro, y vuelve a arrancar.`,
    )
  }
  const binary = await mailpitBinary()
  const log = openSync(join(home, 'mailpit.log'), 'a')
  const child = spawn(
    binary,
    [
      `--smtp=127.0.0.1:${ports.smtp}`,
      `--listen=127.0.0.1:${ports.mailpit}`,
      `--database=${join(home, 'mailpit.db')}`,
      `--label=${MAILPIT_LABEL}`,
      '--max=5000',
      '--disable-version-check',
    ],
    { detached: true, stdio: ['ignore', log, log], windowsHide: true, env: withoutItsOwn() },
  )
  child.unref()
  writeFileSync(mailpitPidFile, String(child.pid))
  await waitFor(ports.smtp, 'Mailpit')
  return 'arrancado'
}

async function up() {
  if (dockerIsRunning()) {
    compose('up', '-d', '--wait')
    console.info('Infraestructura en Docker.')
  } else {
    const [postgres, mailpit] = await Promise.all([startPostgres(), startMailpit()])
    console.info(`Postgres 17 nativo: ${postgres} (127.0.0.1:${ports.postgres})`)
    console.info(`Mailpit nativo: ${mailpit} (SMTP 127.0.0.1:${ports.smtp})`)
  }
  console.info(`Correos de prueba: http://127.0.0.1:${ports.mailpit}`)
}

async function down() {
  if (dockerIsRunning()) {
    compose('down')
    return
  }
  const data = join(home, 'postgres-17')
  if (existsSync(join(data, 'postmaster.pid'))) {
    const { pg_ctl } = await postgresBinaries()
    spawnSync(pg_ctl, ['stop', '-D', data, '-m', 'fast', '-w'], { stdio: 'inherit' })
  }
  if (existsSync(mailpitPidFile)) {
    try {
      process.kill(Number(readFileSync(mailpitPidFile, 'utf8')))
    } catch {
      // It was already stopped.
    }
    rmSync(mailpitPidFile)
  }
  console.info('Infraestructura parada. Los datos siguen en .infra/')
}

async function status() {
  const [postgres, smtp, mailpit] = await Promise.all([
    isListening(ports.postgres),
    isListening(ports.smtp),
    isListening(ports.mailpit),
  ])
  const show = (ok: boolean) => (ok ? 'en marcha' : 'parado')
  console.info(`Postgres  ${show(postgres)}  127.0.0.1:${ports.postgres}`)
  console.info(`Mailpit   ${show(smtp && mailpit)}  SMTP ${ports.smtp}, web ${ports.mailpit}`)
  if (!postgres || !smtp) process.exitCode = 1
}

const command = process.argv[2]
const commands: Record<string, () => Promise<void>> = { up, down, status }
const run = command ? commands[command] : undefined
if (!run) {
  console.error('Uso: node scripts/infra.ts up | down | status')
  process.exit(2)
}
await run()
