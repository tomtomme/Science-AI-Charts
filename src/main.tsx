import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import './index.css';

const rootLang: 'de' | 'en' =
  typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('de')
    ? 'de'
    : 'en';

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary lang={rootLang} variant="root">
    <App />
  </AppErrorBoundary>
);
