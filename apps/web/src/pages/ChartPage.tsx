import { PageTitle } from '../frame/PageTitle.tsx'
import { Pending } from '../ui/index.ts'

export default function ChartPage() {
  return (
    <div className="max-w-xl space-y-6 p-6 lg:p-10">
      <PageTitle>Organigrama</PageTitle>
      <Pending phase={1}>Cada departamento, con quien lo lleva, su gente y sus agentes.</Pending>
    </div>
  )
}
