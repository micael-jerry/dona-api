# System & Software Architecture — Dona API

> Architectural reference for the **Dona** backend service: module organization, request execution pipeline, class responsibilities, security boundaries, and media storage design.

---

## 1. Architectural Overview

**Dona API** is structured as a **Domain-Oriented Modular Monolith** built on **NestJS 11**, **TypeScript**, **Prisma 7** (`@prisma/adapter-pg`), **PostgreSQL**, and **S3-compatible Object Storage** (Supabase Storage / Cloudflare R2).

The architecture enforces four core engineering invariants:
1. **Deny-by-Default Security Boundary**: Every HTTP endpoint passes through global rate limiting, declarative authentication (`AppAuthGuard`), and role-based access control (`RolesGuard`). Any route lacking an explicit `@Auth(...)` policy is rejected with `403 Forbidden`.
2. **Strict Layering Within Vertical Slices**: Each domain module encapsulates its own presentation (`Controller` + `DTOs`), business rules (`Service`), data transformation (`Mapper`), and persistence (`Repository` typed strictly with Prisma Client models).
3. **Cryptographic Token Domain Separation**: Access JWTs (`purpose: "access"`), single-use action JWTs (`verify-email`, `reset-password`, `oauth-exchange`), and SHA-256 hashed opaque refresh tokens are strictly isolated and cannot be substituted across flows.
4. **S3 Media Isolation**: Binary images never touch PostgreSQL and arbitrary external image URLs are rejected on user/event inputs. Uploaded files are verified via binary magic-byte headers, stored under canonical UUID keys in S3, and referenced in PostgreSQL solely by their public bucket URL—with automatic S3 cleanup on replacement or deletion.

![Dona API — System & Component Architecture](./diagrams/system-architecture.svg)

*PlantUML source: [`docs/diagrams/src/system-architecture.puml`](./diagrams/src/system-architecture.puml)*

---

## 2. Request Execution Pipeline

Every incoming HTTP request traverses a deterministic pipeline from the network edge down to persistence and back:

| Stage | Component | Responsibility |
| :--- | :--- | :--- |
| **1. Transport & Headers** | `applySecurityHeaders` & `buildCorsOptions` | Strips `X-Powered-By`, sets OWASP headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production), and enforces an explicit CORS origin whitelist. |
| **2. Traffic Shaping** | `RateLimitGuard` (`APP_GUARD #1`) | Enforces per-IP, per-route fixed-window rate limits (`120 req/min` default; `15 req/min` on sensitive auth endpoints) and emits `X-RateLimit-*` / `Retry-After` headers. |
| **3. Authentication** | `AppAuthGuard` (`APP_GUARD #2`) | Evaluates `@Auth(...)` metadata (`PUBLIC`, `ANONYMOUS`, `AUTHENTICATED`, `ROLE_BASED`). Rejects undecorated routes, verifies `ACCESS` token purpose and JTI revocation state, and optionally hydrates `req.user` on `PUBLIC` endpoints. |
| **4. Authorization** | `RolesGuard` (`APP_GUARD #3`) | Evaluates `@Roles(...)` metadata at handler and controller levels against `req.user.role` (`USER`, `ADMIN`). |
| **5. Input Validation** | `ValidationPipe` & `ImageFileValidationPipe` | Strips/forbids non-whitelisted JSON properties, transforms query/multipart primitives, and inspects binary image magic bytes (`PNG`, `JPEG`, `WEBP`, `GIF`, max `5 MB`). |
| **6. Domain Execution** | `Controller → Service → Repository → Mapper` | Executes transactional business logic, coordinates S3 object storage or SMTP mail delivery, and maps Prisma entities to explicit response DTOs (preventing sensitive field leaks). |
| **7. Error Normalization** | `PrismaExceptionFilter` & `HttpExceptionFilter` | Converts `HttpException` and known Prisma error codes (`P2002`, `P2003`, `P2016`, `P2025`) into the uniform `HttpExceptionResponse` contract without leaking SQL internals. |

---

## 3. Core UML Class Design

![Dona API — Core Domain & Infrastructure Class Diagram](./diagrams/module-classes.svg)

*PlantUML source: [`docs/diagrams/src/module-classes.puml`](./diagrams/src/module-classes.puml)*

---

## 4. Codebase Directory Structure

```text
dona-api/
├── prisma/
│   ├── schema.prisma              # Source of truth for PostgreSQL models, enums, and indexes
│   ├── seed.ts                    # Production-safe, idempotent event-category seeding
│   ├── seed-categories.ts         # Shared event-category seed implementation
│   ├── seed-dev.ts                # Development/test accounts and categories
│   └── migrations/                # Versioned SQL schema migrations
├── src/
│   ├── main.ts                    # Server bootstrap, security headers, CORS, pipes, filters, Swagger
│   ├── app.module.ts              # Root dependency injection graph & global configuration
│   ├── config/                    # Typed environment configuration & Joi validation schema
│   ├── db/                        # Global Prisma 7 PostgreSQL adapter service (DbService)
│   ├── common/
│   │   ├── decorators/            # Shared OpenAPI error documentation decorators
│   │   ├── dto/                   # Standardized HttpExceptionResponse contract
│   │   ├── filters/               # Global HTTP and Prisma exception filters
│   │   ├── hashing/               # Bcrypt hashing service
│   │   └── security/              # OWASP headers, CORS builder, RateLimitGuard & @RateLimit()
│   └── modules/
│       ├── auth/                  # Local/Google OAuth2, JWT/JTI utilities, refresh sessions, global guards
│       ├── account/               # Self-service profile, S3 avatar upload/reset, password change, deletion
│       ├── bucketS3/              # S3 client, binary magic-byte validator, managed URL lifecycle
│       ├── event/                 # Road incident signaling, spatial queries, TTL sweep, confirm/resolve votes
│       ├── health/                # Liveness probe (/ping)
│       ├── mailer/                # Transactional SMTP delivery & HTML email templates
│       ├── user/                  # Internal user lookup & safe entity-to-DTO mapper
│       └── user-settings/         # UI preferences (theme, language)
├── test/                          # End-to-end Supertest suites against PostgreSQL
└── docs/                          # Architecture, database, sequence flows, roadmap & PlantUML diagrams
```

---

## 5. Background Maintenance Workers

To keep database tables bounded and map data trustworthy without requiring an external cron daemon in single-node deployments, two lightweight `.unref()` background sweepers run inside the NestJS lifecycle (automatically disabled when `NODE_ENV=test`):

- **Token Expiration Sweeper (`AuthService`)**: Runs every **15 minutes** to purge expired `UsedToken` JTI entries and expired `RefreshToken` session rows.
- **Event TTL Expiration Sweeper (`EventService`)**: Runs every **2 minutes** to transition active/resolving events whose `expiresAt` timestamp has elapsed to `EventStatus.EXPIRED` (complemented by query-time `expiresAt > now()` filtering so stale events never appear between sweeps).

---

## 6. Regenerating Diagrams

All architectural diagrams are authored as version-controlled PlantUML files under [`docs/diagrams/src/`](./diagrams/src/) and compiled to standalone vector SVGs under [`docs/diagrams/`](./diagrams/). To re-render all SVGs after editing any `.puml` file:

```bash
node docs/diagrams/render-diagrams.mjs
```
