/**
 * Find webview entry point. Mounts the React App into #root and pulls
 * in the shared theme + local styles. esbuild emits this as a single IIFE
 * loaded by FindWebview's HTML template.
 */

import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import '../../shared/theme.css';
import './styles.css';

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(<App />);
}
