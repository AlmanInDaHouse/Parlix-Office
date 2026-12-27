import { lazyPage } from '../frame/lazy-page.tsx'
import { PageTitle } from '../frame/PageTitle.tsx'
import { canSomewhere, useSession } from '../frame/session.ts'
import { Blank } from '../ui/index.ts'

const Editor = lazyPage(() => import('../office3d/EditorPage.tsx'), 'Abriendo el editor…')

/** The door of the editor: its name, and who can go in. What is inside belongs to office3d. */
export default function EditPage() {
  const canEdit = canSomewhere(useSession(), 'office.edit')
  return (
    <>
      <PageTitle isHidden>Editar planta</PageTitle>
      {canEdit ? (
        <Editor />
      ) : (
        <Blank title="No puedes cambiar la planta">
          Lo hacen quienes administran la oficina y quienes llevan un departamento.
        </Blank>
      )}
    </>
  )
}
