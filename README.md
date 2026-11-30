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

## Demo login

| Email                  | Password           |
| ---------------------- | ------------------ |
| `demo@counselflow.app` | `CounselFlow@2026` |

The login page also has a **Use demo** button that fills these in. Authentication is simulated client-side.

## PDF uploads

Go to **Documents** and click **Add document**, or drag-and-drop a PDF. PDFs are stored locally in browser IndexedDB in this frontend-only version and are not uploaded to a server.

The built-in demo contract includes simulated AI answers, citations, risk findings, key terms and memo content. User-uploaded PDFs can be viewed and navigated; real AI/RAG analysis requires the backend SSE endpoint.

## Backend integration

Each app has its own `.env.example`. For the web app, copy `apps/web/.env.example` to `apps/web/.env.local` when connecting services:

```env
NEXT_PUBLIC_GATEWAY_URL=http://localhost:5000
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
- `apps/gateway` — Express + TypeScript API gateway (currently `/health` only)
- `services/ai` — FastAPI AI service, Python 3.11 via uv (currently `/health` only)
- `packages/shared` — shared Zod schemas and types
- `docs/adr` — architecture decision records

## Important

The web app still uses simulated data and AI answers; the gateway and AI service are skeletons. Legal analysis shown for the built-in demo document is illustrative and should not be treated as legal advice.
