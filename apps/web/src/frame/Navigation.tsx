import { Link } from '@tanstack/react-router'
import { canSomewhere, useSession } from './session.ts'

/** The three first ones are the same office, drawn in three ways. None of them is the poor one. */
const PLACES = [
  { to: '/', name: 'Oficina', needs: null },
  { to: '/lista', name: 'Lista', needs: null },
  { to: '/organigrama', name: 'Organigrama', needs: null },
  { to: '/tareas', name: 'Tareas', needs: null },
  { to: '/editor', name: 'Editar planta', needs: 'office.edit' },
] as const

/** Up on a desk; down on a phone, where the thumb is. */
export function Navigation() {
  const session = useSession()
  return (
    <nav
      aria-label="Principal"
      className="border-line bg-card [grid-area:places] max-lg:border-t max-lg:pb-[env(safe-area-inset-bottom)] lg:h-14 lg:border-b"
    >
      <ul className="flex h-14 divide-x lg:h-full divide-line lg:border-line lg:border-l">
        {PLACES.filter(({ needs }) => !needs || canSomewhere(session, needs)).map(
          ({ to, name }) => (
            <li key={to} className="max-lg:flex-1 lg:last:border-line lg:last:border-r">
              <Link
                to={to}
                // With something open next to it, or filtered, it is still the same page.
                activeOptions={{ exact: to === '/', includeSearch: false }}
                className="-outline-offset-2 lettering-label flex h-full items-center justify-center text-center text-soft transition-colors duration-150 hover:text-ink aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_0_3px_0_var(--color-mat)] max-lg:text-sm lg:whitespace-nowrap lg:px-5 lg:aria-[current=page]:shadow-[inset_0_-3px_0_var(--color-mat)]"
              >
                {name}
              </Link>
            </li>
          ),
        )}
      </ul>
    </nav>
  )
}
