import { Choice, Menu, Pending } from '../ui/index.ts'
import { useSession } from './session.ts'
import { type ChosenTheme, chooseTheme, useChosenTheme } from './theme.ts'

const THEMES: { value: ChosenTheme; label: string; hint?: string }[] = [
  {
    value: 'system',
    label: 'Automático',
    hint: 'Claro u oscuro, como lo tengas en el ordenador o en el móvil.',
  },
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Oscuro' },
]

/** Whoever is looking, and how they want to see it. */
export function Account() {
  const { user } = useSession()
  const theme = useChosenTheme()
  return (
    <div className="flex items-center justify-end border-line bg-card px-2 [grid-area:account] lg:border-b">
      <Menu
        label={user.name}
        name={`Cuenta de ${user.name}`}
        icon="person"
        hidesLabel="narrow"
        kind="quiet"
        className="lg:max-w-72"
      >
        <div className="border-line border-b px-4 pt-1 pb-3">
          <p className="font-[560]">{user.name}</p>
          <p className="break-words text-sm text-soft">{user.email}</p>
        </div>
        <Choice
          label="Aspecto"
          options={THEMES}
          value={theme}
          onChange={chooseTheme}
          className="px-4 pt-3"
        />
        <div className="px-4 pt-4 pb-2">
          <Pending phase={2}>Salir y cambiar de empresa.</Pending>
        </div>
      </Menu>
    </div>
  )
}
