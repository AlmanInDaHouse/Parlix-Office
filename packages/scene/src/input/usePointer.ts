import { type RefObject, useEffect, useRef } from 'react'
import type { Stage } from '../stage.ts'
import { Gestures } from './gestures.ts'

interface Point {
  x: number
  y: number
}

const PAN = 70
const KEYS: Record<string, { dx?: number; dy?: number; factor?: number }> = {
  ArrowLeft: { dx: -PAN },
  ArrowRight: { dx: PAN },
  ArrowUp: { dy: -PAN },
  ArrowDown: { dy: PAN },
  '+': { factor: 1.3 },
  '=': { factor: 1.3 },
  '-': { factor: 1 / 1.3 },
}

/** Hand, wheel, fingers and keyboard over the model. They only move the camera or press. */
export function usePointer(
  element: RefObject<HTMLElement | null>,
  stage: Stage,
  on: { onPress: (at: Point) => void; onHover: (at: Point | null) => void; onLeave: () => void },
) {
  const handlers = useRef(on)
  handlers.current = on

  useEffect(() => {
    const node = element.current
    if (!node) return
    const place = (event: { clientX: number; clientY: number }): Point => {
      const { left, top } = node.getBoundingClientRect()
      return { x: event.clientX - left, y: event.clientY - top }
    }
    const gestures = new Gestures({
      onDrag: (dx, dy) => {
        node.style.cursor = 'grabbing'
        handlers.current.onHover(null)
        stage.drag(dx, dy)
      },
      onPinch: (at, factor) => stage.zoom(at, factor),
      onTap: (at) => handlers.current.onPress(at),
    })
    const listeners = {
      pointerdown: (event: PointerEvent) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return
        gestures.down(event.pointerId, event.pointerType, place(event))
      },
      pointermove: (event: PointerEvent) => {
        gestures.move(event.pointerId, place(event), event.buttons !== 0)
        // Once it is a drag it belongs to the model, also over a bubble or out of the window.
        if (!gestures.isDragging) node.style.cursor = ''
        else if (!node.hasPointerCapture(event.pointerId)) node.setPointerCapture(event.pointerId)
        // Bubbles say by themselves that somebody is pointing at them.
        const isModel = event.target instanceof HTMLCanvasElement
        if (isModel && event.pointerType === 'mouse' && event.buttons === 0) {
          handlers.current.onHover(place(event))
        }
      },
      pointerup: (event: PointerEvent) => {
        node.style.cursor = ''
        // A press on a bubble is for the bubble, which is a button and hears it by itself.
        if (event.target instanceof HTMLCanvasElement) gestures.up(event.pointerId)
        else gestures.cancel(event.pointerId)
      },
      pointercancel: (event: PointerEvent) => {
        node.style.cursor = ''
        gestures.cancel(event.pointerId)
      },
      pointerleave: () => handlers.current.onHover(null),
      wheel: (event: WheelEvent) => {
        event.preventDefault()
        const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
        const delta = Math.max(-240, Math.min(240, event.deltaY * lines))
        // Pinching a trackpad arrives as a wheel with control, in much smaller steps.
        stage.zoom(place(event), Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.0016)))
      },
      keydown: (event: KeyboardEvent) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        const change = KEYS[event.key]
        if (change) stage.nudge(change)
        else if (event.key === '0' || event.key === 'Home') stage.frame()
        else if (event.key === 'Escape') handlers.current.onLeave()
        else return
        event.preventDefault()
      },
    }
    for (const [name, listener] of Object.entries(listeners)) {
      node.addEventListener(name, listener as EventListener, { passive: false })
    }
    return () => {
      for (const [name, listener] of Object.entries(listeners)) {
        node.removeEventListener(name, listener as EventListener)
      }
    }
  }, [element, stage])
}
