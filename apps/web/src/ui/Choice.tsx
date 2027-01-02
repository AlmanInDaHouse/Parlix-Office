import { type ReactNode, useId } from 'react'
import { cx } from './cx.ts'
import { WHOLE_ROW } from './Field.tsx'

export interface ChoiceOption<Value extends string> {
  value: Value
  label: string
  /** With one of these, the answers go one under the other and each one has its explanation. */
  hint?: ReactNode
}

export interface ChoiceProps<Value extends string> {
  /** What is being asked. */
  label: string
  options: readonly ChoiceOption<Value>[]
  value: Value
  onChange: (value: Value) => void
  /** When it is plain what the answers are about. The question is still read aloud. */
  hidesLabel?: boolean
  /** When it is a question that somebody asks, and not the name of a setting. */
  isQuestion?: boolean
  /** What is wrong and how to put it right. */
  error?: string | null | undefined
  className?: string
}

/** One of a few, all of them in sight. From five on, it is better a `SelectField`. */
export function Choice<Value extends string>({
  label,
  options,
  value,
  onChange,
  hidesLabel = false,
  isQuestion = false,
  error,
  className,
}: ChoiceProps<Value>) {
  const id = useId()
  const isList = isQuestion || options.some(({ hint }) => hint != null)
  const radio = (option: Value) => ({
    type: 'radio',
    id: `${id}-${option}`,
    name: id,
    value: option,
    checked: option === value,
    onChange: () => onChange(option),
  })
  return (
    <fieldset
      className={cx('min-w-0', isQuestion && '@container', className)}
      aria-describedby={error ? `${id}-error` : undefined}
    >
      {/* Floating, it is inside of the box like everything else, and not on top of its edge. */}
      <legend
        className={
          hidesLabel
            ? 'sr-only'
            : cx(
                'float-left w-full',
                isQuestion ? 'mb-3 font-[560] text-lg' : 'lettering-label mb-1 text-sm text-soft',
              )
        }
      >
        {label}
      </legend>
      {isList ? (
        <div
          className={cx(
            'clear-both border-line border-t',
            // Somebody's question may come with many answers: with room for it, all of them in sight.
            isQuestion && '@2xl:grid @2xl:grid-cols-2 @2xl:gap-x-8',
          )}
        >
          {options.map((option) => (
            <div key={option.value} className="relative flex gap-3 border-line border-b py-3">
              <input
                {...radio(option.value)}
                aria-describedby={option.hint != null ? `${id}-${option.value}-hint` : undefined}
                className="relative z-1 mt-0.5 size-4.5 shrink-0 accent-mat"
              />
              <div>
                <label htmlFor={`${id}-${option.value}`} className={cx('font-[560]', WHOLE_ROW)}>
                  {option.label}
                </label>
                {option.hint != null && (
                  <p id={`${id}-${option.value}-hint`} className="text-sm text-soft">
                    {option.hint}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="ruled clear-both flex flex-wrap rounded-sheet border border-rule">
          {options.map((option) => (
            <div
              key={option.value}
              className="relative flex min-h-control flex-1 items-center justify-center whitespace-nowrap px-3 py-1 transition-colors duration-150 has-checked:bg-mat has-checked:text-on-mat has-focus-visible:z-10 has-focus-visible:outline-2 has-focus-visible:outline-mat has-focus-visible:outline-offset-2 forced-colors:has-checked:outline-2"
            >
              {/* On top of its words and as big as the cell: a finger, or a reader, finds all of it. */}
              <input
                {...radio(option.value)}
                className="absolute inset-0 cursor-pointer appearance-none outline-none"
              />
              <label htmlFor={`${id}-${option.value}`}>{option.label}</label>
            </div>
          ))}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-2 text-pencil text-sm">
          {error}
        </p>
      )}
    </fieldset>
  )
}
