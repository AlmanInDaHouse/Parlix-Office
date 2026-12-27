import { type ComponentProps, type ReactNode, useId } from 'react'
import { cx } from './cx.ts'
import { Icon } from './Icon.tsx'

interface FieldText {
  label: string
  /** What helps to fill it in. It is read before getting it wrong, so it goes above. */
  hint?: ReactNode
  /** What is wrong and how to put it right. While there is one, the field is marked. */
  error?: string | null | undefined
  isOptional?: boolean
  /** Only to place it: a margin, or how many columns it takes. */
  className?: string
}

/** The box to write in: the thick line is the one of the paper forms, and it is what makes it visible. */
const BOX =
  'w-full rounded-sheet border border-line border-b-rule bg-card pointer-coarse:text-[1rem] placeholder:text-soft hover:border-rule disabled:border-dashed disabled:text-soft aria-invalid:border-pencil aria-invalid:shadow-[inset_0_-2px_0_var(--color-pencil)]'

/** Joins to a field everything that has to be read with it. */
function useField({ hint, error, id }: Pick<FieldText, 'hint' | 'error'> & { id?: string }) {
  const own = useId()
  const field = id ?? own
  const [hintId, errorId, unitId] = [`${field}-hint`, `${field}-error`, `${field}-unit`]
  const about = (unit?: string) =>
    cx(hint != null && hintId, unit && unitId, error && errorId) || undefined
  return {
    ids: { field, hintId, errorId, unitId },
    control: (unit?: string) => ({
      id: field,
      'aria-describedby': about(unit),
      'aria-invalid': error ? true : undefined,
    }),
  }
}

function Frame({
  ids,
  label,
  hint,
  error,
  isOptional,
  className,
  children,
}: FieldText & { ids: ReturnType<typeof useField>['ids']; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={ids.field} className="lettering-label block text-sm text-soft">
        {label}
        {isOptional && ' (opcional)'}
      </label>
      {hint != null && (
        <p id={ids.hintId} className="text-sm text-soft">
          {hint}
        </p>
      )}
      <div className="relative mt-1">{children}</div>
      {error && (
        <p id={ids.errorId} className="mt-1 text-pencil text-sm">
          {error}
        </p>
      )}
    </div>
  )
}

type InputType =
  'text' | 'search' | 'email' | 'password' | 'url' | 'tel' | 'number' | 'time' | 'date'

export interface TextFieldProps extends FieldText, Omit<ComponentProps<'input'>, 'type'> {
  type?: InputType
  /** In what it is measured, inside the box: «m», «m²», «$». */
  unit?: string
}

export function TextField(props: TextFieldProps) {
  const { label, hint, error, isOptional, className, unit, ...input } = props
  const { ids, control } = useField(props)
  return (
    <Frame {...{ ids, label, hint, error, isOptional, className }}>
      <input
        {...input}
        {...control(unit)}
        className={cx(BOX, 'h-control px-3', unit && 'pr-10 tabular-nums')}
      />
      {unit && (
        <span
          id={ids.unitId}
          className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-soft"
        >
          {unit}
        </span>
      )}
    </Frame>
  )
}

export interface TextAreaProps extends FieldText, ComponentProps<'textarea'> {}

/** For what does not fit in a line. It grows with what is written. */
export function TextArea(props: TextAreaProps) {
  const { label, hint, error, isOptional, className, ...input } = props
  const { ids, control } = useField(props)
  return (
    <Frame {...{ ids, label, hint, error, isOptional, className }}>
      <textarea
        rows={3}
        {...input}
        {...control()}
        className={cx(BOX, 'field-sizing-content block min-h-20 px-3 py-2')}
      />
    </Frame>
  )
}

export interface SelectFieldProps extends FieldText, ComponentProps<'select'> {}

/** The list of the browser, with `<option>` inside: each phone and each reader already knows it. */
export function SelectField(props: SelectFieldProps) {
  const { label, hint, error, isOptional, className, children, ...select } = props
  const { ids, control } = useField(props)
  return (
    <Frame {...{ ids, label, hint, error, isOptional, className }}>
      <select
        {...select}
        {...control()}
        className={cx(BOX, 'h-control appearance-none truncate pr-10 pl-3')}
      >
        {children}
      </select>
      <Icon name="down" className="pointer-events-none absolute inset-y-0 right-3 my-auto" />
    </Frame>
  )
}

export interface CheckProps extends Omit<ComponentProps<'input'>, 'type'> {
  label: ReactNode
  hint?: ReactNode
}

export function Check({ label, hint, className, id, ...input }: CheckProps) {
  const own = useId()
  const field = id ?? own
  return (
    <div className={cx('flex gap-3 has-disabled:text-soft', className)}>
      <input
        {...input}
        id={field}
        type="checkbox"
        aria-describedby={hint != null ? `${field}-hint` : undefined}
        className="mt-0.5 size-4.5 shrink-0 accent-mat"
      />
      <div>
        <label htmlFor={field}>{label}</label>
        {hint != null && (
          <p id={`${field}-hint`} className="text-sm text-soft">
            {hint}
          </p>
        )}
      </div>
    </div>
  )
}
