/** A corner of the model on its mat. The same drawing as public/favicon.svg. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <path fill="#2f7a66" d="M16 13 30 21 16 29 2 21z" />
      <path fill="#dfe5e1" d="M2 21V11l14-8v10z" />
      <path fill="#b3c0b9" d="M30 21V11L16 3v10z" />
      <path fill="#e0a11b" d="m16 18 4 2.25v3L16 25.5l-4-2.25v-3z" />
    </svg>
  )
}

export function Brand() {
  return (
    <p className="lettering-title flex items-center gap-2">
      <Mark className="size-6" />
      Parlix Office
    </p>
  )
}
