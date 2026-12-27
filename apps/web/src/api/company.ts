import { inOrganization } from '@office/contracts/api'

let current: string | null = null

/**
 * The company this page works in: every request says it. It is known once, when the page opens, and it
 * never changes. To work in another one the page starts again, so nothing that was asked for looking
 * at one company can end up in another, whatever other windows do.
 */
export const currentCompany = () => current

export function workIn(organizationId: string | null) {
  current = organizationId
}

/** The address of what does not answer in JSON: the live channel, the chat and the downloads. */
export const inThisCompany = (path: string) => inOrganization(path, current ?? '')
