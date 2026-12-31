import type { OfficePlan } from '@office/contracts'
import {
  OfficeScene,
  PiecePreview,
  type SceneSelection,
  type SceneSignal,
  sceneStats,
} from '@office/scene'
import { PIECE_CATEGORIES, PIECES } from '@office/scene/catalog'
import {
  brisaNorteScene,
  type LabScene,
  loadScene,
  nextActivity,
  nextSignal,
  piecesScene,
  statesScene,
} from '@office/scene/lab'
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import './debug.ts'
import { useReducedMotion, useTheme } from './surroundings.ts'

const SCENES: Record<string, { name: string; scene: LabScene }> = {
  brisa: { name: 'Brisa Norte', scene: brisaNorteScene },
  piezas: { name: 'Todas las piezas', scene: piecesScene },
  estados: { name: 'Todos los estados', scene: statesScene },
  carga: { name: 'Carga: 30 agentes y 300 objetos', scene: loadScene },
}
const SPEEDS = [0, 0.5, 1, 4, 8]
const CROWDS = [0, 1, 6, 30]
const ACTIVITY_MS = 2500
const NAMES: Record<SceneSelection['type'], string> = {
  agent: 'Agente',
  person: 'Persona',
  device: 'Equipo',
  room: 'Sala',
  object: 'Pieza',
}

/** What is being looked at lives in the address: a capture or a bug can be opened again as it was. */
interface Settings {
  escena: string
  hora: string
  tema: string
  vista: string
  quieto: string
  velocidad: string
  mueve: string
  limpio: string
  elegido: string
  /** Of all the pieces, as `#aa3355`. Without it, each one has the colour it was drawn with. */
  color: string
}

/** From `agent:agente-it`, which is how it goes in the address. */
function selectionFrom(text: string): SceneSelection | null {
  const [type, id] = text.split(/:(.*)/)
  return type && type in NAMES && id ? { type: type as SceneSelection['type'], id } : null
}

/** The same office without some things: another plan, as when somebody edits it. */
function without(plan: OfficePlan, gone: readonly SceneSelection[]): OfficePlan {
  if (gone.length === 0) return plan
  const isGone = ({ id, ref }: OfficePlan['floors'][number]['objects'][number]) =>
    gone.some((it) => it.id === (it.type === 'object' ? id : ref?.type === it.type && ref.id))
  return {
    ...plan,
    floors: plan.floors.map((floor) => ({
      ...floor,
      objects: floor.objects.filter((object) => !isGone(object)),
    })),
  }
}

/** The same office with all its pieces in another colour: only the part that can take it changes. */
function painted(plan: OfficePlan, color: string): OfficePlan {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return plan
  return {
    ...plan,
    floors: plan.floors.map((floor) => ({
      ...floor,
      objects: floor.objects.map((object) => ({ ...object, color })),
    })),
  }
}

function useSettings(defaults: Settings) {
  const [settings, setSettings] = useState<Settings>(() => ({
    ...defaults,
    ...Object.fromEntries(new URLSearchParams(window.location.search)),
  }))
  const change = (next: Partial<Settings>) => {
    const all = { ...settings, ...next }
    setSettings(all)
    const changed = Object.entries(all).filter(
      ([key, value]) => value !== defaults[key as keyof Settings],
    )
    window.history.replaceState(null, '', `?${new URLSearchParams(changed)}`)
  }
  return [settings, change] as const
}

/** The scene on its own, with sample data: every piece, every state, any hour. */
export default function Lab() {
  const [systemTheme, systemStill] = [useTheme(), useReducedMotion()]
  const [settings, change] = useSettings({
    escena: 'brisa',
    hora: '11',
    tema: systemTheme === 'dark' ? 'oscuro' : 'claro',
    vista: 'maqueta',
    quieto: systemStill ? 'si' : 'no',
    velocidad: '1',
    mueve: '0',
    limpio: 'no',
    elegido: '',
    color: '',
  })
  const { scene } = SCENES[settings.escena] ?? { scene: brisaNorteScene }
  const [agents, setAgents] = useState(scene.agents)
  const [signals, setSignals] = useState<readonly SceneSignal[]>([])
  const [gone, setGone] = useState<readonly SceneSelection[]>([])
  const [visit, setVisit] = useState(1)
  const plan = useMemo(
    () => painted(without(scene.plan, gone), settings.color),
    [scene, gone, settings.color],
  )
  const selected = useMemo(() => selectionFrom(settings.elegido), [settings.elegido])
  const [focus, setFocus] = useState<SceneSelection | null>(null)
  const [scale, setScale] = useState(0)
  const turn = useRef(0)
  const isDark = settings.tema === 'oscuro'

  // The whole page changes, not only the model: they have to be judged together.
  useEffect(() => {
    const root = document.documentElement
    const before = root.dataset.theme
    root.dataset.theme = isDark ? 'dark' : 'light'
    return () => {
      if (before) root.dataset.theme = before
      else delete root.dataset.theme
    }
  }, [isDark])

  useEffect(() => {
    setAgents(scene.agents)
    setSignals([])
    setGone([])
  }, [scene])

  const move = useRef((_count: number) => {})
  move.current = (count) => {
    const { agents: next, signal } = nextActivity(scene, agents, turn.current++, count)
    setAgents(next)
    if (signal) setSignals((now) => [...now.slice(-20), signal])
  }
  const crowd = Number(settings.mueve)
  useEffect(() => {
    if (crowd === 0) return
    move.current(crowd)
    const timer = setInterval(() => move.current(crowd), ACTIVITY_MS)
    return () => clearInterval(timer)
  }, [crowd])

  const model = (
    <OfficeScene
      key={`${settings.escena} ${visit}`}
      {...scene}
      plan={plan}
      agents={agents}
      signals={signals}
      selected={selected}
      onSelect={(next) => change({ elegido: next ? `${next.type}:${next.id}` : '' })}
      focus={focus}
      hour={Number(settings.hora)}
      theme={isDark ? 'dark' : 'light'}
      view={settings.vista === 'planta' ? 'top' : 'isometric'}
      reducedMotion={settings.quieto === 'si'}
      speed={Number(settings.velocidad)}
      onScale={setScale}
    />
  )
  if (settings.limpio === 'si') return <div className="h-full">{model}</div>

  return (
    <div className="grid h-full grid-rows-[minmax(0,1fr)_minmax(0,42%)] md:grid-cols-[17rem_minmax(0,1fr)] md:grid-rows-1">
      <main className="min-w-0 md:order-last">{model}</main>
      <aside
        aria-label="Mandos del laboratorio"
        className="space-y-4 overflow-y-auto border-line border-t bg-card p-4 md:border-t-0 md:border-r"
      >
        <h1 className="lettering-title text-lg">Laboratorio</h1>
        <Stats scale={scale} />
        <Field label="Escena">
          {(id) => (
            <select
              id={id}
              className="w-full rounded-sheet border border-line bg-board px-2 py-1.5"
              value={settings.escena}
              onChange={(event) => change({ escena: event.target.value, elegido: '' })}
            >
              {Object.entries(SCENES).map(([key, { name }]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={`Hora: ${clock(Number(settings.hora))}`}>
          {(id) => (
            <input
              id={id}
              className="w-full accent-mat"
              type="range"
              min={0}
              max={24}
              step={0.25}
              value={settings.hora}
              onChange={(event) => change({ hora: event.target.value })}
            />
          )}
        </Field>
        <Choice
          label="Vista"
          options={[
            ['maqueta', 'Maqueta'],
            ['planta', 'Planta'],
          ]}
          value={settings.vista}
          onChange={(vista) => change({ vista })}
        />
        <Choice
          label="Tema"
          options={[
            ['claro', 'Claro'],
            ['oscuro', 'Oscuro'],
          ]}
          value={settings.tema}
          onChange={(tema) => change({ tema })}
        />
        <Choice
          label="Reducir movimiento"
          options={[
            ['no', 'No'],
            ['si', 'Sí'],
          ]}
          value={settings.quieto}
          onChange={(quieto) => change({ quieto })}
        />
        <Choice
          label="Velocidad"
          options={SPEEDS.map((speed) => [
            `${speed}`,
            speed === 0 ? 'Pausa' : `${speed.toLocaleString('es')}×`,
          ])}
          value={settings.velocidad}
          onChange={(velocidad) => change({ velocidad })}
        />
        <Choice
          label="Agentes que cambian cada 2,5 s"
          options={CROWDS.map((count) => [`${count}`, `${count}`])}
          value={settings.mueve}
          onChange={(mueve) => change({ mueve })}
        />
        <div className="space-y-2">
          <Action onClick={() => move.current(1)}>Mover un agente</Action>
          <Action
            onClick={() => {
              const signal = nextSignal(agents, turn.current++)
              if (signal) setSignals((now) => [...now.slice(-20), signal])
            }}
          >
            Mandar un aviso de una mesa a otra
          </Action>
          <Action isDisabled={!selected} onClick={() => setFocus(selected && { ...selected })}>
            Llevar la cámara a lo elegido
          </Action>
          <Action
            isDisabled={!selected || selected.type === 'room'}
            onClick={() => selected && setGone([...gone, selected])}
          >
            Quitar de la planta lo elegido
          </Action>
          <Action onClick={() => setVisit(visit + 1)}>Salir de la oficina y volver a entrar</Action>
        </div>
        <p className="text-soft text-sm" data-testid="elegido">
          {selected ? `${NAMES[selected.type]}: ${selected.id}` : 'Nada elegido'}
        </p>
        {settings.escena === 'piezas' && <Palette />}
      </aside>
    </div>
  )
}

/** Counted from what the scene really draws. Drawing nothing when nothing changes is the good news. */
function Stats({ scale }: { scale: number }) {
  const [{ rate, calls, triangles }, setStats] = useState({
    rate: null as number | null,
    calls: 0,
    triangles: 0,
  })
  useEffect(() => {
    let [frames, at, wasDrawing] = [sceneStats.frames, performance.now(), false]
    const timer = setInterval(() => {
      const now = performance.now()
      const drawn = sceneStats.frames - frames
      // One loose frame is not movement: there is a rate only when it keeps drawing.
      const rate = drawn > 1 && wasDrawing ? Math.round((drawn * 1000) / (now - at)) : null
      ;[frames, at, wasDrawing] = [sceneStats.frames, now, drawn > 1]
      setStats({ rate, calls: sceneStats.calls, triangles: sceneStats.triangles })
    }, 500)
    return () => clearInterval(timer)
  }, [])
  return (
    <dl className="lettering-label grid grid-cols-2 gap-2 border-line border-y py-2 text-sm tabular-nums">
      {[
        ['Fotogramas/s', rate?.toLocaleString('es') ?? 'en reposo'],
        ['Dibujos', calls.toLocaleString('es')],
        ['Triángulos', triangles.toLocaleString('es')],
        ['Un metro mide', `${scale.toLocaleString('es', { maximumFractionDigits: 1 })} px`],
      ].map(([name, value]) => (
        <div key={name}>
          <dt className="text-soft text-sm">{name}</dt>
          <dd title={name}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Every piece as it is shown in the list to choose from. */
function Palette() {
  return Object.entries(PIECE_CATEGORIES).map(([category, name]) => (
    <section key={category}>
      <h2 className="lettering-label mb-1 text-soft text-sm">{name}</h2>
      <ul className="grid grid-cols-3 gap-2">
        {PIECES.filter((piece) => piece.category === category).map((piece) => (
          <li key={piece.id} className="text-sm leading-tight">
            <PiecePreview
              piece={piece.id}
              className="mb-1 block aspect-square w-full rounded-sheet"
            />
            {piece.name}
          </li>
        ))}
      </ul>
    </section>
  ))
}

const clock = (hour: number) =>
  `${Math.floor(hour)}:${String(Math.round((hour % 1) * 60)).padStart(2, '0')}`

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="lettering-label mb-1 block text-soft text-sm">
        {label}
      </label>
      {children(id)}
    </div>
  )
}

function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: (readonly [value: string, name: string])[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <fieldset>
      <legend className="lettering-label mb-1 text-soft text-sm">{label}</legend>
      <div className="flex overflow-hidden rounded-sheet border border-line">
        {options.map(([key, name]) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === value}
            className="flex-1 border-line border-l px-2 py-1.5 text-sm first:border-l-0 aria-pressed:bg-mat aria-pressed:text-on-mat"
            onClick={() => onChange(key)}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function Action({
  children,
  isDisabled = false,
  onClick,
}: {
  children: ReactNode
  isDisabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={isDisabled}
      className="block w-full rounded-sheet border border-line px-3 py-1.5 text-left text-sm hover:border-mat disabled:text-soft disabled:hover:border-line"
      onClick={onClick}
    >
      {children}
    </button>
  )
}
