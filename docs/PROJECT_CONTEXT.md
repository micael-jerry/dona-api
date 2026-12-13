# 🚦 Dona — Master Product Context, Implemented Capabilities & Evolution Vision

> **Master Product & Architectural Context Document for Collaborators and AI Agents.**  
> Defines the product vision, current implementation baseline, future feature roadmap (Web & Mobile), user hierarchy, and engineering principles for **Dona**. Kept platform-aware so Backend, Web, and Mobile repositories remain aligned.

---

## 1. Executive Summary & Product Vision

**Dona** is a real-time, community-driven road safety and traffic signaling platform designed for both **Web** and **Mobile** commuters. It combines crowdsourced road alerts (Waze-style incident reporting and verification) with live geolocation-aware social interaction, official institutional endorsements, passive driving telemetry, and hazard-aware route recommendations.

### Core Problem & Value Proposition
- **The Problem**: Drivers and daily commuters often face unverified, outdated, or direction-blind information about road hazards, traffic bottlenecks, accidents, and closures—with no direct channel to verify conditions with nearby road users or municipal authorities.
- **The Solution**: Dona delivers an interactive live map and an upcoming hands-free **Mobile Driving Mode (with Intelligent Speedometer)** where commuters report incidents, validate or resolve active alerts, receive directional look-ahead warnings, chat per incident zone, and compute safer alternative routes around verified hazards—all built on a sustainable, zero-cost open-source infrastructure stack.

---

## 2. Current Implementation Baseline (Already Built in `dona-api`)

The backend foundation is live, tested (unit + end-to-end suites), and production-hardened across the following capabilities:

| Domain | Currently Implemented Capabilities | Status |
| :--- | :--- | :---: |
| **Authentication & Sessions** | Local email/password signup & login (`bcrypt`), **Google OAuth 2.0** via 60-second single-use authorization code exchange (`POST /auth/google/exchange`), purpose-isolated JWTs (`access`, `verify-email`, `reset-password`, `oauth-exchange`), single-use/revoked JTI ledger (`UsedToken`), and rotatable SHA-256 **Opaque Refresh Tokens** (`POST /auth/refresh`, `/auth/logout`, `/auth/logout-all`) with automatic token-replay theft detection. | ✅ Implemented |
| **Security & Request Pipeline** | Global deny-by-default `AppAuthGuard` (`PUBLIC` with optional Bearer hydration, `ANONYMOUS`, `AUTHENTICATED`, `ROLE_BASED`), global `RolesGuard` (`USER`, `ADMIN`), per-IP/per-route `RateLimitGuard`, OWASP HTTP security headers, strict whitelisted CORS, `ValidationPipe`, and uniform `HttpExceptionResponse` error envelopes (HTTP + Prisma filters). | ✅ Implemented |
| **Account & User Preferences** | Profile viewing and editing (`name`, `pseudo`, `email` with automatic re-verification on email change), password change with cross-device session revocation, email verification & password recovery via transactional HTML SMTP emails (`MailerModule`), UI preferences (`theme`: `LIGHT`/`DARK`/`SYSTEM`, `language`: `FR`/`EN`/`ES`/`MG`), and **GDPR-safe account deletion** (`onDelete: SetNull` preserving reported road hazards anonymously under `Deleted User`). | ✅ Implemented |
| **Managed S3 Media Storage** | Dedicated `BucketS3Module` compatible with Supabase Storage / Cloudflare R2. Enforces binary magic-byte verification (`PNG`, `JPEG`, `WEBP`, `GIF`, max `5 MB`) before upload, stores **only public S3 URLs** in PostgreSQL, performs compensating S3 rollback if database writes fail, and automatically deletes old S3 objects upon replacement or account/event deletion. | ✅ Implemented |
| **Road Events, Spatial Map & Veracity Lifecycle** | Predefined seeded categories (`accident`, `traffic_jam`, `police`, `hazard`, `closure`, `other`) exposed via `GET /events/categories` with category-specific default TTLs; event creation (`POST /events` via JSON or `multipart/form-data` with photo); two-stage spatial querying (`GET /events` by viewport bounding box or GPS radius + Haversine refinement); community **"Still there" confirmations** (`POST /events/:id/confirm` extending `expiresAt`); community **"No longer there" resolutions** (`POST /events/:id/resolve` penalizing `veracityScore` and transitioning `ACTIVE → RESOLVING → EXPIRED`); contributor `reputationScore`; and automated background TTL expiration sweeps. | ✅ Implemented |
| **Developer Experience & Docs** | Interactive OpenAPI/Swagger UI (`/swagger` & `/swagger/json` for client SDK generation), PlantUML architecture/UML/ERD/flow diagrams, ESLint 9 + Prettier + Husky/Commitlint, and GitHub Actions CI. | ✅ Implemented |

---

## 3. Planned Features & Architectural Improvements

To evolve Dona into a complete, daily-driver mobility ecosystem across Web and Mobile, the following capabilities and architectural upgrades are planned:

### 3.1 Advanced Geospatial Engine (PostGIS + Uber H3)
- **Native PostGIS Spatial Indexing**: Upgrade latitude/longitude columns with a `geography(Point, 4326)` GiST index to execute sub-5 ms radius (`ST_DWithin`), bounding-box, and route-corridor intersection queries at country scale.
- **Uber H3 Hexagonal Grid (`h3-js`)**: Index every event into hierarchical H3 cells to power server-side marker clustering at low zoom levels, localized caching, and scoped WebSocket broadcast rooms.
- **API Versioning (`/api/v1/...`)**: Ensure backward compatibility once multiple mobile app versions coexist in the wild.

### 3.2 Mobile App Extensibility: Driving Mode, Speedometer & Telemetry
- **Client/Server Split for the Speedometer**:
  - Instantaneous vehicle speed (`km/h` or `mph`) and compass bearing (`0–360°`) are rendered locally at 60 FPS on the mobile device from GNSS + inertial sensors (zero network latency, works offline in tunnels/dead zones).
  - The backend supplies **Road Context Packs (`GET /api/v1/drive/context`)** cached per H3 cell ring, bundling **OpenStreetMap legal speed limits (`maxspeed`)** (with national road-class fallback rules when OSM tags are missing) and upcoming verified hazards so the mobile app triggers overspeed visual/audio warnings locally in real time.
- **Directional Hazard Geometry (`heading` & Look-Ahead Cone)**:
  - Enrich events with optional `heading` (`0–360°`) and `isBidirectional` flags so drivers on divided highways are only alerted to hazards in their direction of travel, using a speed-adaptive look-ahead window (e.g. ~25 seconds ahead: ~210 m at 30 km/h vs ~625 m at 90 km/h).
- **Privacy-First Ephemeral Telemetry (Floating Car Data)**:
  - Throttled batch heartbeats (`drive:telemetry` every ~15 seconds) stored ephemerally in Redis (never permanently tracking individual user trajectories in SQL).
  - Powers **Passive Traffic Jam Detection** (automatic slowdown alerts when multiple drivers drop well below the speed limit on the same road axis), **Passive Auto-Resolution** (clearing stale "Road Closed" reports when traffic flows through at normal speed), and **GPS Proof-of-Presence** (giving 3x veracity weight to confirmations/resolutions cast by commuters physically passing near the incident).
- **1-Tap Hands-Free & Offline-Resilient Reporting**:
  - Allow optional `title`/`address` (auto-filled server-side via reverse geocoding from Nominatim/Photon), accept `capturedAt` timestamps for queued offline reports, and enforce `Idempotency-Key` headers to prevent duplicates on network reconnection.

### 3.3 Real-Time WebSockets, Location Chat & Social Graph
- **H3-Scoped Live Map Updates (Socket.IO)**: Clients subscribe only to the H3 hexagonal cells visible in their viewport or around their vehicle (`map:subscribe-cells`), receiving instant live updates (`event:created`, `event:confirmed`, `event:resolved`, `event:expired`) without global broadcast noise.
- **Incident Comments & Geolocated Live Chat Rooms**: Persistent cursor-paginated comments (`EventComment`) alongside per-incident real-time chat channels (`ChatMessage` with typing indicators and anti-flood throttling).
- **Friends, Presence & Safety Blocking**: Friend requests, Redis-backed online presence, direct incident sharing, and strict server-side `BlockedUser` filtering across chat and comments.
- **Battery-Efficient Geofenced Push Notifications**: Mobile/Web push alerts via **Firebase Cloud Messaging (FCM) / Expo Push** and configurable `WatchedZone` commute corridors (e.g. Home ↔ Work during rush hours) without continuous background GPS drain.

### 3.4 Official Organizations, Hazard-Aware Routing, AI & Public API
- **Verified Official Organizations**: Institutional accounts (`MUNICIPALITY`, `POLICE`, `EMERGENCY`, `TRANSPORT_OPERATOR`) with scoped roles (`ORG_ADMIN`, `ORG_OPERATOR`) capable of certifying citizen reports to `100%` veracity, scheduling planned roadworks (`startsAt` → `expiresAt`), and officially clearing resolved incidents.
- **Extended RBAC & Audit Trail**: Add global `MODERATOR` role and immutable `AuditLog` tracking on sensitive administrative, moderation, and organization actions.
- **Intelligent Hazard-Aware Route Recommendation**: Compute standard routes via **OpenRouteService / OSRM**, detect intersecting high-severity/high-veracity events along the route polyline via PostGIS `ST_DWithin`, generate dynamic avoidance polygons (`@turf/buffer` → `avoid_polygons`), and return side-by-side comparisons between nominal and safer routes.
- **Resilient Asynchronous AI**:
  - *Vision AI*: Background photo-to-category consistency check (Gemini Flash Free Tier) updating `aiImageVerdict` (`MATCH` / `MISMATCH` / `UNCERTAIN`) and adjusting veracity without blocking HTTP uploads.
  - *NLP Moderation*: Fast synchronous multilingual lexical filter (`FR` / `EN` / `MG`) paired with asynchronous LLM toxicity scoring and a human moderation review queue.
- **Partner Public API**: Dedicated `/api/v1/public/...` endpoints authenticated via SHA-256 hashed `x-api-key` credentials with per-key rate-limit quotas.

### 3.5 Analytics, GDPR Portability & Zero-Cost Operations
- **GDPR Data Portability**: Asynchronous JSON archive export of a user's profile, preferences, and contributions delivered via short-lived signed S3 download links.
- **Safety Analytics & Heatmaps**: H3-aggregated accident/hazard density heatmaps, category breakdowns, and CSV exports for municipalities and administrators.
- **Zero-Cost Production Infrastructure**: Designed to run 100% on open-source and sustainable free tiers (PostgreSQL + PostGIS on Supabase/Neon, Upstash/Docker Redis, Cloudflare R2 / Supabase S3 + `sharp` WebP compression, MapLibre + OpenFreeMap, Overpass OSM, OpenRouteService, FCM/Expo Push, Prometheus + Grafana, and single-command Docker Compose deployment).

---

## 4. User Roles & Permission Hierarchy

1. **Guest / Anonymous Commuter**: Browse live map incidents, filter spatially, view incident details and categories.
2. **Authenticated User (`USER`)**: Report incidents with S3 photo evidence, confirm ("Still there") or resolve ("No longer there") events, earn contributor reputation, use Mobile Driving Mode & Speedometer, comment, chat, manage friends/watched zones, and request hazard-aware routes.
3. **Official Organization Operator (`ORG_OPERATOR` / `ORG_ADMIN`)**: Certify or clear incidents on behalf of a verified public entity and publish scheduled road closures.
4. **Moderator (`MODERATOR`)**: Review flagged content queues, moderate abusive reports/messages, and override automated AI flags.
5. **System Administrator (`ADMIN`)**: Manage platform users, verify official organizations, issue/revoke partner API keys, inspect `AuditLog` trails, and access platform-wide analytics.

---

## 5. Engineering & Product Guidelines

1. **Driver Safety & Mobile Ergonomics First**: Keep payloads compact, interactions fast (1-tap reporting, speed-adaptive voice/visual alerts), and offline reconnection seamless.
2. **Modular Decoupling (Ports & Domain Events)**: Keep external providers (S3, SMTP, Routing, OSM Speed Limits, AI, Push, Cache) behind clean *Ports* and decouple cross-module side effects via internal domain events.
3. **Privacy by Design**: Never persist individual raw GPS driving traces in permanent SQL tables; anonymize deleted accounts rather than destroying active public road-safety warnings.
4. **Single Source of Truth**: Keep OpenAPI (`/swagger/json`), [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md), [`docs/DATABASE.md`](./DATABASE.md), and [`docs/FLOWS.md`](./FLOWS.md) synchronized with every schema or contract evolution.
