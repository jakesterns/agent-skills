/**
 * Marketplace search webview entry point.
 *
 * Mounts the React App into the #root element of the webview HTML scaffold.
 * The shared theme.css is imported here so esbuild emits a sibling .css file
 * that the BasePanel HTML template links via <link rel="stylesheet">.
 */

import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import '../../shared/theme.css';
import './styles.css';

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(<App />);
}
