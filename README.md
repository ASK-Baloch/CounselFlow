# CounselFlow — Legal Intelligence Frontend

A polished frontend-only legal operations and AI contract review workspace built with **Next.js 15**, **React 19**, **TypeScript**, **Tailwind CSS**, **Zustand**, **TanStack Query**, and **PDF.js**.

## Included modules

- Professional login / registration experience
- Executive dashboard with review analytics and risk posture
- Document library with PDF upload + IndexedDB persistence
- Split-screen PDF Review Studio
- Grounded AI chat demo with clickable citations
- Risk audit scorecard and mitigation suggestions
- Extracted key terms panel
- Executive memo + local export
- Semantic contract comparison
- Matter management
- Client portfolio management
- Clause library with search and copy actions
- Tasks & approvals workflow
- Reports and downloadable demo exports
- Workspace settings

## Run locally

Prerequisites: Node.js 24 (see `.nvmrc`), [uv](https://docs.astral.sh/uv/) for the Python AI service, and [gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1 on your PATH (the pre-commit hook blocks commits that contain secrets).

```bash
npm install
npm run dev
```

This starts the web app on `http://localhost:3000`, the gateway on `http://localhost:5000/health`, and the AI service on `http://localhost:8000/health`.

`npm install` automatically copies the matching PDF.js worker into `apps/web/public/pdf-worker`, so the PDF viewer does not rely on an external CDN.

Quality checks (also run in CI):

```bash
npm run lint && npm run typecheck && npm run test && npm run build
npm run lint:ai && npm run test:ai
```

## Sign in and the demo account

Authentication is real: the gateway stores accounts in MongoDB (`counselflow_db`) and the web app calls it through its own `/api` proxy. Copy `apps/gateway/.env.example` to `apps/gateway/.env` and `apps/web/.env.example` to `apps/web/.env.local`, then fill in the values.

- **Register** at `/register`: full name, email, organization name and a password of 15–64 characters (the form shows each rule as you type). You then sign in at `/login`.
- After each sign-in you accept a short "not legal advice" notice before the dashboard.
- **Forgot password** emails a reset link. In development, emails are written to `apps/gateway/.dev-mail/` instead of being sent; open the newest file and follow the link.

To create a ready-made demo account, set a password (15–64 characters, not containing the email) and run the seed once:

```bash
# PowerShell: $env:SEED_DEMO_PASSWORD = '...'; npm run seed:demo
SEED_DEMO_PASSWORD='choose-a-long-passphrase' npm run seed:demo
```

This creates the admin `demo@counselflow.local` in the workspace "CounselFlow Demo". Running it again changes nothing. The password is never printed or stored in the repo.

## PDF uploads

Go to **Documents** and click **Add document**, or drag-and-drop a PDF. PDFs are stored locally in browser IndexedDB in this frontend-only version and are not uploaded to a server.

The built-in demo contract includes simulated AI answers, citations, risk findings, key terms and memo content. User-uploaded PDFs can be viewed and navigated; real AI/RAG analysis requires the backend SSE endpoint.

## Backend integration

Each app has its own `.env.example`. For the web app, `GATEWAY_URL` (in `apps/web/.env.local`) is the gateway that `/api/*` is proxied to. It is read at build time; without it every API call returns 503, which is what a Vercel preview shows until the gateway is deployed.

```env
GATEWAY_URL=http://localhost:5000
NEXT_PUBLIC_USE_MOCK_AI=true
```

Set `NEXT_PUBLIC_USE_MOCK_AI=false` after the streaming backend is available.

## Main architecture

npm workspaces monorepo:

- `apps/web` — Next.js 15 frontend
  - `src/app` — App Router pages and layouts
  - `src/features/document-viewer` — PDF.js viewer, zoom and citation jump
  - `src/features/grounded-chat` — streaming chat UI and SSE integration
  - `src/features/risk-audit`, `src/features/executive-summary` — review modules
  - `src/lib/localDocuments.ts` — browser-only PDF persistence
  - `src/lib/mockData.ts` — frontend demo workspace data
- `apps/gateway` — Express + TypeScript API gateway: health, authentication, workspaces and roles (see `docs/openapi.yaml`)
- `services/ai` — FastAPI AI service, Python 3.11 via uv (currently `/health` only)
- `packages/shared` — shared Zod schemas and types
- `docs/adr` — architecture decision records

## Important

Sign-in, workspaces and roles are real. Documents, AI answers and the other dashboard data are still simulated until later phases. Legal analysis shown for the built-in demo document is illustrative and should not be treated as legal advice.
