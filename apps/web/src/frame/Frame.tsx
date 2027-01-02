import { useQuery } from '@tanstack/react-query'
import { Outlet, useLocation } from '@tanstack/react-router'
import { sessionQuery } from '../api/queries.ts'
import { AllStopped } from '../halts/AllStopped.tsx'
import { Halts } from '../halts/Halts.tsx'
import { useLive } from '../live/store.ts'
import { useLiveOffice } from '../live/useLiveOffice.ts'
import { SignedOut } from '../pages/SignedOut.tsx'
import { whyOut } from '../pages/why-out.ts'
import { cx, Loading } from '../ui/index.ts'
import { atDesk, useWaiting, useWaitingNews } from '../waiting/useWaiting.ts'
import { Waiting } from '../waiting/Waiting.tsx'
import { Account } from './Account.tsx'
import { Mark } from './Brand.tsx'
import { Cartela } from './Cartela.tsx'
import { Lost, useLostAt } from './Lost.tsx'
import { Navigation } from './Navigation.tsx'
import { Standalone } from './Standalone.tsx'
import { type OpenSession, SessionContext } from './session.ts'
import { useAgentNews } from './useAgentNews.ts'

/**
 * What is around every page of a company. It finds out who is looking, and inside of it nobody has
 * to ask: `useSession()`. It also keeps the office up to date for all of them.
 */
export function Frame() {
  const { data: session, error, failureReason } = useQuery(sessionQuery())
  const why = whyOut(session, error)
  if (why) return <SignedOut why={why} />
  if (!session?.organization) {
    return failureReason ? (
      <Standalone title="La oficina no se abre todavía" text={failureReason.message}>
        <Loading>Se vuelve a intentar solo…</Loading>
      </Standalone>
    ) : (
      <Standalone>
        <Loading>Abriendo la oficina…</Loading>
      </Standalone>
    )
  }
  return <Inside session={{ ...session, organization: session.organization }} />
}

function Inside({ session }: { session: OpenSession }) {
  useLiveOffice()
  const { items } = useWaiting()
  useWaitingNews(items)
  useAgentNews((agentId) => atDesk(items, agentId).length > 0)
  const isOut = useLive((state) => state.connection === 'closed')
  const isOffice = useLocation({ select: ({ pathname }) => pathname === '/' })
  const lostAt = useLostAt()
  if (isOut) return <SignedOut why="no-access" />

  return (
    <SessionContext value={session}>
      <div className="frame">
        <header className="contents">
          <a
            href="#contenido"
            className="absolute top-2 left-2 z-30 rounded-sheet bg-mat px-4 py-2 text-on-mat not-focus:sr-only"
          >
            Saltar al contenido
          </a>
          <p className="lettering-title flex h-14 min-w-0 items-center gap-3 border-line bg-card px-4 text-lg [grid-area:company] max-sm:gap-2 max-sm:text-base lg:max-w-88 lg:border-b lg:px-6">
            <Mark className="size-6 shrink-0" />
            <span className="truncate">{session.organization.name}</span>
          </p>
          <Navigation />
          <div className="flex items-center justify-end border-line bg-card px-2 [grid-area:account] lg:border-b">
            <Waiting />
            <Halts />
            <Account />
          </div>
        </header>
        <Cartela floats={isOffice} />
        <div className="[grid-area:warning]">
          {lostAt !== null && <Lost at={lostAt} />}
          <AllStopped />
        </div>
        <main
          id="contenido"
          tabIndex={-1}
          data-stale={lostAt !== null || undefined}
          className={cx(
            'min-w-0 overflow-y-auto outline-none [grid-area:page]',
            lostAt !== null && 'grayscale',
          )}
        >
          <Outlet />
        </main>
      </div>
    </SessionContext>
  )
}
