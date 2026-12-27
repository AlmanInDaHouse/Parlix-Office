import { lazy, Suspense } from 'react'

// The lab brings the sample company with it, and that one is never part of the product.
const Lab = import.meta.env.DEV ? lazy(() => import('./Lab.tsx')) : null

export default function LabPage() {
  if (!Lab) return <p className="p-6 text-soft">El laboratorio solo existe en desarrollo.</p>
  return (
    <Suspense fallback={<p className="p-6 text-soft">Montando el laboratorio…</p>}>
      <Lab />
    </Suspense>
  )
}
