import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { loadLocalIndex } from './lib/catalog';
import './styles/app.css';

// learn early which IKEA files this site serves itself
loadLocalIndex();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
