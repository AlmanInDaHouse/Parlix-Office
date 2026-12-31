/**
 * What closes, leaves or is switched off in every way there is, for tests/e2e/interfaz-teclado.spec.ts.
 * It needs a real browser: what a dialog does with the keyboard cannot be tried anywhere else. Each case
 * has its address, `/test/bench/keyboard.html#lista`, and none of this is in the product.
 */
import { type ReactNode, StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Announcer,
  announce,
  Button,
  Confirm,
  Dialog,
  SidePanel,
  TextField,
  WithPanel,
} from '../../src/ui/index.ts'
import { keepKeyboard } from '../../src/ui/keyboard.ts'
import '../../src/styles.css'

/** The same rows and heights as around every page, and the same `main`. */
function Page({ children }: { children: ReactNode }) {
  return (
    <div className="frame">
      <p className="flex h-14 items-center px-4 [grid-area:company]">Brisa Norte</p>
      <p className="flex h-14 items-center px-4 [grid-area:places]">Oficina, Lista</p>
      <p className="flex min-h-control items-center px-4 [grid-area:block]">En directo</p>
      <main
        id="contenido"
        tabIndex={-1}
        className="min-w-0 overflow-y-auto outline-none [grid-area:page]"
      >
        {children}
      </main>
      <Announcer />
    </div>
  )
}

const PARTS = ['Suelo', 'Techo', 'Paredes', 'Puertas', 'Ventanas', 'Mesas', 'Sillas', 'Luces']

/** A list that does not fit, with the panel of a room next to it: so is every list of the product. */
function Rooms() {
  const [open, setOpen] = useState<string | null>(null)
  const [isLeaving, setLeaving] = useState(false)
  // Somebody else deletes it: the panel goes away on its own.
  useEffect(() => {
    if (!isLeaving) return
    const timer = setTimeout(() => {
      setLeaving(false)
      setOpen(null)
    }, 1500)
    return () => clearTimeout(timer)
  }, [isLeaving])
  return (
    <WithPanel
      panel={
        open && (
          <SidePanel
            key={open}
            kind="Sala"
            title={open}
            onClose={() => setOpen(null)}
            footer={<Button kind="primary">Ver en la oficina</Button>}
          >
            {PARTS.map((part) => (
              <Button key={part} isSmall className="block">{`Cambiar: ${part}`}</Button>
            ))}
            <Button isSmall onClick={() => setLeaving(true)}>
              Que la borre otro
            </Button>
          </SidePanel>
        )
      }
    >
      <ul data-testid="lista" className="h-full overflow-y-auto p-5">
        {Array.from({ length: 60 }, (_, i) => `Sala ${i + 1}`).map((room) => (
          <li key={room} className="py-1">
            <Button isSmall onClick={() => setOpen(room)}>
              {room}
            </Button>
          </li>
        ))}
      </ul>
    </WithPanel>
  )
}

const ask = (onYes: () => void, onNo: () => void) => (
  <Confirm title="¿Borrar «Cocina»?" yes="Sí, borrar" no="Dejarla" onYes={onYes} onNo={onNo}>
    Se puede deshacer hasta que guardes.
  </Confirm>
)
/** The panel of a room is often a component, and its question goes next to the panel. */
function RoomPanel({ onClose }: { onClose: () => void }) {
  const [isAsking, setAsking] = useState(false)
  return (
    <>
      <SidePanel title="Cocina" onClose={onClose}>
        <Button onClick={() => setAsking(true)}>Borrar la sala</Button>
      </SidePanel>
      {isAsking && ask(onClose, () => setAsking(false))}
    </>
  )
}
/** Deleting from the panel, with the question in each of the places where one can put it. */
function Remove({ at }: { at: string }) {
  const [isOpen, setOpen] = useState(false)
  const [isAsking, setAsking] = useState(false)
  const [hasMore, setMore] = useState(false)
  const question =
    isAsking &&
    ask(
      () => {
        setAsking(false)
        setOpen(false)
        setMore(at === 'y-otra')
      },
      () => setAsking(false),
    )
  const panel =
    isOpen &&
    (at === 'componente' ? (
      <RoomPanel onClose={() => setOpen(false)} />
    ) : (
      <SidePanel title="Cocina" onClose={() => setOpen(false)}>
        <Button onClick={() => setAsking(true)}>Borrar la sala</Button>
        {(at === 'dentro' || at === 'y-otra') && question}
      </SidePanel>
    ))
  return (
    <>
      <WithPanel
        panel={
          <>
            {panel}
            {at === 'al-lado' && question}
          </>
        }
      >
        <div className="space-y-3 p-5">
          <Button>Otra cosa</Button>
          <Button onClick={() => setOpen(true)}>Abrir la cocina</Button>
          {at === 'en-la-lista' && question}
        </div>
      </WithPanel>
      {at === 'fuera' && question}
      {hasMore && (
        <Dialog
          title="¿Y sus muebles?"
          onClose={() => setMore(false)}
          footer={<Button onClick={() => setMore(false)}>Dejarlos ahí</Button>}
        >
          Se han quedado sin sala.
        </Dialog>
      )}
    </>
  )
}

/** What is opened from a row, and then the row is gone, or what opened it is switched off. */
function Rows() {
  const [rooms, setRooms] = useState(['Cocina', 'Archivo'])
  const [asking, setAsking] = useState<string | null>(null)
  const [saving, setSaving] = useState<'yes' | 'done' | null>(null)
  return (
    <div className="space-y-3 p-5">
      <ul className="space-y-3">
        {rooms.map((room) => (
          <li key={room}>
            <Button onClick={() => setAsking(room)}>{`Borrar ${room}`}</Button>
          </li>
        ))}
      </ul>
      {asking &&
        ask(
          () => {
            setRooms(rooms.filter((room) => room !== asking))
            setAsking(null)
          },
          () => setAsking(null),
        )}
      <Button disabled={saving === 'done'} onClick={() => setSaving('yes')}>
        Guardar
      </Button>
      {saving === 'yes' && (
        <Dialog
          title="Guardar versión"
          onClose={() => setSaving(null)}
          footer={<Button onClick={() => setSaving('done')}>Guardar versión</Button>}
        >
          <TextField label="Nota" />
        </Dialog>
      )}
    </div>
  )
}

/** Where something is written, in a panel and in a dialog, with and without a form around. */
function Writing() {
  const [open, setOpen] = useState<'panel' | 'dialog' | null>(null)
  const close = () => setOpen(null)
  const fields = (
    <>
      <TextField label="Buscar" type="search" />
      <TextField label="Nombre" />
    </>
  )
  return (
    <WithPanel
      panel={
        open === 'panel' && (
          <SidePanel title="La cocina" onClose={close}>
            {fields}
          </SidePanel>
        )
      }
    >
      <div className="space-y-3 p-5">
        <Button onClick={() => setOpen('panel')}>Escribir en un panel</Button>
        <Button onClick={() => setOpen('dialog')}>Escribir en un diálogo</Button>
        {open === 'dialog' && (
          <Dialog title="Sala nueva" onClose={close} footer={<Button>Crear</Button>}>
            <form>{fields}</form>
          </Dialog>
        )}
      </div>
    </WithPanel>
  )
}

/** Searching something else closes the panel that was next to it, and both are in a dialog. */
function Picker() {
  const [isOpen, setOpen] = useState(false)
  const [piece, setPiece] = useState<string | null>(null)
  return (
    <div className="p-5">
      <Button onClick={() => setOpen(true)}>Poner un mueble</Button>
      {isOpen && (
        <Dialog title="Elegir un mueble" isWide onClose={() => setOpen(false)}>
          <div className="h-80">
            <WithPanel
              panel={
                piece && (
                  <SidePanel key={piece} title={piece} onClose={() => setPiece(null)}>
                    <Button isSmall>Girar 90°</Button>
                  </SidePanel>
                )
              }
            >
              <TextField label="Buscar" type="search" onChange={() => setPiece(null)} />
              {['Mesa', 'Silla'].map((name) => (
                <Button key={name} isSmall onClick={() => setPiece(name)}>
                  {name}
                </Button>
              ))}
            </WithPanel>
          </div>
        </Dialog>
      )}
    </div>
  )
}

/** The office goes on while a dialog is open. */
function Hearing() {
  const [isOpen, setOpen] = useState(false)
  const happen = (who: string) => (
    <Button onClick={() => announce(`${who} ha terminado.`)}>{who}</Button>
  )
  return (
    <div className="space-y-3 p-5">
      {happen('Antes')}
      <Button onClick={() => setOpen(true)}>Abrir un diálogo</Button>
      {isOpen && (
        <Dialog title="Sala nueva" onClose={() => setOpen(false)}>
          {happen('Mientras')}
        </Dialog>
      )}
    </div>
  )
}

const [name = '', at = ''] = window.location.hash.slice(1).split(':')
const CASES: Record<string, ReactNode> = {
  lista: <Rooms />,
  borrar: <Remove at={at} />,
  filas: <Rows />,
  escribir: <Writing />,
  elegir: <Picker />,
  oir: <Hearing />,
}

keepKeyboard()
const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Page>{CASES[name] ?? `No hay ningún caso «${name}»`}</Page>
    </StrictMode>,
  )
}
