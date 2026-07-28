import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { AnnouncerProvider, ErrorBoundary } from './ui'
import './index.css'

// Library and wantlist fetches are expensive (many rate-limited pages), so
// cache them hard and never refetch merely because a window regained focus.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 60,
      gcTime: 1000 * 60 * 60 * 4,
      refetchOnWindowFocus: false,
      retry: 1,
      // Stated rather than left to the default, because the error boundaries
      // depend on it: a failed fetch stays in-band and is rendered next to the
      // thing that failed, so only genuine render bugs reach a boundary.
      throwOnError: false,
    },
  },
})

const root = document.getElementById('root')
if (!root) throw new Error('#root not found in index.html')

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    {/* Outermost boundary: if even the providers fail, the window still says
        something rather than going blank. */}
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AnnouncerProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </AnnouncerProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)
