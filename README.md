# Dona API — Community Road Hazard & Traffic Signaling Platform

**Dona API** is the backend service powering **Dona**, a collaborative road-safety and real-time traffic signaling platform for Web and Mobile clients. Commuters report geolocated road incidents (accidents, traffic jams, police checkpoints, hazards, road closures), attach verified photo evidence, and collectively validate or resolve active alerts through a dynamic veracity engine.

---

## Architecture at a Glance

![Dona API — System & Component Architecture](./docs/diagrams/system-architecture.svg)

---

## Core Capabilities

- **Geolocated Incident Signaling**: Report road events with GPS coordinates, severity levels (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), category-driven Time-To-Live (TTL) windows, and photo evidence.
- **Spatial Map Querying**: Filter active incidents by map viewport bounding box (`minLat`, `maxLat`, `minLng`, `maxLng`) or Haversine proximity radius (`lat`, `lng`, `radiusKm`), personalized automatically when an authenticated Bearer token is supplied.
- **Community Veracity & Lifecycle Engine**:
  - **Confirm ("Still there")**: Boosts veracity score and extends the event's expiration window.
  - **Resolve ("No longer there")**: Penalizes stale reports and transitions events automatically through `ACTIVE → RESOLVING → EXPIRED`.
  - **Contributor Reputation**: Aggregates author activity and community validations on every reported incident.
- **Hardened Authentication & Session Management**:
  - Local email/password authentication (`bcrypt`) and **Google OAuth 2.0** (using a 60-second single-use authorization exchange code rather than exposing JWTs in redirect URLs).
  - Purpose-isolated JWTs (`access`, `verify-email`, `reset-password`, `oauth-exchange`) backed by a `UsedToken` (`jti`) single-use/revocation ledger.
  - Multi-device **SHA-256 opaque Refresh Token rotation** with automatic replay/theft detection and full session revocation on logout or password change.
- **Deny-by-Default Security Pipeline**: Global `RateLimitGuard`, `AppAuthGuard`, and `RolesGuard` (`USER`, `ADMIN`), OWASP HTTP security headers, strict origin-whitelisted CORS, and uniform `HttpExceptionResponse` error envelopes.
- **Managed S3 Media Storage**: Binary magic-byte image verification (`PNG`, `JPEG`, `WEBP`, `GIF`, max `5 MB`) uploaded to S3-compatible object storage (Supabase Storage / Cloudflare R2), storing only public URLs in PostgreSQL with automatic S3 cleanup on replacement or deletion.
- **GDPR-Safe Account Deletion**: Purges personal credentials, sessions, settings, and S3 avatars while preserving active road-safety reports anonymized (`Deleted User`).

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Runtime & Framework** | Node.js `>= 24.14` · NestJS `11` · TypeScript `5.7` |
| **Database & ORM** | PostgreSQL · Prisma `7.8` (`@prisma/adapter-pg`) |
| **Authentication** | `@nestjs/jwt` · Passport (`passport-local`, `passport-google-oauth20`) · `bcrypt` |
| **Object Storage** | AWS SDK v3 (`@aws-sdk/client-s3`) — Supabase Storage / Cloudflare R2 compatible |
| **Transactional Email** | Nodemailer (SMTP HTML templates) |
| **API Specification** | OpenAPI 3 / Swagger UI (`/swagger` & `/swagger/json`) |
| **Quality & Testing** | Jest `30` · Supertest · ESLint `9` · Prettier · Husky + Commitlint · GitHub Actions CI |

---

## Documentation Hub

Detailed engineering and architectural documentation (with rendered PlantUML diagrams) lives under [`docs/`](./docs/):

| Document | Contents |
| :--- | :--- |
| **[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)** | System architecture, request pipeline, UML class diagram, directory layout, background workers. |
| **[`docs/DATABASE.md`](./docs/DATABASE.md)** | Complete PostgreSQL ERD, enums, column dictionary, indexes, and foreign-key policies. |
| **[`docs/FLOWS.md`](./docs/FLOWS.md)** | Sequence diagrams for auth/refresh rotation, Google OAuth code exchange, S3 uploads, and event lifecycle. |
| **[`docs/API_GUIDE.md`](./docs/API_GUIDE.md)** | Access policies (`@Auth`), rate-limit headers, error format, endpoint catalog, and spatial query examples. |
| **[`docs/ARCHITECTURE_AND_ROADMAP.md`](./docs/ARCHITECTURE_AND_ROADMAP.md)** | Target evolutionary roadmap (PostGIS/H3, WebSockets, Mobile Driving Mode & Speedometer, Hazard Routing). |

---

## Getting Started

### 1. Prerequisites

- **Node.js** `>= 24.14.0`
- **pnpm** `>= 11.x`
- **PostgreSQL** `15+` instance
- **S3-compatible bucket** (Supabase Storage, Cloudflare R2, or local MinIO)
- **SMTP credentials** (e.g. Gmail App Password, Brevo, Resend, or local Mailpit)

### 2. Installation

```bash
pnpm install
cp .env.template .env
```

### 3. Environment Variables

All environment variables are validated at startup against [`src/config/env.schema.ts`](./src/config/env.schema.ts):

| Variable | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `NODE_ENV` | Yes | — | Runtime environment (`dev`, `prod`, `test`). |
| `PORT` | Yes | — | HTTP listening port (e.g. `3000` or `8080`). |
| `UI_URL` | Yes | — | Frontend base URL used for CORS whitelist and email/OAuth links. |
| `CORS_ORIGINS` | No | `""` | Optional comma-separated list of additional allowed CORS origins. |
| `TRUSTED_PROXIES` | No | `""` | Optional comma-separated reverse-proxy IP addresses or CIDR ranges trusted to set forwarding headers. |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string. |
| `JWT_SECRET_KEY` | Yes | — | Secret key used to sign access and single-use action JWTs. |
| `JWT_EXPIRES_IN` | Yes | — | Access JWT lifetime (recommended: `15m`). |
| `JWT_REFRESH_EXPIRES_DAYS` | No | `30` | Opaque refresh token session lifetime in days (`1–90`). |
| `GOOGLE_CLIENT_ID` | Yes | — | Google OAuth 2.0 client ID. |
| `GOOGLE_CLIENT_SECRET` | Yes | — | Google OAuth 2.0 client secret. |
| `GOOGLE_REDIRECT_URI` | Yes | — | Google OAuth callback URL (`http://localhost:3000/auth/google/redirect`). |
| `S3_REGION` | Yes | — | S3 bucket region. |
| `S3_ENDPOINT` | Yes | — | S3-compatible API endpoint URL. |
| `S3_ACCESS_KEY_ID` | Yes | — | S3 access key ID. |
| `S3_SECRET_ACCESS_KEY` | Yes | — | S3 secret access key. |
| `S3_BUCKET_NAME` | No | `dona` | Target S3 bucket name for `avatars/` and `events/` objects. |
| `SMTP_HOST` | Yes | — | SMTP server hostname. |
| `SMTP_PORT` | Yes | — | SMTP server port (e.g. `587`). |
| `SMTP_AUTH_USER` | Yes | — | SMTP authentication username. |
| `SMTP_AUTH_PASS` | Yes | — | SMTP authentication password. |

### 4. Database Migrations & Seeding

```bash
# Generate Prisma Client
pnpm exec prisma generate

# Apply database migrations (local, test, staging, or production)
pnpm exec prisma migrate deploy

# Production/staging: seed event categories only
pnpm run seed

# Local/development: seed event categories and fixed-password sample accounts
pnpm run seed:dev
```

Use `pnpm run seed` for staging and production; it seeds event categories only. The `seed:dev` command creates fixed-password accounts (including an `ADMIN` account) and must not be run against production databases.

### 5. Running the Server

```bash
# Development mode (hot reload)
pnpm run start:dev

# Production build & execution
pnpm run build
pnpm run start:prod
```

Once running, open **`http://localhost:<PORT>/swagger`** to explore and test endpoints interactively, or fetch **`http://localhost:<PORT>/swagger/json`** to generate typed frontend/mobile API clients.

---

## Testing & Code Quality

```bash
# Fast isolated unit tests (services, guards, utilities, filters, mappers)
pnpm test

# Test coverage report
pnpm run test:cov

# End-to-end integration tests (runs sequentially)
# Point this at a separate disposable database; the test command destroys all of its contents.
DATABASE_URL="postgresql://user:password@localhost:5432/dona_test" pnpm run test:e2e

# To configure the database in your shell instead:
# export DATABASE_URL="postgresql://user:password@localhost:5432/dona_test"
pnpm run test:e2e

# ESLint static analysis & Prettier formatting check
pnpm run lint
pnpm run format:check
```

### Regenerating Architecture Diagrams

If you update any PlantUML source file in [`docs/diagrams/src/`](./docs/diagrams/src/), re-render the embedded SVG diagrams with:

```bash
node docs/diagrams/render-diagrams.mjs
```

---

## Project Conventions

- **Conventional Commits**: Enforced automatically via Husky and Commitlint (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `build:`, `chore:`).
- **Controller Decorator Order**: OpenAPI/Swagger decorators first (`@ApiOperation`, `@ApiBearerAuth`, `@ApiResponse`, `@ApiCommonHttpErrorDecorator`), followed by access/pipeline decorators (`@RateLimit`, `@Auth`, `@UseGuards`, `@UseInterceptors`, `@HttpCode`), and finally the HTTP verb decorator (`@Get`, `@Post`, `@Patch`, `@Delete`).
- **Strict DTO Mapping**: Repositories return typed Prisma models; Controllers always map entities through dedicated `Mapper` classes (`UserMapper`, `EventMapper`, `UserSettingsMapper`) into explicit response DTOs.
