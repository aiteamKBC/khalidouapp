// Client-side visual review harness only. Generated source remains under src/.
// This does not run Lovable's server or any Khaliduo production API.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createHashHistory } from '@tanstack/react-router';
import { getRouter } from './src/router';
import './src/styles.css';

const router = getRouter();
// A hosted preview is mounted below the live app. Fragment navigation keeps all
// preview routes inside that static directory, including reloads and deep links.
if (import.meta.env.BASE_URL !== '/') {
  router.update({ context: router.options.context, history: createHashHistory() });
}
// The builder's Start shell owns <html>/<body>; this client harness already has them.
// The locally installed Router version does not expose Start's shell extension in
// its public options type. Only this review harness clears that optional extension.
const shellOptions = router.routeTree.options as typeof router.routeTree.options & { shellComponent?: unknown };
shellOptions.shellComponent = undefined;
const container = document.getElementById('root');
if (!container) throw new Error('Preview root is missing');
createRoot(container).render(<RouterProvider router={router} />);
