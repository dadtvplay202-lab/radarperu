import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App';

const AdminPage = lazy(() => import('./components/AdminPage'));

const isAdminRoute = window.location.pathname.replace(/\/+$/, '') === '/admin';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isAdminRoute ? (
      <Suspense
        fallback={
          <div
            style={{
              minHeight: '100vh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#0f172a',
              color: '#e2e8f0',
              fontFamily: 'system-ui, sans-serif',
            }}
          >
            Cargando RadarControl…
          </div>
        }
      >
        <AdminPage />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>
);
