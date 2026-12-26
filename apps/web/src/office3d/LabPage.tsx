import { brisaNorteScene } from '@office/scene/lab'
import OfficeCanvas from './OfficeCanvas.tsx'

/** The scene on its own, with every piece and every state. */
export default function LabPage() {
  const params = new URLSearchParams(window.location.search)
  return (
    <div className="h-full">
      <OfficeCanvas
        {...brisaNorteScene}
        hour={Number(params.get('hora') ?? 11)}
        theme={params.get('tema') === 'oscuro' ? 'dark' : 'light'}
        view={params.get('vista') === 'planta' ? 'top' : 'isometric'}
      />
    </div>
  )
}
