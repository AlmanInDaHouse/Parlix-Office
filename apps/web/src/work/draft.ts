import { create } from 'zustand'

/**
 * What somebody is writing to the orchestrator. It is the same in the office and in the list of tasks, so going
 * from one to another in the middle of a sentence does not lose it. It lives as long as the page, and is not kept.
 */
export const useDraft = create<{ text: string }>(() => ({ text: '' }))
