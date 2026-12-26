import type { Role } from '@office/contracts/api'
import { composeMail } from '../../outbox/index.ts'

const AS_ROLE: Record<Exclude<Role, 'owner'>, string> = {
  admin: 'para administrarla',
  manager: 'como responsable de departamento',
  employee: 'como parte del equipo',
  auditor: 'para consultar sus registros',
}
const day = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'long',
  timeZone: 'Europe/Madrid',
})

export interface InvitationMail {
  to: string
  company: string
  inviter: { name: string; email: string }
  role: Exclude<Role, 'owner'>
  expiresAt: Date
  url: string
}

/** It says who invites with their address too: a name alone could be anybody's. */
export const invitationMail = ({ to, company, inviter, role, expiresAt, url }: InvitationMail) =>
  composeMail({
    to,
    subject: `${inviter.name} te invita a la oficina de ${company}`,
    paragraphs: [
      'Hola:',
      `${inviter.name} (${inviter.email}) te invita a entrar en la oficina de ${company} en Parlix Office, ${AS_ROLE[role]}.`,
      `Entra o crea una cuenta con este mismo correo, ${to}. La invitación vale hasta el ${day.format(expiresAt)}.`,
    ],
    action: { label: 'Ver la invitación', url },
    closing: 'Si no conoces a quien te invita, no hagas nada.',
  })
