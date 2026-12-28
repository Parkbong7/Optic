import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App, preloadScreens } from './App';
import { startInstallSupport } from './lib/install';

startInstallSupport();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (document.readyState === 'complete') preloadScreens();
else window.addEventListener('load', preloadScreens, { once: true });
