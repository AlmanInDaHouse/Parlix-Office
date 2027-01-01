import type { Approval } from '@office/contracts/api'
import type { ApiCallError } from '../api/client.ts'
import { draftsOf } from '../drafts.ts'

export type Act = 'approve' | 'reject' | 'revise'

/** What somebody is making up their mind about, half way. */
export interface Deciding {
  /** What they had in front when they started: what they write is about that, whatever comes later. */
  from: Approval | null
  /** The text of the mail as they would have it. Null while nobody is changing it. */
  text: string | null
  isRejecting: boolean
  /** Why not. */
  note: string
  /** What is on its way. Until it comes back nobody knows whose the decision is that it has now. */
  sending: Act | null
  failure: { act: Act; error: ApiCallError } | null
}

/** By approval. */
export const {
  useAll: useDecidings,
  useOne: useDeciding,
  keep: keepDeciding,
  drop: dropDeciding,
} = draftsOf<Deciding>({
  from: null,
  text: null,
  isRejecting: false,
  note: '',
  sending: null,
  failure: null,
})
