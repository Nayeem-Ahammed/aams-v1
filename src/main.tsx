import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './styles/globals.css';
import { initializeSeedData } from './data/store';

initializeSeedData();

createRoot(document.getElementById('root')!).render(<App />);
