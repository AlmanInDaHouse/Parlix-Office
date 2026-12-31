import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { followOtherWindows } from './api/account.ts'
import { createQueryClient } from './api/queries.ts'
import { router } from './router.tsx'
import { keepKeyboard } from './ui/keyboard.ts'
import './styles.css'

followOtherWindows()
keepKeyboard()
const queryClient = createQueryClient()
const container = document.getElementById('root')
if (!container) throw new Error('Falta #root en index.html')

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
