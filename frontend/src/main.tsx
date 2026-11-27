import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

// sem StrictMode de propósito: o efeito de boot abriria dois WebSockets em dev
createRoot(document.getElementById('root')!).render(<App />);
