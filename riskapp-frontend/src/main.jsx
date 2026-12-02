// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// main.jsx — the browser entry point. index.html loads this file; it pulls in
// the global stylesheet (every colour and font token lives there) and mounts
// <App> into the <div id="root"> of index.html. Nothing else starts here: auth,
// help text and routing are all set up inside App.jsx.
//
// StrictMode is a development-only check. In `npm run dev` React deliberately
// runs each component's effects twice on mount, so a page that fetches on load
// makes its first request twice in the dev server's network tab. That is
// expected and does not happen in a production build.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
