import type { ContactChannel, Schedule } from '@office/contracts/api'

/** It is written by hand, and it is the only text of a record that nobody checks for anything else. */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('es', { timeZone: name })
    return true
  } catch {
    return false
  }
}

const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const list = new Intl.ListFormat('es')

/** «de lunes a jueves, de 09:00 a 14:00 y de 16:00 a 18:00; viernes, de 09:00 a 15:00 (Europe/Madrid)». */
export function scheduleInWords(schedule: Schedule | null): string | null {
  if (!schedule || schedule.days.length === 0) return null
  const groups: { first: number; last: number; hours: string }[] = []
  for (const [index] of DAYS.entries()) {
    const day = index + 1
    const stretches = schedule.days
      .filter((one) => one.day === day)
      .toSorted((one, other) => one.from.localeCompare(other.from))
    if (stretches.length === 0) continue
    const hours = list.format(stretches.map(({ from, to }) => `de ${from} a ${to}`))
    const previous = groups.at(-1)
    if (previous?.last === day - 1 && previous.hours === hours) previous.last = day
    else groups.push({ first: day, last: day, hours })
  }
  const said = groups.map(({ first, last, hours }) => `${daysFrom(first, last)}, ${hours}`)
  return `${said.join('; ')} (${schedule.timezone})`
}

function daysFrom(first: number, last: number) {
  const names = DAYS.slice(first - 1, last)
  return names.length > 2 ? `de ${names[0]} a ${names.at(-1)}` : names.join(' y ')
}

const CHANNELS: Record<ContactChannel['kind'], string> = {
  office: 'en la oficina',
  mail: 'correo',
  phone: 'teléfono',
  chat: 'chat',
}
export const channelInWords = (channel: ContactChannel | null): string | null =>
  channel && [CHANNELS[channel.kind], channel.value].filter(Boolean).join(': ')
