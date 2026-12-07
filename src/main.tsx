import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { TooltipProvider } from './components/ui/tooltip'
import { UnitsProvider } from './lib/units'
import './styles.css'
import './theme.css'

// Follow the system appearance. The `dark` class drives the shadcn/Tailwind variants.
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)')
const applyAppearance = () => document.documentElement.classList.toggle('dark', prefersDark.matches)
applyAppearance()
prefersDark.addEventListener('change', applyAppearance)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delayDuration={350}>
      <UnitsProvider>
        <App />
      </UnitsProvider>
    </TooltipProvider>
  </StrictMode>,
)
