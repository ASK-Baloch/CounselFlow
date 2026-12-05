# CounselFlow — Legal Intelligence Frontend

A polished frontend-only legal operations and AI contract review workspace built with **Next.js 15**, **React 19**, **TypeScript**, **Tailwind CSS**, **Zustand**, **TanStack Query**, and **PDF.js**.

## Included modules

- Professional login / registration experience
- Executive dashboard with review analytics and risk posture
- Document library: upload to private storage, processing status, sorting, delete and retry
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
npm run setup:ai   # once: fetches and verifies the tokenizer file the AI service needs
npm run dev
```

This starts the web app on `http://localhost:3000`, the gateway on `http://localhost:5000/health`, the job worker, and the AI service on `http://localhost:8000/health`.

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

Go to **Documents** and drop a PDF (up to 50 MB) on the upload area. The browser sends it straight to a private Cloudflare R2 bucket through a short-lived signed URL; the gateway then checks the stored file (size and `%PDF-` signature) and queues processing. The job worker (`npm run worker`) hands it to the AI service, which extracts and cleans the text, splits it into ~512-token chunks, embeds them and stores the vectors in the workspace's Pinecone namespace. The library shows each stage (Uploaded → Extracting → Chunking → Embedding → Indexing → Ready, or Failed with a reason) and refreshes while anything is in progress. Deleting a document removes its vectors, file and record.

Needs the R2, Pinecone and AI-service settings in `apps/gateway/.env` and `services/ai/.env` (see the `.env.example` files), and the Pinecone index, created once with `npm run ai:index`.

The built-in sample contract (**Open sample contract**) still uses simulated AI answers, citations, risk findings, key terms and memo content until the grounded-review and risk phases.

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
  - `src/features/documents` — library, upload and the documents API client
  - `src/lib/mockData.ts` — frontend demo workspace data
- `apps/gateway` — Express + TypeScript API gateway: health, authentication, workspaces, roles and documents (see `docs/openapi.yaml`); the job worker (`src/worker.ts`) runs ingestion and deletion jobs from the MongoDB `jobs` collection
- `services/ai` — FastAPI AI service, Python 3.11 via uv: PDF extraction, cleaning, chunking, embedding and Pinecone indexing behind internal endpoints called by the worker
- `packages/shared` — shared Zod schemas and types
- `docs/adr` — architecture decision records

## Important

Sign-in, workspaces, roles and documents are real. AI answers and the other dashboard data are still simulated until later phases. Legal analysis shown for the built-in demo document is illustrative and should not be treated as legal advice.
