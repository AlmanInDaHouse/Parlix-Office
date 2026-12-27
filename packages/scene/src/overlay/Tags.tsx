import type { AgentLive } from '@office/contracts/api'
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { project, VIEW_ANGLES } from '../camera/rig.ts'
import { type Crowd, topOf } from '../figures/Crowd.ts'
import type { Stage } from '../stage.ts'
import { statusOf } from '../status.ts'
import type { SceneSelection } from '../types.ts'
import { type Box, placeTags, type TagBox, type TagPlace } from './layout.ts'
import { isQuiet, isWaiting, RANK, voiceOf } from './voice.ts'

/** How big a head is, in metres: bubbles go around the ones of the others. */
const HEAD = 0.3
/** Smaller than this, in pixels, it is a dot: going around it would only make the tails longer. */
const SMALLEST_HEAD = 9
/** From above, the shoulders and the back of the chair stick out behind the head this many metres. */
const BEHIND_HEAD = 0.36
const FOCUS_METERS = 9
/** A bit of air between the head and the tail. */
const OVER_HEAD = 0.07

/** A name for something that does not have a bubble of its own. */
export interface NameTag {
  key: string
  title: string
  detail: string | null
  /** Where it goes, in metres. It is asked again in every frame, because people move. */
  at: () => { x: number; y: number; z: number } | null
}

/** The bubbles over the agents, and the name of what is selected or under the cursor. */
export function Tags({
  stage,
  crowd,
  agents,
  names,
  theme,
  selected,
  hovered,
  onHover,
  onSelect,
}: {
  stage: Stage
  crowd: Crowd
  agents: readonly AgentLive[]
  names: readonly NameTag[]
  theme: 'light' | 'dark'
  selected: SceneSelection | null
  hovered: SceneSelection | null
  onHover: (selection: SceneSelection | null) => void
  /** Without it there is nothing to press, and a bubble is only something to look at. */
  onSelect: ((selection: SceneSelection) => void) | undefined
}) {
  const nodes = useRef(new Map<string, HTMLElement>())
  const sizes = useRef(new Map<string, Measured>())
  const shown = useRef(new Map<string, Shown>())
  /** Someone has arrived or says something else: it has to be measured before finding it a place. */
  const isUnmeasured = useRef(false)
  const isAbout = (selection: SceneSelection | null, id: string) =>
    selection?.type === 'agent' && selection.id === id

  const keep = useCallback((key: string, node: HTMLElement | null) => {
    if (node) {
      nodes.current.set(key, node)
      // React can let go of a node and take it again without drawing anything: it does in development.
      isUnmeasured.current = true
    } else {
      nodes.current.delete(key)
      sizes.current.delete(key)
      shown.current.delete(key)
    }
  }, [])

  const arrange = useRef(() => {})
  arrange.current = () => {
    if (isUnmeasured.current) measure(nodes.current, sizes.current)
    isUnmeasured.current = false
    const { pose } = stage.rig
    const boxes: TagBox[] = []
    const heads: Box[] = []
    const size = HEAD * pose.zoom
    const [low, high] = [VIEW_ANGLES.isometric.elevation, VIEW_ANGLES.top.elevation]
    const lift = (BEHIND_HEAD * pose.zoom * (pose.elevation - low)) / (high - low)
    for (const actor of size < SMALLEST_HEAD ? [] : crowd.actors.values()) {
      const { x: left, y: top } = project(pose, stage.size, { ...actor, y: topOf(actor) })
      heads.push({ left: left - size / 2, top, w: size, h: size })
    }
    for (const agent of agents) {
      const key = `agent:${agent.agentId}`
      const actor = crowd.actors.get(key)
      const all = sizes.current.get(key)?.sizes
      if (!actor || !all) {
        hide(key, nodes.current, shown.current)
        continue
      }
      const { x, z } = actor
      const isChosen = isAbout(selected, agent.agentId) || isAbout(hovered, agent.agentId)
      const status = statusOf(agent).key
      const voice = voiceOf(status, { closeness: stage.closeness, isChosen })
      const head = project(pose, stage.size, { x, y: topOf(actor) + OVER_HEAD, z })
      boxes.push({
        id: key,
        x: head.x,
        y: head.y - lift,
        rank: isChosen ? -1 : RANK[status] + (actor.way ? 0.5 : 0),
        sizes: all.slice(all.findIndex(({ name }) => name === voice)),
      })
    }
    for (const { key, at } of names) {
      const point = at()
      const all = sizes.current.get(key)?.sizes
      if (point && all) {
        boxes.push({ id: key, ...project(pose, stage.size, point), rank: -2, sizes: all })
      } else hide(key, nodes.current, shown.current)
    }
    for (const place of placeTags(boxes, stage.size, heads)) {
      if (place.isHidden) hide(place.id, nodes.current, shown.current)
      else show(place, nodes.current, shown.current)
    }
  }

  // Bubbles are measured once for each thing they say, and almost never in the middle of a frame.
  useLayoutEffect(() => {
    isUnmeasured.current = true
    arrange.current()
  }, [agents, names])
  // The first time, the typeface may still be on its way.
  useEffect(() => {
    let isHere = true
    document.fonts.ready.then(() => {
      if (!isHere) return
      sizes.current.clear()
      isUnmeasured.current = true
      arrange.current()
    })
    return () => {
      isHere = false
    }
  }, [])
  useEffect(() => arrange.current(), [selected, hovered])
  useEffect(() => {
    const draw = () => arrange.current()
    stage.onDraw.add(draw)
    return () => void stage.onDraw.delete(draw)
  }, [stage])

  /** With the keyboard one can reach an agent that is not in the picture: then the camera goes. */
  const reach = useCallback(
    (selection: SceneSelection) => {
      onHover(selection)
      const actor = crowd.actors.get(`agent:${selection.id}`)
      const node = nodes.current.get(`agent:${selection.id}`)
      if (actor && node && 'isAway' in node.dataset) stage.goTo(actor.goal, FOCUS_METERS)
    },
    [stage, crowd, onHover],
  )

  return (
    <div className="office-tags">
      {agents.map((agent) => (
        <AgentTag
          key={agent.agentId}
          agent={agent}
          theme={theme}
          isSelected={isAbout(selected, agent.agentId)}
          keep={keep}
          onHover={onHover}
          onFocus={reach}
          onSelect={onSelect}
        />
      ))}
      {names.map(({ key, title, detail }) => (
        <Name key={key} id={key} title={title} detail={detail} keep={keep} />
      ))}
    </div>
  )
}

type Keep = (key: string, node: HTMLElement | null) => void

/** The same function while the tag lives: with a new one, React would let go of it in every render. */
const useHold = (keep: Keep, key: string) =>
  useCallback((node: HTMLElement | null) => keep(key, node), [keep, key])

function Name({
  id,
  title,
  detail,
  keep,
}: Omit<NameTag, 'key' | 'at'> & { id: string; keep: Keep }) {
  return (
    <div ref={useHold(keep, id)} className="office-tag office-name">
      {title}
      {detail && <i>{detail}</i>}
    </div>
  )
}

interface Measured {
  /** What it said when it was measured. */
  text: string
  sizes: TagBox['sizes']
}

const ALL_SIZES = ['full', 'label', 'icon'] as const

/** All of them at once for each size: asking one by one would lay out the page every time. */
function measure(nodes: ReadonlyMap<string, HTMLElement>, known: Map<string, Measured>) {
  const news = [...nodes].flatMap(([key, node]) => {
    const text = `${node.dataset.state} ${node.textContent} ${node.childElementCount}`
    if (known.get(key)?.text === text) return []
    const isName = key.startsWith('name:')
    return [
      { key, node, text, isName, kept: node.dataset.size, sizes: [] as TagBox['sizes'][number][] },
    ]
  })
  for (const name of ALL_SIZES) {
    const those = news.filter(({ isName }) => !isName || name === 'full')
    for (const { node, isName } of those) if (!isName) node.dataset.size = name
    for (const { node, sizes } of those)
      sizes.push({ name, w: node.offsetWidth, h: node.offsetHeight })
  }
  for (const { key, node, text, isName, kept, sizes } of news) {
    if (!isName) node.dataset.size = kept ?? 'label'
    known.set(key, { text, sizes })
  }
}

/** What each bubble has on right now. */
type Shown = Record<'opacity' | 'size' | 'layer' | 'transform' | 'stem' | 'tail', string>

/** It is still read aloud, so it does not disappear: it only stops being seen and pressed. */
function hide(id: string, nodes: Map<string, HTMLElement>, shown: Map<string, Shown>) {
  const node = nodes.get(id)
  if (!node || shown.get(id)?.opacity === '0') return
  node.dataset.isAway = ''
  node.style.opacity = '0'
  node.style.pointerEvents = 'none'
  shown.set(id, { opacity: '0', size: '', layer: '', transform: '', stem: '', tail: '' })
}

/** Only what changes is written: with thirty of them walking, the browser notices. */
function show(place: TagPlace, nodes: Map<string, HTMLElement>, shown: Map<string, Shown>) {
  const { id, left, top, w, size, stem, tail, layer } = place
  const node = nodes.get(id)
  if (!node) return
  const before = shown.get(id)
  const now: Shown = {
    opacity: '1',
    size,
    layer: `${layer}`,
    // Whole pixels, or the letters get blurred.
    transform: `translate(${Math.round(left)}px, ${Math.round(top)}px)`,
    stem: `${Math.max(0, Math.round(stem))}px`,
    tail: `${Math.round(Math.min(w - 1, tail))}px`,
  }
  shown.set(id, now)
  if (before?.opacity !== now.opacity) {
    delete node.dataset.isAway
    node.style.opacity = now.opacity
    node.style.pointerEvents = ''
  }
  if (before?.size !== now.size && !id.startsWith('name:')) node.dataset.size = now.size
  if (before?.layer !== now.layer) node.style.zIndex = now.layer
  if (before?.transform !== now.transform) node.style.transform = now.transform
  if (before?.stem !== now.stem) node.style.setProperty('--office-stem', now.stem)
  if (before?.tail !== now.tail) node.style.setProperty('--office-tail', now.tail)
}

const CLOCK =
  'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2.4a6.6 6.6 0 1 1 0 13.2 6.6 6.6 0 0 1 0-13.2ZM10.9 7.5v5.2l3.9 2.6 1.2-1.8-2.9-1.9V7.500Z'

const AgentTag = memo(function AgentTag({
  agent,
  theme,
  isSelected,
  keep,
  onHover,
  onFocus,
  onSelect,
}: {
  agent: AgentLive
  theme: 'light' | 'dark'
  isSelected: boolean
  keep: Keep
  onHover: (selection: SceneSelection | null) => void
  onFocus: (selection: SceneSelection) => void
  onSelect: ((selection: SceneSelection) => void) | undefined
}) {
  const { agentId, name, detail, slow, halted } = agent
  const status = statusOf(agent)
  const self: SceneSelection = { type: 'agent', id: agentId }
  const bubble = {
    ref: useHold(keep, `agent:${agentId}`),
    className: 'office-tag',
    'data-state': status.key,
    'data-waits': isWaiting(status.key) || undefined,
    'data-quiet': isQuiet(status.key) || undefined,
    'data-selected': isSelected || undefined,
    style: { '--office-state': status[theme] } as React.CSSProperties,
    'aria-label': [`${name}: ${status.label.toLowerCase()}`, detail].filter(Boolean).join('. '),
    onPointerEnter: () => onHover(self),
    onPointerLeave: () => onHover(null),
  }
  const says = (
    <>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={status.icon} fillRule="evenodd" />
      </svg>
      <b>{name}</b>
      <span>{status.label}</span>
      {slow && !halted && (
        <svg className="office-clock" viewBox="0 0 24 24" aria-hidden="true">
          <path d={CLOCK} fillRule="evenodd" />
        </svg>
      )}
      {detail && <i>{detail}</i>}
    </>
  )
  if (!onSelect) {
    return (
      <div {...bubble} role="img">
        {says}
      </div>
    )
  }
  return (
    <button
      {...bubble}
      type="button"
      aria-pressed={isSelected}
      onFocus={() => onFocus(self)}
      onBlur={() => onHover(null)}
      onClick={() => onSelect(self)}
    >
      {says}
    </button>
  )
})
