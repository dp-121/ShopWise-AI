# ShopWise AI

ShopWise AI project foundation with authentication, role-based authorization, Phase 3 product/order/complaint/dashboard foundations, Phase 4 invoice uploads, and the backend-only Phase 5 AI Gateway foundation. The frontend and backend are npm workspaces.

## Requirements

- Node.js 20.19+ or 22.12+ and npm
- MongoDB running locally, or a MongoDB URI supplied in `backend/.env`

## Configure the environment

From the project root in PowerShell:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

The backend template uses the local development URI `mongodb://127.0.0.1:27017/shopwise_ai` and allows the Vite origin at `http://localhost:5173`. Adjust `MONGODB_URI` if MongoDB uses authentication, a different port, or a hosted deployment. Before starting the backend, replace `JWT_SECRET` with a random value of at least 32 characters and keep it private. In PowerShell, generate one with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

`JWT_EXPIRES_IN` accepts a duration such as `15m`, `1h`, or `1d`. `BCRYPT_SALT_ROUNDS` must be between 10 and 15; the default is 12. Access tokens are held in frontend memory only, so refreshing the browser signs the user out. The logout endpoint is stateless and does not revoke a token already issued.

Invoice uploads are stored privately under `backend/uploads/invoices` by default. `INVOICE_MAX_FILE_SIZE_BYTES`, `INVOICE_MAX_EXTRACTED_TEXT_LENGTH`, and `INVOICE_MAX_PDF_PAGES` set upload/parser bounds; the PDF page cap applies to text extraction and does not limit loading the source PDF itself. `INVOICE_ALLOW_TEXT=false` keeps optional text/CSV uploads disabled by default. Ensure any configured upload directory is private and persistent if the deployment requires files to survive restarts; ByteXL Nimbus volume persistence must be verified before deployment.

### Local MongoDB on Windows

If MongoDB Community Server is installed as a Windows service, check and start it from an elevated PowerShell session if necessary:

```powershell
Get-Service MongoDB
Start-Service MongoDB
Test-NetConnection 127.0.0.1 -Port 27017
```

For a manual `mongod` installation instead of a service, start MongoDB with its configured data directory and keep that process running. MongoDB creates the `shopwise_ai` database and the Phase 3 business collections as the application first writes data.

## Run from the root

```powershell
npm install
npm run dev
```

The backend listens on port 5000 by default and Vite on port 5173. To run either independently:

```powershell
npm run dev:backend
npm run dev:frontend
```

The backend development command runs one direct Node.js process (without `node --watch`).
Restart it with Ctrl+C and `npm run dev:backend` after backend code changes. This avoids
leaving a watch supervisor waiting after an unrecoverable port conflict. If port 5000 is
already occupied, the backend reports the conflict and exits without terminating the
existing process or attempting a MongoDB connection. Inspect the listener before stopping
anything:

```powershell
Get-NetTCPConnection -LocalPort 5000 -State Listen |
  Select-Object LocalAddress, LocalPort, OwningProcess
Get-CimInstance Win32_Process -Filter "ProcessId=<OwningProcess>" |
  Select-Object ProcessId, CommandLine
```

`npm run dev` starts one backend and one frontend. Do not start `npm run dev:backend`
separately while `npm run dev` is already running.

Build the frontend and run the available checks:

```powershell
npm run build
npm run check
```

## Health endpoints

- `GET http://localhost:5000/api/v1/health` reports API liveness and the current MongoDB connection state. It remains a liveness response if MongoDB is unavailable.
- `GET http://localhost:5000/api/v1/ready` returns success only when MongoDB is connected; otherwise it returns HTTP 503.

The frontend health card calls both endpoints using `VITE_API_BASE_URL` from `frontend/.env`.

## Authentication

- `POST /api/v1/auth/register` creates a `CUSTOMER` account and returns a JWT.
- `POST /api/v1/auth/login` verifies credentials and returns a JWT.
- `GET /api/v1/auth/me` returns the current database-backed profile.
- `POST /api/v1/auth/logout` is stateless; the frontend removes its in-memory access token.

The public registration request cannot assign a role. To create an `ADMIN` or `SUPPORT_AGENT`, provide `BOOTSTRAP_NAME`, `BOOTSTRAP_EMAIL`, `BOOTSTRAP_PASSWORD`, and `BOOTSTRAP_ROLE` (`ADMIN` or `SUPPORT_AGENT`) through a secure process environment, then run:

```powershell
npm run create:privileged-user --workspace=backend
```

The bootstrap command rejects an existing email, stores only a bcrypt hash, and closes its database connection. Do not put credentials in source files or command history. Integration tests use only the isolated `shopwise_ai_phase2_test` database and require MongoDB to be running:

```powershell
npm run test --workspace=backend
```

## Phase 3 business foundations

The business foundation provides product catalog and stock management, customer-scoped orders, role-scoped complaints, dashboard summaries, append-only audit events, and private invoice upload/list/detail/association. Product, order, payment, complaint, and invoice statuses are documented in [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md). Order prices and totals are server-derived; tax is zero until a tax policy is approved. Orders reserve stock at creation and restore it when a `PENDING` or `CONFIRMED` order is cancelled. Invoice support stores uploaded files privately, extracts bounded PDF text metadata, and allows authorized order association; raw document download, OCR, AI extraction, and refunds are not implemented.

Customers may upload invoices without an order and later associate one of their own verified orders. ADMIN uploads require a customer ID. SUPPORT_AGENT uploads must reference an order assigned to that agent; support cannot browse unlinked invoices. Duplicate source files for the same customer are rejected.

The local MongoDB connection is standalone unless configured otherwise. Replica sets and sharded clusters support the transactional mutation-plus-audit path; standalone MongoDB uses conditional writes and compensation, which cannot guarantee crash-atomic inventory/order changes. If a standalone audit write fails after the business mutation, the API reports `AUDIT_WRITE_FAILED` and the mutation may already be committed. Check current state before retrying.

Customer complaint access is limited to that customer's records. SUPPORT_AGENT access is limited to assigned complaints and assigned orders; ADMIN access is broader. Staff-created complaints require an explicit customer, and any supplied order must belong to that customer.

## Phase 5 AI Gateway foundation

The backend includes native-`fetch` adapters for Gemini, Groq, and OpenRouter, route and price validation, bounded timeout/retry/fallback, strict smoke-test output validation, workflow/usage records, per-provider-attempt budget reservations, and admin-only read APIs. Only `GATEWAY_SMOKE_TEST` is executable. There is no public prompt endpoint and no complaint AI, invoice intelligence, refund AI, AI-driven business mutation, or route-editing API.

Provider credentials are optional backend environment variables: `AI_GEMINI_API_KEY`, `AI_GROQ_API_KEY`, and `AI_OPENROUTER_API_KEY`. No credential, model identifier, or provider price is preconfigured. Set `AI_ROUTES_JSON` only after verifying the selected provider model and current input/output prices; the JSON route must include a `GATEWAY_SMOKE_TEST` primary candidate, optional different-provider verifier, ordered fallbacks, a verification timestamp, and prices in currency minor units per million tokens. Database `aimodelroutes` records take precedence over the environment route. The recorded timestamp is operator supplied, not a live availability check.

Configure `AI_BUDGET_LIMIT_MINOR_UNITS`, optional `AI_BUDGET_WARNING_MINOR_UNITS`, `AI_BUDGET_CURRENCY`, and `AI_BUDGET_PERIOD` (`monthly` or `daily`, UTC). Every provider call, retry, verifier, or fallback has an independent reservation. Calls without configured credentials, verified route/pricing, or sufficient budget do not run. Provider-reported token counts are stored as reported; missing usage remains null and cost falls back to the bounded reservation estimate.

To run the optional real-provider smoke test after MongoDB and AI configuration are ready:

```powershell
npm run ai:smoke-test --workspace=backend
```

The command reports `NOT PERFORMED` when prerequisites are missing and does not make a provider request. Automated gateway tests use mocked provider calls and the isolated `shopwise_ai_phase2_test` database; they do not call paid providers.
