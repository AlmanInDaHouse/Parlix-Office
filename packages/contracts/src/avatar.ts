import * as z from 'zod'
import { HexColor } from './common.ts'

/**
 * A stylised figure, never a likeness: it is picked from a short list and there is no way to
 * derive it from a photo (section 9 of the brief).
 */
export const Avatar = z.strictObject({
  build: z.enum(['slim', 'regular', 'broad']),
  skin: z.enum(['tone-1', 'tone-2', 'tone-3', 'tone-4', 'tone-5', 'tone-6']),
  hair: z.enum(['none', 'buzz', 'short', 'bob', 'long', 'bun', 'curly']),
  hairColor: HexColor,
  top: z.enum(['tshirt', 'shirt', 'sweater', 'blazer']),
  topColor: HexColor,
  bottomColor: HexColor,
  glasses: z.boolean(),
})
export type Avatar = z.infer<typeof Avatar>

export const DEFAULT_AVATAR: Avatar = {
  build: 'regular',
  skin: 'tone-3',
  hair: 'short',
  hairColor: '#3a2a20',
  top: 'shirt',
  topColor: '#5b7c99',
  bottomColor: '#2f3640',
  glasses: false,
}
