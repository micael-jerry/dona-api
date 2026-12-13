# REST API & Integration Guide — Dona API

> Practical developer guide for consuming **Dona API** from Web and Mobile clients.  
> Interactive OpenAPI documentation is available at **`/swagger`** (raw JSON specification at **`/swagger/json`**).

---

## 1. Cross-Cutting Conventions

### 1.1 Access Policies (`@Auth`)
Every route enforces one of four explicit access policies evaluated globally by `AppAuthGuard` and `RolesGuard`:

| Policy | Behavior |
| :--- | :--- |
| `PUBLIC` | Open to unauthenticated guests. If a valid `Authorization: Bearer <access_token>` header is provided, `req.user` is hydrated automatically (e.g. personalizing `isOwner`, `hasUserConfirmed`, `hasUserResolved` on `GET /events`). |
| `ANONYMOUS` | Accessible **only** without an `Authorization` header. |
| `AUTHENTICATED` | Requires a valid, non-revoked `Authorization: Bearer <access_token>` (`purpose: "access"`). |
| `ROLE_BASED` | Requires `AUTHENTICATED` plus membership in the required `UserRole` list (`USER`, `ADMIN`). |

### 1.2 Rate Limiting Headers
Active in `dev` and `prod` modes:
- `X-RateLimit-Limit`: Maximum requests allowed in the current window (`120/min` default, `15/min` on sensitive auth endpoints).
- `X-RateLimit-Remaining`: Remaining requests in the current window.
- `Retry-After`: Seconds until the bucket resets (returned alongside HTTP `429 Too Many Requests`).

### 1.3 Standardized Error Payload (`HttpExceptionResponse`)
All HTTP validation, authentication, domain, and Prisma errors share a single deterministic JSON schema:

```json
{
  "status": 400,
  "type": "BadRequestException",
  "message": [
    "latitude must be a latitude string or number"
  ],
  "timestamp": "2026-12-13T08:30:00.000Z",
  "path": "/events"
}
```

---

## 2. Endpoint Catalog

### 2.1 Health (`HealthController`)

| Method | Path | Policy | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/ping?message=...` | `PUBLIC` | Liveness check echoing the required `message` query parameter (`10–25` chars). |

---

### 2.2 Authentication & Sessions (`AuthController` & `AuthGoogleController`)

| Method | Path | Policy | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/signup` | `PUBLIC` | Registers a new account (`email`, `pseudo`, `name`, `password`) and sends welcome + verification emails. |
| `POST` | `/auth/login` | `PUBLIC` | Authenticates via email/password and returns `{ token, refreshToken, user }`. |
| `POST` | `/auth/refresh` | `PUBLIC` | Rotates a valid `refreshToken` and returns a fresh `{ token, refreshToken, user }` bundle. |
| `POST` | `/auth/logout` | `AUTHENTICATED` | Immediately revokes the current Bearer access token (`jti`) and optional `refreshToken`. |
| `POST` | `/auth/logout-all` | `AUTHENTICATED` | Revokes the current Bearer token and invalidates all active refresh tokens across devices. |
| `GET` | `/auth/whoami` | `AUTHENTICATED` | Returns the current user's profile (`UserResponse`). |
| `POST` | `/auth/verify-email` | `PUBLIC` | Consumes a single-use `VERIFY_EMAIL` token and marks the user's email verified. |
| `POST` | `/auth/reset-password-request` | `PUBLIC` | Sends a single-use `RESET_PASSWORD` email link (requires verified email). |
| `POST` | `/auth/reset-password` | `PUBLIC` | Consumes a `RESET_PASSWORD` token, updates the password, and revokes all sessions. |
| `GET` | `/auth/google/login` | `PUBLIC` | Redirects the browser to the Google OAuth 2.0 consent screen. |
| `GET` | `/auth/google/redirect` | `PUBLIC` | OAuth callback redirecting to `${UI_URL}/api/auth/google/callback?code=<60s_single_use_code>`. |
| `POST` | `/auth/google/exchange` | `PUBLIC` | Exchanges the single-use `code` for `{ token, refreshToken, user }`. |

---

### 2.3 Account & Preferences (`AccountController` & `UserSettingsController`)

| Method | Path | Policy | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/account/profile` | `AUTHENTICATED` | Returns the authenticated user's profile. |
| `PATCH` | `/account/profile` | `AUTHENTICATED` | Updates `name`, `pseudo`, or `email` (email changes trigger re-verification). |
| `PATCH` | `/account/avatar` | `AUTHENTICATED` | `multipart/form-data` (`file`): validates image magic bytes, uploads to S3 `avatars/`, deletes old S3 avatar, and stores the public URL. |
| `DELETE` | `/account/avatar` | `AUTHENTICATED` | Deletes custom S3 avatar and restores default generated placeholder avatar. |
| `POST` | `/account/request-email-verification` | `AUTHENTICATED` | Re-sends email verification token if not yet verified. |
| `PATCH` | `/account/change-password` | `AUTHENTICATED` | Validates `currentPassword`, sets `newPassword`, and revokes active refresh sessions. |
| `DELETE` | `/account` | `AUTHENTICATED` | Deletes account (with password confirmation for local accounts), cleans up S3 avatar, and anonymizes reported events. |
| `GET` | `/account/settings` | `AUTHENTICATED` | Retrieves user UI preferences (`theme`, `language`), creating defaults if absent. |
| `PATCH` | `/account/settings` | `AUTHENTICATED` | Updates `theme` (`LIGHT`, `DARK`, `SYSTEM`) and/or `language` (`FR`, `EN`, `ES`, `MG`). |

---

### 2.4 Road Events & Map (`EventController`)

| Method | Path | Policy | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/events/categories` | `PUBLIC` | Lists incident categories (`id`, `value`, `defaultTtlMinutes`). |
| `GET` | `/events` | `PUBLIC` | Lists active non-expired events with optional spatial, category, severity, status, and pagination filters. |
| `GET` | `/events/:id` | `PUBLIC` | Retrieves full details of a single event. |
| `POST` | `/events` | `AUTHENTICATED` | Creates a road event (`application/json` or `multipart/form-data` with optional `image` file uploaded to S3 `events/`) and records the author's initial confirmation. |
| `POST` | `/events/:id/confirm` | `AUTHENTICATED` | Records a "Still there" vote and extends `expiresAt`. |
| `POST` | `/events/:id/resolve` | `AUTHENTICATED` | Records a "No longer there / Resolved" vote and advances lifecycle toward `RESOLVING` / `EXPIRED`. |
| `PATCH` | `/events/:id` | `AUTHENTICATED` | Updates event fields (and optionally replaces `image` in S3); restricted to author or `ADMIN`. |
| `PATCH` | `/events/:id/image` | `AUTHENTICATED` | `multipart/form-data` (`file`): uploads or replaces the event's S3 photo; restricted to author or `ADMIN`. |
| `DELETE` | `/events/:id/image` | `AUTHENTICATED` | Deletes the event's photo from S3 and clears `imageUrl`; restricted to author or `ADMIN`. |
| `DELETE` | `/events/:id` | `AUTHENTICATED` | Deletes the event and cleans up any S3 photo; restricted to author or `ADMIN`. |

---

## 3. Spatial Query Examples (`GET /events`)

```http
# 1. Proximity search (10 km radius around Antananarivo center)
GET /events?lat=-18.8792&lng=47.5079&radiusKm=10&limit=50

# 2. Interactive map viewport bounding box + category & severity filter
GET /events?minLat=-18.95&maxLat=-18.80&minLng=47.45&maxLng=47.60&category=accident&severity=HIGH
```
