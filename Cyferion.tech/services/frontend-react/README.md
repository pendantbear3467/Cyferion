# Cyferion frontend

React application for member accounts, account settings, community text chat, and contact messages. Hosting, payments, social sign-in, video, storage, and Terra are not implemented.

Use Node 22.13 or newer on the supported Node 22 or Node 24+ lines. From this directory:

```sh
npm ci --ignore-scripts
npm run dev
```

The development server listens on port 3000. Start the API on port 5050 and the chat server on port 6789 using the repository's root setup instructions. Vite proxies all `/api/*` requests to the API (removing `/api`) and WebSockets at `/chat/ws` to chat. The API and chat Origin allowlists must include the exact browser origin, normally `http://localhost:3000`.

```sh
npm run lint
npm test
npm run build
```

The production build is written to `out/`. The root Dockerfile builds these assets into Nginx; production ingress must route `/api/` to the API and `/chat/ws` to the chat server. `vite preview` serves static assets only; it does not configure the application services.

API requests use same-origin `/api` and include cookies in development and production. A separate API can be selected before the app loads by setting both `window.CYFERION_USE_API = true` and `window.CYFERION_API_BASE` to an explicit origin/base path. Separate origins require corresponding API CORS/cookie configuration; same-origin ingress is the default.

Chat requires a current session and a fresh, short-lived ticket for each connection. The client requests the ticket from `/api/chat/ticket` with CSRF protection and connects to `/chat/ws` using `ws:` or `wss:` according to the page protocol. The shared member room keeps no saved history; the UI displays only the 200 most recent messages. Reconnecting requests another ticket.

Tests cover sign-in/signup navigation without reloads, protected chat, safe return paths, same-origin routing, rejected logout, and recovery from failed account requests.
