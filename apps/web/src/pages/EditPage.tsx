import { lazy, Suspense } from 'react'
import { PageTitle } from '../frame/PageTitle.tsx'
import { canSomewhere, useSession } from '../frame/session.ts'
import { Blank, Loading } from '../ui/index.ts'

const Editor = lazy(() => import('../office3d/EditorPage.tsx'))

/** The door of the editor: its name, and who can go in. What is inside belongs to office3d. */
export default function EditPage() {
  const canEdit = canSomewhere(useSession(), 'office.edit')
  return (
    <>
      <PageTitle isHidden>Editar planta</PageTitle>
      {canEdit ? (
        <Suspense fallback={<Loading className="p-6">Abriendo el editor…</Loading>}>
          <Editor />
        </Suspense>
      ) : (
        <Blank title="No puedes cambiar la planta">
          Lo hacen quienes administran la oficina y quienes llevan un departamento.
        </Blank>
      )}
    </>
  )
}
