import * as z from 'zod'

/** By address and never by name, because a name can be pointed anywhere. */
const THIS_COMPUTER = new Set(['127.0.0.1', '::1'])

/** What ours is called: the ones who start it say so too (`scripts/infra.ts` and `infra/compose.yaml`). */
export const OURS = 'parlix-office'

const ANSWER_MS = 10_000

/** Or one that does not do what it is there for. */
export class NotMailpit extends Error {}

export const notOurs = (port: number) =>
  `En el puerto ${port} no contesta el Mailpit de Parlix Office, y el correo solo sale por él. Arráncalo con «pnpm infra:up».`

const Settings = z.object({
  Label: z.string(),
  MessageRelay: z.object({ Enabled: z.boolean() }),
})

/** What there is to ask of the Mailpit of this computer, whoever sends and whoever reads. There is no way to ask another. */
export function openMailpitApi({ host, apiPort }: { host: string; apiPort: number }) {
  if (!THIS_COMPUTER.has(host)) {
    throw new Error(`El correo no sale de este ordenador ni viene de otro, y «${host}» no lo es.`)
  }
  const base = `http://${host.includes(':') ? `[${host}]` : host}:${apiPort}/api/v1`

  const get = (path: string, query: Record<string, string>, signal?: AbortSignal) => {
    const late = AbortSignal.timeout(ANSWER_MS)
    return fetch(`${base}/${path}?${new URLSearchParams(query)}`, {
      signal: signal ? AbortSignal.any([signal, late]) : late,
      // It asks nobody else, whatever it is told.
      redirect: 'error',
    })
  }
  const settings = async (signal?: AbortSignal): Promise<unknown> =>
    (await get('webui', {}, signal)).json()

  return {
    get,

    /** Whether it says that it is another one. One that does not say what it is called is not a Mailpit. */
    async isAnother(): Promise<boolean> {
      const said = z.object({ Label: z.unknown() }).safeParse(await settings())
      return said.success && said.data.Label !== undefined && said.data.Label !== OURS
    },

    /** It keeps everything that it gets, and it is the one that we start. */
    async makeSureItIsOurs(signal: AbortSignal): Promise<void> {
      const { Label, MessageRelay } = Settings.parse(await settings(signal))
      if (Label !== OURS) throw new NotMailpit(notOurs(apiPort))
      if (MessageRelay.Enabled) {
        throw new NotMailpit(
          'Mailpit está puesto para reenviar lo que recibe, y de aquí no puede salir nada.',
        )
      }
    },
  }
}
