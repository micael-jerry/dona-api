# Functional & Security Sequence Flows — Dona API

> End-to-end runtime interaction diagrams covering authentication, token purpose isolation, refresh session rotation, OAuth code exchange, S3 media handling, and road event lifecycle management.

---

## 1. Authentication, Refresh Rotation & OAuth Code Exchange

![Dona API — Authentication & Session Flows](./diagrams/auth-session-flow.svg)

*PlantUML source: [`docs/diagrams/src/auth-session-flow.puml`](./diagrams/src/auth-session-flow.puml)*

### Key Security Invariants

1. **Purpose-Bound Tokens (`AuthTokenPurpose` vs `SpecialTokenPurpose`)**:
   - Every access token carries `purpose: "access"` and a unique `jti`.
   - Email verification (`purpose: "verify-email"`), password reset (`purpose: "reset-password"`), and OAuth exchange (`purpose: "oauth-exchange"`) tokens are rejected by `AppAuthGuard` if presented as Bearer tokens, and rejected by `verifyAndConsumeSpecialToken()` if submitted to the wrong endpoint—**without** burning their `jti`.
2. **Refresh Token Rotation & Replay Detection**:
   - `POST /auth/login` issues a JWT access token alongside a `48-byte` cryptographically random opaque `refreshToken` (stored only as a SHA-256 hash in `refresh_tokens`).
   - `POST /auth/refresh` atomically revokes the presented refresh token and issues a rotated replacement.
   - If an already-revoked refresh token is ever replayed (indicating token theft), **all active refresh sessions for that user are revoked immediately**.
3. **Zero JWT Exposure in OAuth Redirect URLs**:
   - `GET /auth/google/redirect` never appends an access token to the browser URL. Instead, it generates a `60-second` single-use `OAUTH_EXCHANGE` code (`?code=...`) which the frontend exchanges over `POST /auth/google/exchange`.
4. **Immediate Access & Refresh Revocation**:
   - `POST /auth/logout` blacklists the current access token's `jti` in `UsedToken` and revokes the associated refresh token.
   - `POST /auth/logout-all`, `PATCH /account/change-password`, and `POST /auth/reset-password` revoke every active refresh session across all user devices.

---

## 2. Road Event Lifecycle, S3 Photo Upload & Spatial Querying

![Dona API — Road Event Lifecycle & S3 Media Flow](./diagrams/event-lifecycle-flow.svg)

*PlantUML source: [`docs/diagrams/src/event-lifecycle-flow.puml`](./diagrams/src/event-lifecycle-flow.puml)*

### Key Domain Mechanics

1. **Binary Magic-Byte Image Verification & S3 Compensating Rollback**:
   - Both `PATCH /account/avatar` and `POST /events` / `PATCH /events/:id/image` inspect raw binary file headers (`PNG`, `JPEG`, `GIF`, `WEBP`, max `5 MB`) via `ImageFileValidationPipe` and `BucketS3Service.uploadImage()`.
   - Spoofed files (such as HTML/script payloads renamed to `.png`) are rejected with `400 Bad Request` before any network call to S3.
   - Only the canonical public S3 URL is persisted in PostgreSQL (`User.avatar` or `Event.imageUrl`). If database creation fails after an S3 upload, `EventService.create()` executes a compensating delete on S3 so zero orphan files accumulate.
   - Updating or deleting an avatar/event automatically deletes the previous managed S3 object while safely ignoring external placeholder URLs (such as DiceBear or Google profile pictures).

2. **Two-Stage Spatial Map Filtering**:
   - `GET /events` supports both **Viewport Bounding Box** (`minLat`, `maxLat`, `minLng`, `maxLng`) and **Proximity Radius** (`lat`, `lng`, `radiusKm`).
   - Proximity searches first push a computed latitude/longitude bounding box down to PostgreSQL (leveraging `@@index([latitude, longitude])`), then refine candidates using the exact **Haversine** great-circle distance formula.
   - Guest requests receive public incident data (`isOwner: false`, `hasUserConfirmed: false`, `hasUserResolved: false`), whereas requests carrying a valid Bearer token are seamlessly personalized on the same `PUBLIC` route.

3. **Category-Driven Time-To-Live (TTL) & Veracity Scoring**:
   - Each category assigns an automatic initial `expiresAt` window when omitted by the client:
     - `police`: **45 min**
     - `traffic_jam`: **60 min**
     - `accident`: **120 min**
     - `other`: **120 min**
     - `hazard`: **24 hours**
     - `closure`: **72 hours**
   - **Confirming ("Still there" — `POST /events/:id/confirm`)**: Increments `confirmationsCount`, boosts `veracityScore`, extends `expiresAt` by `+50%` of the category's default TTL (capped at `2x` default TTL from `now`), and restores `RESOLVING` events back to `ACTIVE` when confirmations exceed resolutions.
   - **Resolving ("No longer there" — `POST /events/:id/resolve`)**: Increments `resolutionsCount`, lowers net `veracityScore = min(100, round(max(0, confirmations - resolutions) / 3 * 100))`, transitions `ACTIVE` events to `RESOLVING`, and automatically expires the event (`EXPIRED`) once resolution threshold (`>= 3` resolutions and `resolutions >= confirmations`) is reached.

4. **GDPR-Safe Account Deletion (`SetNull` Anonymization)**:
   - When a user deletes their account via `DELETE /account`, their personal profile, credentials, sessions, settings, and S3 avatar are permanently purged, while active road safety events remain visible on the map attributed to `Deleted User` (`userId = null`).
