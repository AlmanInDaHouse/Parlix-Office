import type { Session } from '@office/contracts/api'
import { currentCompany, workIn } from './company.ts'

/**
 * Whoever is signed in is signed in for the whole browser, not for one window. When it changes in one
 * of them the others start again: they would go on showing a name and acting with another.
 */
let channel: BroadcastChannel | null = null

export function followOtherWindows(): () => void {
  channel = new BroadcastChannel('parlix-account')
  channel.onmessage = startAgain
  return () => {
    channel?.close()
    channel = null
  }
}

/** This window does not hear itself: it goes on to wherever it was going. */
export const tellOtherWindows = () => channel?.postMessage(null)

let person: string | null = null

/** What the server says about who is looking. The first time, it says which company this page is for. */
export function meet({ user, organization }: Session) {
  // A window that was asleep did not hear the others.
  if (person !== null && person !== user.id) return startAgain()
  person = user.id
  if (!currentCompany()) workIn(organization?.id ?? null)
}

/** Nothing of what is on screen, or in memory, goes on from here. */
export const startAgain = () => window.location.assign('/')
