import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { EH_APP } from './nativo/plataforma';
import './styles/global.css';

// O service worker é registrado por /registerSW.js (vite-plugin-pwa, injectRegister: 'script'),
// sem script inline, para respeitar a CSP 'self'.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// App nativo: a splash não some sozinha (launchAutoHide: false); some depois do 1º render.
if (EH_APP) void import('./nativo/nativo').then((n) => n.iniciarApp());
