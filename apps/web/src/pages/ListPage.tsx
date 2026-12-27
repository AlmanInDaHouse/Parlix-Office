import { PageTitle } from '../frame/PageTitle.tsx'
import { Pending } from '../ui/index.ts'

export default function ListPage() {
  return (
    <div className="max-w-xl space-y-6 p-6 lg:p-10">
      <PageTitle>Lista</PageTitle>
      <Pending phase={1}>Los agentes, las personas y las salas, sin tener que usar el 3D.</Pending>
    </div>
  )
}
