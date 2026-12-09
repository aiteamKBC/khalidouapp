// Client-side visual review harness only. Generated source remains under src/.
// This does not run Lovable's server or any Khaliduo production API.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { getRouter } from './src/router';
import './src/styles.css';

const router = getRouter();
// The builder's Start shell owns <html>/<body>; this client harness already has them.
router.routeTree.options.shellComponent = undefined;
const container = document.getElementById('root');
if (!container) throw new Error('Preview root is missing');
createRoot(container).render(<RouterProvider router={router} />);
