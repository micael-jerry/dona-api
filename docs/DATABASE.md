# Database Schema & Data Dictionary — Dona API

> Complete specification of the current PostgreSQL schema managed via **Prisma 7** ([`prisma/schema.prisma`](../prisma/schema.prisma)).

---

## 1. Entity-Relationship Diagram (ERD)

![Dona API — PostgreSQL Database Schema (ERD)](./diagrams/database-erd.svg)

*PlantUML source: [`docs/diagrams/src/database-erd.puml`](./diagrams/src/database-erd.puml)*

---

## 2. Enumerations

| Enum | Values | Purpose |
| :--- | :--- | :--- |
| `UserRole` | `USER`, `ADMIN` | Platform-wide role-based access control level. |
| `Theme` | `LIGHT`, `DARK`, `SYSTEM` | Client UI color scheme preference. |
| `Language` | `FR`, `EN`, `ES`, `MG` | User preferred language (`FR` default, includes Malagasy `MG`). |
| `EventStatus` | `ACTIVE`, `RESOLVING`, `EXPIRED` | Lifecycle state of a reported road incident. |
| `EventSeverity` | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` | Impact severity of a road incident. |

---

## 3. Tables & Column Reference

### 3.1 `User`
Stores registered accounts (both password-based and Google OAuth 2.0 accounts).

| Column | Type | Constraints / Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `String` | `PK`, `@default(cuid(2))` | Unique user identifier. |
| `email` | `String` | `UNIQUE`, `NOT NULL` | Primary email address used for login and notifications. |
| `pseudo` | `VarChar(25)` | `UNIQUE`, `NOT NULL` | Public handle (`5–25` alphanumeric/underscore characters). |
| `name` | `VarChar(100)` | `NOT NULL` | Display name shown on reported events. |
| `password` | `VarChar(100)` | `NULLABLE` | Salted `bcrypt` password hash (`null` for pure Google OAuth accounts). |
| `role` | `UserRole` | `@default(USER)` | Global authorization role. |
| `avatar` | `String` | `NULLABLE`, DiceBear default | Public S3 bucket URL (or OAuth / placeholder avatar URL). |
| `isEmailVerified` | `Boolean` | `@default(false)` | Set to `true` after email token verification or Google OAuth login. |
| `isOAuthGoogleProvider` | `Boolean` | `@default(false)` | Indicates whether the account is linked to Google OAuth 2.0. |
| `createdAt` | `DateTime` | `@default(now())` | Account creation timestamp. |
| `updatedAt` | `DateTime` | `@updatedAt` | Last profile modification timestamp. |

---

### 3.2 `UserSettings`
1-to-1 user interface preferences, lazily upserted on first access.

| Column | Type | Constraints / Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `String` | `PK`, `@default(cuid(2))` | Settings record identifier. |
| `userId` | `String` | `FK → User.id (CASCADE)`, `UNIQUE` | Owning user account. |
| `theme` | `Theme` | `@default(SYSTEM)` | Preferred UI theme. |
| `language` | `Language` | `@default(FR)` | Preferred UI locale. |
| `createdAt` / `updatedAt` | `DateTime` | Auto-managed | Audit timestamps. |

---

### 3.3 `refresh_tokens` (`RefreshToken`)
Tracks rotatable multi-device refresh sessions. Raw tokens are never stored; only SHA-256 digests are persisted.

| Column | Type | Constraints / Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `String` | `PK`, `@default(cuid(2))` | Session token record ID. |
| `userId` | `String` | `FK → User.id (CASCADE)`, `INDEX` | Owning user account. |
| `tokenHash` | `String` | `UNIQUE`, `NOT NULL` | SHA-256 hex digest of the opaque refresh token. |
| `revokedAt` | `DateTime` | `NULLABLE` | Populated upon rotation, logout, password change, or theft detection. |
| `expiresAt` | `DateTime` | `NOT NULL`, `INDEX` | Absolute session expiration timestamp (default `30` days). |
| `createdAt` | `DateTime` | `@default(now())` | Issuance timestamp. |

---

### 3.4 `UsedToken`
Blacklist of consumed JWT IDs (`jti`) enforcing single-use guarantees on special tokens (`verify-email`, `reset-password`, `oauth-exchange`) and immediate revocation of logged-out access tokens.

| Column | Type | Constraints / Default | Description |
| :--- | :--- | :--- | :--- |
| `jti` | `String` | `PK` (UUID v4) | Unique JWT identifier claim. |
| `expiresAt` | `DateTime` | `NOT NULL`, `INDEX` | Mirrors JWT `exp` claim to enable periodic background cleanup. |
| `usedAt` | `DateTime` | `@default(now())` | Timestamp when the token was consumed or revoked. |

---

### 3.5 `event_categories` (`EventCategory`)
Catalog of road event categories seeded at deployment (`accident`, `traffic_jam`, `police`, `hazard`, `closure`, `other`).

| Column | Type | Constraints / Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `String` | `PK`, `@default(cuid(2))` | Category identifier (e.g. `cat_accident_01`). |
| `value` | `VarChar(100)` | `UNIQUE`, `NOT NULL` | Canonical slug used by API consumers and TTL policies. |
| `createdAt` / `updatedAt` | `DateTime` | Auto-managed | Audit timestamps. |

---

### 3.6 `events` (`Event`)
Core geolocated road incident reports displayed on the interactive map.

| Column | Type | Constraints / Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `String` | `PK`, `@default(cuid(2))` | Unique event identifier. |
| `userId` | `String` | `NULLABLE`, `FK → User.id (SET NULL)`, `INDEX` | Reporting user; set to `NULL` if the author deletes their account so active road hazards remain preserved anonymously. |
| `eventCategoryId` | `String` | `FK → EventCategory.id (RESTRICT)`, `INDEX` | Incident category reference. |
| `severity` | `EventSeverity` | `@default(LOW)` | Incident severity (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`). |
| `status` | `EventStatus` | `@default(ACTIVE)`, `INDEX` | Lifecycle status (`ACTIVE`, `RESOLVING`, `EXPIRED`). |
| `latitude` | `Float` | `NOT NULL`, `INDEX([latitude, longitude])` | WGS84 GPS latitude (`-90` to `90`). |
| `longitude` | `Float` | `NOT NULL`, `INDEX([latitude, longitude])` | WGS84 GPS longitude (`-180` to `180`). |
| `title` | `VarChar(150)` | `NOT NULL` | Short summary of the incident. |
| `description` | `Text` | `NOT NULL` | Detailed description of road conditions. |
| `address` | `VarChar(255)` | `NOT NULL` | Human-readable street address or landmark. |
| `imageUrl` | `VarChar(500)` | `NULLABLE` | Public S3 bucket URL of uploaded photo evidence. |
| `expiresAt` | `DateTime` | `NULLABLE`, `INDEX` | Scheduled TTL expiration timestamp (extended on community confirmations). |
| `createdAt` / `updatedAt` | `DateTime` | Auto-managed | Creation and update timestamps. |

---

### 3.7 `user_confirm_events` (`UserConfirmEvent`) & `user_resolve_events` (`UserResolveEvent`)
Community veracity voting tables enforcing **at most one confirmation** and **at most one resolution vote** per `(userId, eventId)` pair.

| Table | Unique Constraint | Foreign Keys | Role in Veracity Lifecycle |
| :--- | :--- | :--- | :--- |
| `user_confirm_events` | `@@unique([userId, eventId])` | `User (CASCADE)`, `Event (CASCADE)` | Records "Still there" votes; initial author vote is inserted transactionally upon event creation. Extends `Event.expiresAt` and increases `veracityScore`. |
| `user_resolve_events` | `@@unique([userId, eventId])` | `User (CASCADE)`, `Event (CASCADE)` | Records "No longer there / Resolved" votes; reduces net `veracityScore` and transitions the event to `RESOLVING` and `EXPIRED`. |

---

## 4. Migrations & Seeding Commands

```bash
# Generate typed Prisma Client after schema inspection
pnpm exec prisma generate

# Apply pending migrations in staging / production
pnpm exec prisma migrate deploy

# Production/staging: seed baseline event categories only
pnpm run seed

# Local/test: reset database and seed categories plus development accounts
pnpm run reset:db:test
```

Do not run `pnpm run seed:dev` in staging or production. The development seed creates fixed-password accounts, including `admin@dona.app`.
