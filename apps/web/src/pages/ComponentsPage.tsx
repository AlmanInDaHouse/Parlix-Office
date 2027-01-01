import { AgentState } from '@office/contracts'
import { TaskStatus } from '@office/contracts/api'
import { Fragment, type ReactNode, useState } from 'react'
import { ApiCallError } from '../api/client.ts'
import { chooseTheme, useChosenTheme } from '../frame/theme.ts'
import {
  AgentStatus,
  Blank,
  Button,
  buttonLook,
  Check,
  Choice,
  type Column,
  Confirm,
  Dialog,
  Failure,
  Flyout,
  IconButton,
  Loading,
  Menu,
  MenuItem,
  Notice,
  Pending,
  SelectField,
  SidePanel,
  Table,
  Tabs,
  TextArea,
  TextField,
  WithPanel,
} from '../ui/index.ts'
import { TaskMark } from '../work/TaskMark.tsx'

const PARTS: { id: string; name: string; when: string; show: () => ReactNode }[] = [
  {
    id: 'botones',
    name: 'Botón',
    when: 'Para hacer algo. Dice lo que hace. Uno principal por pantalla, como mucho.',
    show: Buttons,
  },
  {
    id: 'campos',
    name: 'Campo',
    when: 'Para escribir. La ayuda se lee antes de equivocarse; el error dice cómo arreglarlo.',
    show: Fields,
  },
  {
    id: 'elegir',
    name: 'Elegir',
    when: 'A la vista mientras quepan todas las respuestas. Desde cinco, una lista desplegable.',
    show: Choices,
  },
  {
    id: 'estado',
    name: 'Estado de agente',
    when: 'El mismo dibujo, las mismas palabras y el mismo color que sobre su cabeza en la oficina.',
    show: States,
  },
  {
    id: 'tabla',
    name: 'Tabla',
    when: 'Muchas cosas del mismo tipo. Si no hay sitio, se quedan fuera las columnas de más.',
    show: Tables,
  },
  {
    id: 'pestanas',
    name: 'Pestañas',
    when: 'Varias hojas sobre lo mismo, dentro de un panel.',
    show: Folders,
  },
  {
    id: 'menu',
    name: 'Menú',
    when: 'Varias acciones sobre una misma cosa.',
    show: Menus,
  },
  {
    id: 'hoja',
    name: 'Hoja a mano',
    when: 'Algo que se consulta desde cualquier página sin salir de ella. Para actuar sobre una sola cosa, un menú.',
    show: Sheets,
  },
  {
    id: 'dialogo',
    name: 'Diálogo',
    when: 'Lo para todo, así que solo para lo que no puede seguir sin una respuesta.',
    show: Dialogs,
  },
  {
    id: 'panel',
    name: 'Panel lateral',
    when: 'Una cosa, sin dejar de ver la oficina o la lista. No para nada: se sigue usando lo demás.',
    show: Panels,
  },
  {
    id: 'avisos',
    name: 'Aviso',
    when: 'Junto a aquello de lo que habla. No se va solo. En lápiz rojo, solo lo que espera algo de ti.',
    show: Notices,
  },
  {
    id: 'esperas',
    name: 'Cargar, vacío, error y pendiente',
    when: 'Una pantalla sin nada que enseñar dice por qué.',
    show: Waits,
  },
  {
    id: 'letra',
    name: 'Letra y color',
    when: 'Cinco tamaños y dos voces. Los colores, por su nombre: ya saben ser claros y oscuros.',
    show: Lettering,
  },
]

/** Where the parts are looked at, one by one and in every state. It only exists with `pnpm dev`. */
export default function ComponentsPage() {
  const theme = useChosenTheme()
  return (
    <div className="mx-auto grid max-w-7xl gap-x-12 px-5 py-8 md:px-10 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className="lg:sticky lg:top-8 lg:self-start">
        <h1 className="lettering-title text-2xl">Componentes</h1>
        <p className="mt-2 text-sm text-soft">
          Con datos inventados. Esta página solo existe mientras se programa.
        </p>
        <Choice
          label="Aspecto"
          className="mt-6 max-w-xs"
          value={theme}
          onChange={chooseTheme}
          options={[
            { value: 'system', label: 'Automático' },
            { value: 'light', label: 'Claro' },
            { value: 'dark', label: 'Oscuro' },
          ]}
        />
        <nav aria-label="Componentes" className="mt-6 max-lg:hidden">
          <ul className="border-line border-y py-1">
            {PARTS.map(({ id, name }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="lettering-label block py-1.5 text-soft hover:text-ink"
                >
                  {name}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <main className="max-lg:mt-8">
        {PARTS.map(({ id, name, when, show: Show }) => (
          <section
            key={id}
            id={id}
            aria-labelledby={`${id}-nombre`}
            className="grid scroll-mt-8 gap-x-10 gap-y-4 border-ink border-t-[1.5px] pt-4 pb-14 xl:grid-cols-[15rem_minmax(0,1fr)]"
          >
            <div>
              <h2 id={`${id}-nombre`} className="lettering-title text-lg">
                {name}
              </h2>
              <p className="mt-1 max-w-prose text-soft">{when}</p>
            </div>
            <div className="min-w-0 space-y-6 rounded-sheet border border-line bg-card p-5 md:p-6">
              <Show />
            </div>
          </section>
        ))}
      </main>
    </div>
  )
}

/** One state, or a few that are better seen together, with its name. */
function Case({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <p className="lettering-label mb-2 text-sm text-soft">{name}</p>
      {children}
    </div>
  )
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>
}

function Buttons() {
  const [busy, setBusy] = useState(false)
  const [isDrawing, setDrawing] = useState(true)
  return (
    <>
      <Case name="Principal, normal y discreto">
        <Row>
          <Button kind="primary">Guardar versión</Button>
          <Button>Añadir una sala</Button>
          <Button kind="quiet">Ver versiones</Button>
        </Row>
      </Case>
      <Case name="Pequeños, para una fila o una barra">
        <Row>
          <Button kind="primary" isSmall>
            Confirmar
          </Button>
          <Button isSmall>Corregir</Button>
          <Button kind="quiet" isSmall>
            Ver en la oficina
          </Button>
        </Row>
      </Case>
      <Case name="Ocupado: dice qué hace y no pierde el teclado">
        <Row>
          <Button
            kind="primary"
            busy={busy && 'Guardando…'}
            onClick={() => {
              setBusy(true)
              setTimeout(() => setBusy(false), 2000)
            }}
          >
            Guardar versión
          </Button>
        </Row>
      </Case>
      <Case name="No disponible">
        <Row>
          <Button kind="primary" disabled>
            Guardar versión
          </Button>
          <Button disabled>Añadir una sala</Button>
          <Button kind="quiet" disabled>
            Ver versiones
          </Button>
        </Row>
      </Case>
      <Case name="Solo el dibujo: su nombre sale al llegar a él">
        <Row>
          <IconButton label="Deshacer" icon="undo" />
          <IconButton label="Rehacer" icon="redo" disabled />
          <IconButton
            label="Dibujar una sala"
            icon="plus"
            isPressed={isDrawing}
            onClick={() => setDrawing(!isDrawing)}
          />
          <IconButton label="Girar" icon="rotate" />
          <IconButton label="Duplicar" icon="copy" />
          <IconButton label="Borrar" icon="delete" />
          <IconButton label="Buscar" icon="search" />
          <IconButton label="Alejar" icon="minus" />
        </Row>
      </Case>
      <Case name="Contra el borde de una caja: su nombre no se corta">
        <div className="flex w-40 justify-end overflow-hidden border border-line">
          <IconButton label="Ver la planta desde arriba" icon="search" />
        </div>
      </Case>
      <Case name="Un enlace que pesa como un botón">
        <a href="#botones" className={buttonLook()}>
          Abrir la lista
        </a>
      </Case>
    </>
  )
}

function Fields() {
  return (
    <div className="grid items-start gap-6 sm:grid-cols-2">
      <TextField label="Nombre de la sala" defaultValue="Sala de reuniones" />
      <TextField
        label="Nota"
        isOptional
        hint="Para saber luego qué cambió."
        placeholder="Mueve ventas al fondo"
      />
      <TextField
        label="Nombre del departamento"
        defaultValue="Ventas"
        error="Ya hay un departamento con ese nombre. Ponle otro."
      />
      <TextField label="Ancho" unit="m" inputMode="decimal" defaultValue="4,60" />
      <SelectField label="Suelo" defaultValue="oak">
        <option value="oak">Roble</option>
        <option value="terrazzo">Terrazo</option>
        <option value="carpet-green">Moqueta verde</option>
      </SelectField>
      <SelectField label="Departamento" defaultValue="" error="Elige de quién es esta sala.">
        <option value="">Sin elegir</option>
        <option>Atención al cliente</option>
      </SelectField>
      <TextArea
        label="De qué se encarga"
        className="sm:col-span-2"
        defaultValue="Negociar y firmar instalaciones nuevas."
      />
      <TextField label="Correo de la empresa" disabled defaultValue="hola@brisanorte.example" />
      <SelectField label="Planta" disabled>
        <option>Planta baja</option>
      </SelectField>
      <div className="space-y-3 sm:col-span-2">
        <Check label="Enseñar solo a quien no tiene sitio" defaultChecked />
        <Check label="Avisar por correo" hint="A la dirección que hay en su ficha." />
        <Check label="Borrar también los muebles" disabled />
      </div>
    </div>
  )
}

function Choices() {
  const [view, setView] = useState('isometric')
  const [role, setRole] = useState('manager')
  const [duty, setDuty] = useState('')
  return (
    <>
      <Choice
        label="Vista"
        className="max-w-xs"
        value={view}
        onChange={setView}
        options={[
          { value: 'isometric', label: 'Maqueta' },
          { value: 'top', label: 'Planta' },
        ]}
      />
      <Choice
        label="Qué podrá hacer"
        className="max-w-lg"
        value={role}
        onChange={setRole}
        options={[
          {
            value: 'manager',
            label: 'Llevar un departamento',
            hint: 'Cambia las fichas y los agentes de los suyos, y aprueba lo que hacen.',
          },
          {
            value: 'employee',
            label: 'Trabajar en un departamento',
            hint: 'Ve y corrige su ficha, y habla con los agentes de su departamento.',
          },
          { value: 'auditor', label: 'Revisar', hint: 'Solo lee los registros.' },
        ]}
      />
      <Choice
        label="No sé qué departamento lleva esto. ¿De quién es?"
        isQuestion
        className="max-w-4xl"
        value={duty}
        onChange={setDuty}
        error={duty ? null : 'Elige una de la lista.'}
        options={[
          { value: 'sales', label: 'Cierre de ventas', hint: 'Marketing y ventas · Firmar.' },
          { value: 'bills', label: 'Facturas y cobros', hint: 'Dirección · Emitir facturas.' },
          { value: 'devices', label: 'Equipos y red', hint: 'IT · Ordenadores y conexión.' },
        ]}
      />
    </>
  )
}

function States() {
  const calm = { slow: false, halted: false }
  return (
    <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {AgentState.options.map((state) => (
        <li key={state}>
          <AgentStatus agent={{ ...calm, state }} />
        </li>
      ))}
      <li>
        <AgentStatus agent={{ ...calm, state: 'waiting_approval' }} isMine />
      </li>
      <li>
        <AgentStatus agent={{ state: 'working', slow: true, halted: false }} />
      </li>
      <li>
        <AgentStatus agent={{ state: 'working', slow: false, halted: true }} />
      </li>
      {TaskStatus.options.map((status) => (
        <li key={status}>
          <TaskMark status={status} />
        </li>
      ))}
    </ul>
  )
}

interface SampleRoom {
  id: string
  name: string
  use: string
  floor: string
  area: string
}
const ROOMS: SampleRoom[] = [
  { id: 'it', name: 'Ciberseguridad e IT', use: 'Departamento', floor: 'Hormigón', area: '42 m²' },
  { id: 'meeting', name: 'Sala de reuniones', use: 'Reuniones', floor: 'Moqueta', area: '25 m²' },
  { id: 'kitchen', name: 'Cocina y descanso', use: 'Zona común', floor: 'Baldosa', area: '25 m²' },
]
const COLUMNS: Column<SampleRoom>[] = [
  { key: 'name', title: 'Sala', cell: ({ name }) => <span className="font-[560]">{name}</span> },
  { key: 'use', title: 'Para qué', cell: ({ use }) => use },
  { key: 'floor', title: 'Suelo', isExtra: true, cell: ({ floor }) => floor },
  { key: 'area', title: 'Superficie', isNumber: true, cell: ({ area }) => area },
]

function Tables() {
  return (
    <>
      <Case name="Con una fila abierta en el panel de al lado">
        <Table
          caption="Salas de ejemplo"
          columns={COLUMNS}
          rows={ROOMS}
          rowKey={({ id }) => id}
          current="meeting"
        />
      </Case>
      <Case name="Sin sitio: se queda fuera el suelo">
        <div className="max-w-sm">
          <Table
            caption="Salas de ejemplo, en poco sitio"
            columns={COLUMNS}
            rows={ROOMS}
            rowKey={({ id }) => id}
          />
        </div>
      </Case>
    </>
  )
}

function Folders() {
  return (
    <Tabs
      label="Qué poner en la planta"
      tabs={[
        { key: 'pieces', label: 'Muebles', content: 'Mesas, sillas y armarios.' },
        { key: 'people', label: 'Personas', content: 'Quien todavía no tiene sitio.' },
        { key: 'versions', label: 'Versiones', content: 'Cada una, con su nota.' },
      ]}
    />
  )
}

function Menus() {
  const [last, setLast] = useState('nada')
  const [isAsking, setAsking] = useState(false)
  return (
    <>
      <Row>
        <Menu label="Más acciones">
          <MenuItem onClick={() => setLast('duplicar')}>Duplicar</MenuItem>
          <MenuItem onClick={() => setLast('girar')}>Girar 90°</MenuItem>
          <MenuItem onClick={() => setAsking(true)}>Borrar…</MenuItem>
        </Menu>
        <Menu label="Más acciones de esta fila" icon="more" hidesLabel="always" kind="quiet">
          <MenuItem onClick={() => setLast('abrir')}>Abrir en la oficina</MenuItem>
        </Menu>
        <p className="text-soft">Lo último que has elegido: {last}.</p>
      </Row>
      {isAsking && (
        <Confirm
          title="¿Borrar esta mesa?"
          yes="Borrar la mesa"
          no="Dejarla"
          onNo={() => setAsking(false)}
          onYes={() => {
            setAsking(false)
            setLast('borrar')
          }}
        >
          Lo que hay encima se borra con ella. Se puede deshacer hasta que guardes.
        </Confirm>
      )}
    </>
  )
}

function Sheets() {
  return (
    <Case name="Se cierra con Escape, al pulsar fuera y al seguir un enlace de dentro">
      <Flyout label="Te esperan 2 cosas" title="Lo que te espera">
        <ul className="mt-4 divide-y divide-line border-line border-y">
          <li className="py-3">Responder a un cliente</li>
          <li className="py-3">¿De quién es esto?</li>
        </ul>
      </Flyout>
    </Case>
  )
}

function Dialogs() {
  const [open, setOpen] = useState<'form' | 'question' | null>(null)
  const [isRemoving, setRemoving] = useState(false)
  const [answer, setAnswer] = useState('')
  const close = () => setOpen(null)
  return (
    <>
      <Row>
        <Button onClick={() => setOpen('form')}>Guardar versión con nota</Button>
        <Button onClick={() => setOpen('question')}>Borrar una sala</Button>
        <span data-testid="respuesta" className="text-soft">
          {answer}
        </span>
      </Row>
      {open === 'form' && (
        <Dialog
          title="Guardar versión"
          onClose={close}
          footer={
            <>
              <Button kind="primary" type="submit" form="save">
                Guardar versión
              </Button>
              <Button onClick={close}>Seguir editando</Button>
            </>
          }
        >
          <form
            id="save"
            onSubmit={(event) => {
              event.preventDefault()
              setAnswer(`Guardada: ${new FormData(event.currentTarget).get('note')}`)
              close()
            }}
          >
            <TextField name="note" label="Nota" isOptional hint="Para saber luego qué cambió." />
          </form>
        </Dialog>
      )}
      {open === 'question' && (
        <Confirm
          title="¿Borrar «Cocina y descanso»?"
          yes="Borrar la sala"
          no="Dejarla como está"
          busy={isRemoving && 'Borrando…'}
          onYes={() => {
            setRemoving(true)
            setTimeout(() => {
              setRemoving(false)
              setAnswer('Borrada')
              close()
            }, 1000)
          }}
          onNo={() => {
            setAnswer('Se queda')
            close()
          }}
        >
          Los muebles que hay dentro se quedan en su sitio, sin sala. Se puede deshacer hasta que
          guardes.
        </Confirm>
      )}
    </>
  )
}

/** More than fits: the title and the foot stay where they are. */
const MEETING_ROOM = [
  ['Superficie', '25 m²'],
  ['Mide', '5,75 × 4,38 m'],
  ['Suelo', 'Moqueta azul'],
  ['Puertas', 'Una, de 90 cm'],
  ['Ventanas', 'Dos'],
  ['Mesa', 'Para ocho'],
  ['Sillas', 'Ocho'],
  ['Pantalla', 'De 65 pulgadas'],
  ['Pizarra', 'Junto a la puerta'],
]

function Panels() {
  const [isOpen, setOpen] = useState(false)
  const [asking, setAsking] = useState<'join' | 'remove' | null>(null)
  const stay = () => setAsking(null)
  /** Whatever the answer does, the room is not there any more, and neither is its panel. */
  const leave = () => {
    setAsking(null)
    setOpen(false)
  }
  return (
    <div className="h-120 border border-line lg:h-80">
      <WithPanel
        panel={
          isOpen ? (
            <SidePanel
              key="meeting"
              kind="Reuniones"
              title="Sala de reuniones"
              onClose={() => setOpen(false)}
              footer={
                <>
                  <Button isSmall>Ver en la oficina</Button>
                  <Menu label="Más de esta sala" isSmall kind="quiet">
                    <MenuItem>Cambiar el nombre</MenuItem>
                    <MenuItem onClick={() => setAsking('remove')}>Borrar la sala…</MenuItem>
                  </Menu>
                </>
              }
            >
              <Button isSmall>Cambiar el suelo</Button>
              <dl className="my-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1">
                {MEETING_ROOM.map(([name, value]) => (
                  <Fragment key={name}>
                    <dt className="text-soft">{name}</dt>
                    <dd>{value}</dd>
                  </Fragment>
                ))}
              </dl>
              <Button isSmall onClick={() => setAsking('join')}>
                Juntarla con la cocina
              </Button>
              {asking === 'join' && (
                <Confirm
                  title="¿Juntar las dos salas?"
                  yes="Juntarlas"
                  no="Dejarlas como están"
                  onYes={leave}
                  onNo={stay}
                >
                  La pared que las separa se quita, y todo pasa a ser cocina.
                </Confirm>
              )}
            </SidePanel>
          ) : (
            <SidePanel key="rooms" title="Salas">
              <p className="text-soft">Este no se cierra: siempre hay algo que enseñar.</p>
            </SidePanel>
          )
        }
      >
        <div className="p-5">
          <Button onClick={() => setOpen(true)}>Abrir la sala de reuniones</Button>
        </div>
      </WithPanel>
      {asking === 'remove' && (
        <Confirm
          title="¿Borrar «Sala de reuniones»?"
          yes="Borrar la sala"
          no="Dejarla"
          onYes={leave}
          onNo={stay}
        >
          Lo que hay dentro se queda en su sitio, sin sala.
        </Confirm>
      )}
    </div>
  )
}

function Notices() {
  return (
    <>
      <Notice>Laura ya tiene mesa. Diego y Carla, todavía no.</Notice>
      <Notice tone="done">Versión 4 guardada.</Notice>
      <Notice
        tone="problem"
        title="Alguien ha guardado antes que tú"
        action={
          <>
            <Button isSmall>Ver sus cambios</Button>
            <Button isSmall kind="quiet">
              Guardar lo mío como copia
            </Button>
          </>
        }
      >
        Marta guardó la versión 5 mientras editabas. No has perdido nada: decide con cuál seguir.
      </Notice>
    </>
  )
}

function Waits() {
  return (
    <>
      <Case name="Cargando: aparece solo si tarda">
        <Loading>Montando la oficina…</Loading>
      </Case>
      <Case name="Error">
        <Failure
          error={new ApiCallError('offline', 'No hay conexión con el servidor.')}
          onRetry={() => {}}
        />
      </Case>
      <Case name="Vacío">
        <Blank
          title="Todavía no hay planta"
          action={<Button kind="primary">Dibujar la planta</Button>}
        >
          Cuando esté dibujada, aquí verás la oficina con su gente y sus agentes.
        </Blank>
      </Case>
      <Case name="Pendiente">
        <Pending phase={3}>Ver qué puede hacer, y hablar con él.</Pending>
      </Case>
    </>
  )
}

const COLORS = [
  ['board', 'bg-board'],
  ['card', 'bg-card'],
  ['ink', 'bg-ink'],
  ['soft', 'bg-soft'],
  ['rule', 'bg-rule'],
  ['line', 'bg-line'],
  ['chosen', 'bg-chosen'],
  ['mat', 'bg-mat'],
  ['pencil', 'bg-pencil'],
] as const

function Lettering() {
  return (
    <>
      <div className="space-y-2">
        <p className="lettering-title text-4xl">Ya no tienes acceso</p>
        <p className="lettering-title text-2xl">Organigrama</p>
        <p className="lettering-title text-lg">Sala de reuniones</p>
        <p>El cuerpo va a quince, con interlineado de uno y medio.</p>
        <p className="text-sm text-soft">La ayuda y lo secundario, a trece.</p>
        <p className="lettering-label text-sm">Rótulo de sala · 25 m²</p>
      </div>
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
        {COLORS.map(([name, look]) => (
          <li key={name}>
            <span aria-hidden="true" className={`block h-10 border border-line ${look}`} />
            <span className="lettering-label text-sm">{name}</span>
          </li>
        ))}
        <li>
          <span aria-hidden="true" className="hatch block h-10 border border-line" />
          <span className="lettering-label text-sm">hatch</span>
        </li>
      </ul>
    </>
  )
}
