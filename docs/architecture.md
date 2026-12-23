# Movari — Architecture

| Document | Details |
| --- | --- |
| Version | 0.47 |
| Status | Initial architecture draft; items marked **Proposed** are not final |
| Scope | Movari API (private demonstration backend) |
| Database | PostgreSQL 15 or later |
| Related documents | [Requirements](requirements.md) · [Business Rules](business-rules.md) · [Database](database.md) |

This document describes how the Movari API is organized and how its main technical concerns are handled. It records confirmed decisions and marks open items explicitly. The project base exists (`app.ts`, `server.ts`, dependencies and build configuration); the auth module, the company slice (listing, reading, creation, update, deletion, member listing, member invitations, leaving a company and member removal) and the invitation flow for the recipient (listing, acceptance and decline) are implemented, and the remaining business features are not implemented yet.

## 1. Context

- The API is private: it serves the private demonstration client and is not an open API for third-party requests. A separate public API, if ever created, would be a different project surface.
- No URL versioning is used (confirmed). Endpoints use the `/api` prefix (confirmed); Swagger UI stays at `/docs`, outside `/api`.
- The MVP runs as a single instance. Temporary codes, idempotency keys and rate-limit counters are held in application memory and are lost on restart (accepted).
- PostgreSQL 15+ is accessed with explicit SQL through `pg`. No ORM.

## 2. Layers and project structure

| Layer | Responsibility |
| --- | --- |
| Routes | Declare paths, attach middleware and call controllers. No business logic. |
| Controllers | Translate HTTP input/output, choose status codes, call a service or a repository. |
| Services | Optional. Used when a use case needs a transaction, multiple repositories or non-trivial rules. Simple cases may go from controller to repository. |
| Repositories | Execute SQL and map rows. Never decide business rules. Accept a pool or a transaction client. |
| Middleware | Authentication, validation, idempotency, rate limiting and central error handling. |
| Errors | Typed error classes (section 3). |
| Config | Environment parsing and validation at startup. |
| Database | Connection pool and transaction helper. |

**Layout** (feature modules, confirmed):

```
movari-api/
  docs/
  migrations/
  scripts/migrate.ts
  tests/
  src/
    app.ts
    server.ts
    configs/
      env.ts
      cors-options.ts
    database/
      pool.ts
      transactions.ts
      events.ts
    errors/
    middlewares/
      error-handler.middleware.ts
      json-parser.middleware.ts
      not-found.middleware.ts
      validate-body.middleware.ts
      validate-params.middleware.ts
    constants/
      database.constants.ts
    types/
      AppEnvironment.ts
      Company.ts
      CompanyMember.ts
      QueryOptions.ts
      Transaction-callback.ts
      User.ts
    utils/
      logger.ts
      string-utils.ts
    modules/
      auth/
        auth.routes.ts
        auth.controllers.ts
        auth.services.ts
        auth.repositories.ts
        auth.middleware.ts
        auth.schemas.ts
        auth.validate.ts
        auth.constants.ts
        auth.types.ts
      companies/
        companies.routes.ts
        companies.controllers.ts
        companies.services.ts
        companies.repositories.ts
        companies.schemas.ts
        companies.validate.ts
        companies.types.ts
      invitations/
        invitations.routes.ts
        invitations.controllers.ts
        invitations.repositories.ts
        invitations.schemas.ts
        invitations.validate.ts
        invitation.types.ts
      health/
        health.routes.ts
      products/
        products.routes.ts
        products.controllers.ts
        products.services.ts
        products.repositories.ts
        products.schemas.ts
        products.validate.ts
      ...
  package.json
  tsconfig.json
  tsconfig.test.json
  jest.config.js
  eslint.config.js
  .env.example
```

`src/` is the compiled source root (`rootDir`); `dist/` is generated. `migrations/` holds the numbered SQL files, `tests/` holds the Jest suite and `scripts/` holds tooling that runs outside the application; none of them is compiled into the build. Each feature lives in its own folder under `src/modules/`, and every file is prefixed with the feature name. This avoids generic names such as `service.ts` and makes imports explicit. The feature folders cover auth, users, companies, members, invitations, categories, products and movements, plus a health route. A service file is created only when justified; it is not mandatory per feature.

**Imports** (confirmed): imports across modules or layers use the `#...` aliases declared in `package.json` `imports`; relative imports inside `src/` include the `.js` extension (NodeNext). Jest's `moduleNameMapper` maps the aliases and the relative `.js` paths to their TypeScript sources. Named exports are used in module files that can hold more than one item (for example `auth.middleware.ts` exports `requireAuth` by name); a default export is reserved for a file with a single concrete export.

**Resource loading and not found** (confirmed): a lookup returns the row or throws `NotFoundError`; helpers such as `getProductOrFail(id)` live in the service or repository, so controllers never repeat an existence check before fetching. Middleware does not run existence-only checks. A loader is used only when several handlers need the same row; it loads the row once and attaches it to the request. Company-scoped lookups verify membership as part of the same operation. State-changing operations (stock movements, reversals, product removal and restoration) load and lock the row inside the transaction instead of trusting a value attached earlier. Single-statement writes may use `RETURNING` or the affected row count instead of a prior lookup.

**Validation** (confirmed): every module that accepts input has two files. `<feature>.schemas.ts` holds the Zod schemas for the module's operations. `<feature>.validate.ts` holds the middleware that applies them to body, params and query before the controller runs; a failed parse becomes `BadRequestError` carrying a single message, because the error body has only `code` and `message`. Parsed values are exposed through `res.locals` instead of being assigned back to `req`, because `req.query` is a getter without a setter in Express 5; controllers read the validated values from `res.locals`. Modules without input (such as `health`) have neither file.

The body-validation logic is a shared factory, `validateBody(schema)`, in `src/middlewares/validate-body.middleware.ts`, and route params use the matching factory `validateParams(schema)` in `src/middlewares/validate-params.middleware.ts`. `validateParams` parses `req.params` and stores the result in `res.locals.params`; route params arrive as strings, so schemas that expect numbers coerce them and still reject non-integers, zero and negatives. A module's `<feature>.validate.ts` only instantiates the factories with its schemas and exports named middlewares (for example `validateRegister`), so routes stay free of inline validation and every module reuses the same parsing/error behaviour.

**Types** (confirmed): shared public entity types live in `src/types/` (for example `User`, with the public account fields). Module-only types live in `<feature>.types.ts` (for example `UserRow`, which adds `passwordHash` and `passwordChangedAt`). Types inferred from Zod schemas (for example `RegisterInput`, `LoginInput` and `TokenPayload`) are exported by `<feature>.schemas.ts`. The criterion is where the type is consumed, not which table it maps: types used across modules are shared, types that expose credentials or module internals stay in the module.

**npm scripts** (confirmed; `package.json` holds the authoritative list and `package-lock.json` is committed):

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `tsx watch --conditions=development src/server.ts` | Development server with reload, resolving TypeScript sources |
| `build` | `tsc -p tsconfig.json` | Compile `src/` to `dist/` |
| `start` | `node dist/server.js` | Run the compiled build |
| `build:start` | `npm run build && npm start` | Build and run the compiled server |
| `typecheck` | `tsc -p tsconfig.test.json --noEmit` | Check the types of `src/`, `tests/` and `scripts/` |
| `lint` | `eslint .` | Lint the project |
| `lint:fix` | `eslint . --fix` | Lint and apply safe fixes |
| `test` | `jest` | Run the suite once |
| `test:watch` | `jest --watch` | Run the suite in watch mode |
| `test:coverage` | `jest --coverage` | Run the suite with a coverage report |
| `verify` | `npm run typecheck && npm run lint && npm run test` | Single command used by the pre-push hook and CI |

Coverage is run on demand through `test:coverage` and is not part of `verify`, because it is slower and does not change pass or fail. There is no `clean` script: `dist/` is disposable, and stale files can be deleted manually in the rare case they matter at this project size.

**Module resolution** (confirmed): development runs the TypeScript sources and production runs the compiled JavaScript, selected through Node subpath imports with two conditions. The `package.json` map defines a direct alias for a single cross-cutting file, folder aliases for shared folders and one pattern per feature module:

```json
"imports": {
  "#env": {
    "development": "./src/configs/env.js",
    "default": "./dist/configs/env.js"
  },
  "#database/*": {
    "development": "./src/database/*.js",
    "default": "./dist/database/*.js"
  },
  "#errors/*": {
    "development": "./src/errors/*.js",
    "default": "./dist/errors/*.js"
  },
  "#middlewares/*": {
    "development": "./src/middlewares/*.js",
    "default": "./dist/middlewares/*.js"
  },
  "#utils/*": {
    "development": "./src/utils/*.js",
    "default": "./dist/utils/*.js"
  },
  "#types/*": {
    "development": "./src/types/*.js",
    "default": "./dist/types/*.js"
  },
  "#constants/*": {
    "development": "./src/constants/*.js",
    "default": "./dist/constants/*.js"
  },
  "#health/*": {
    "development": "./src/modules/health/health.*.js",
    "default": "./dist/modules/health/health.*.js"
  }
}
```

The granularity follows the target. A single file imported across the codebase gets a direct alias (`#env`). A folder that holds several files gets a folder alias (`#database/*`, `#errors/*`, `#middlewares/*`, `#utils/*`, `#types/*`, `#constants/*`). Each feature module gets one pattern whose target repeats the feature prefix, so `#health/routes` resolves to `health.routes.ts`; a new module adds its own pattern.

Shared constants used across modules live in `src/constants/` and are imported through `#constants/*`; feature-specific constants stay in `<feature>.constants.ts`. `database.constants.ts` holds `MAX_ID` (`2_147_483_647`, the PostgreSQL `INTEGER` upper bound), used to cap positive id schemas so out-of-range values fail validation as 400 instead of reaching PostgreSQL as overflow errors; schemas with positive integer ids (`companyParamsSchema.id`, `memberSchema.userId`, `inviteParamsSchema.id`) apply `.max(MAX_ID)`, and `tokenPayloadSchema.sub` checks the same bound. The name is generic because the bound applies to any `INTEGER` id column (user, company, invitation, category, product), not only user ids. The same file also holds the shared row-column fragments `MEMBER_ROW_COLUMNS` (from `company_members`) and `COMPANIES_ROW_COLUMNS` (from `companies`), reused by the companies and invitations repositories so the SQL aliases stay consistent across modules.

Code imports through the aliases, for example `import { getPort } from '#env'`, `import { NotFoundError } from '#errors/http-errors'`, `import { errorHandler } from '#middlewares/error-handler.middleware'` and `import healthRouter from '#health/routes'`. With `--conditions=development`, `tsx` resolves them to `src/`; plain `node` uses `default` and resolves them to `dist/`. Third-party packages and files not covered by an alias keep relative imports.

Requirements for this wiring:

- `tsconfig.json` needs `"customConditions": ["development"]` (valid with `NodeNext`) so the compiler resolves the aliases during `typecheck` and `build`.
- Jest resolves the aliases through `moduleNameMapper` in `jest.config.js`, because its CommonJS resolver does not apply the `imports` map; `customExportConditions` alone is not enough.
- A folder alias requires an explicit file; a bare `#errors` would need an `index.ts` barrel, which is not used.
- The package stays CommonJS (no `"type": "module"`). ESM would require explicit `.js` in the specifiers and makes the `src`/`dist` mapping stricter.
- The condition name is chosen by the project; it must match in the `imports` map and in the `--conditions` flag.
- Aliases are declared once in `package.json`; a new top-level folder or feature needs a new entry, while new files inside an existing folder are covered by its pattern.

The migration runner lives at `scripts/migrate.ts`, outside `src/`, so it is never compiled into `dist/`. It is invoked with `tsx` through `npm run db:migrate`, and `tsconfig.test.json` includes `scripts/` so the tooling is still type-checked.

## 3. Error handling

Errors are thrown as classes. `AppError` is the base class: it stores the application `code`, derived from the class name in screaming snake case (`BadRequestError` becomes `BAD_REQUEST_ERROR`), and logs the error when it is created, using the optional log level (default `error`). `HttpError` extends `AppError` and adds the HTTP `status`. Errors returned to clients extend `HttpError`; database errors extend `AppError` directly and are never sent with a status. Configuration errors extend `Error` directly and derive the `code` the same way: they are independent of `AppError` so that `configs/env.ts` does not depend on the logger, which itself depends on the environment.

| Class | Parent | Status | Code |
| --- | --- | ---: | --- |
| `BadRequestError` | `HttpError` | 400 | `BAD_REQUEST_ERROR` |
| `UnauthorizedError` | `HttpError` | 401 | `UNAUTHORIZED_ERROR` |
| `ForbiddenError` | `HttpError` | 403 | `FORBIDDEN_ERROR` |
| `NotFoundError` | `HttpError` | 404 | `NOT_FOUND_ERROR` |
| `ConflictError` | `HttpError` | 409 | `CONFLICT_ERROR` |
| `TooManyRequestsError` | `HttpError` | 429 | `TOO_MANY_REQUESTS_ERROR` |
| `ConfigurationError` | `Error` | — | `CONFIGURATION_ERROR` |
| `EnvironmentVariableError` | `ConfigurationError` | — | `ENVIRONMENT_VARIABLE_ERROR` |
| `DatabaseError` | `AppError` | — | `DATABASE_ERROR` |
| `DatabaseConnectionError` | `DatabaseError` | — | `DATABASE_CONNECTION_ERROR` |
| `DatabaseQueryError` | `DatabaseError` | — | `DATABASE_QUERY_ERROR` |

- Validation failures (Zod) are converted to `BadRequestError` by the module's `<feature>.validate.ts` middleware, built from `<feature>.schemas.ts` (section 2).
- The central error middleware returns `{ "code": "...", "message": "..." }` (confirmed) and handles only `HttpError`; any other error becomes the generic 500 response.
- Concrete errors receive a single message string, never an object: `throw new BadRequestError('Product name is required')`. The class hierarchy defines `code` and `status`; only `AppError` also accepts the optional log level.
- Unexpected errors become a generic 500 response with code `INTERNAL_ERROR`; the real cause is logged, never returned.
- Every reversal failure returns the same generic message regardless of cause; details go to the log only (BR-REV-015).
- A repeated idempotency key returns status 409 with code `IDEMPOTENCY_KEY_REUSED`, raised by a dedicated `ConflictError` subclass.

## 4. Database access and transactions

- A single `pg.Pool` is created lazily on first use from `DATABASE_URL` (validated by `configs/env.ts`) and reused, with a five-second connection timeout. Pool-level errors are logged by the `error` listener instead of crashing the process.
- `withTransaction(callback)` acquires a client, runs `BEGIN`, passes the client to the callback and commits when the callback resolves, returning its value. When the callback throws, it rolls back and logs the error: `AppError` subclasses (custom and domain errors) are rethrown unchanged, so `HttpError` statuses reach the central error handler, while any other error becomes a `DatabaseQueryError` with the message `DATABASE_TRANSACTION_ERROR: <original message>` (generic 500). The client is always released. The `Result` type was removed; the helper returns the callback value directly.
- Repositories accept either the pool or the transaction client, so a use case can compose several writes atomically.
- Product rows involved in a movement or reversal are locked with `SELECT ... FOR UPDATE` in ascending `id` order to avoid deadlocks.
- Timestamps come from `clock_timestamp()` in the database, after locks are acquired where ordering matters (OD-023).
- SQL is written explicitly. No query builder or ORM is adopted.

## 5. Migrations

A migration is a versioned SQL script that changes the database schema. Applying migrations in order, from an empty database, must reproduce the complete schema; the runner records which files were already applied.

The approach is confirmed: numbered SQL files applied by a small runner invoked through `npm run db:migrate`. The runner lives in `scripts/migrate.ts`, uses `pg` and its own tracking table (`schema_migrations`), and needs no migration library or ORM. It is tooling, not part of the application, so it is not included in the build.

- Files are ordered and are never edited after being applied; any change becomes a new migration.
- The runner applies pending files in order and records each one.
- The same mechanism prepares the test database and CI.
- Migrations are forward-only: corrections are made with new migrations (confirmed).
- The runner reads `DATABASE_URL` through `configs/env.ts`, so the same validation applies. Loading `.env.test` with `--env=test` is planned together with the test database split and is not implemented yet.
- Runner behaviour: it ensures the tracking table exists, reads `migrations/*.sql`, sorts by filename and skips the ones already recorded. Each pending file runs inside its own transaction with the tracking insert; on failure the transaction rolls back, the runner stops and exits non-zero. Only whole files are transactional, so statements that cannot run inside a transaction (such as `CREATE INDEX CONCURRENTLY`) are avoided in the initial schema.

A migration library would add a dependency and its own conventions for a small, explicit schema. An ORM would hide the SQL needed for row locks, composite foreign keys and partial indexes. Neither is adopted.

Language of the runner (confirmed): TypeScript, executed with `tsx` through `npm run db:migrate`. The project already uses TypeScript, the runner shares the environment parsing and `pg` types, and `tsconfig.test.json` type-checks it. The runner stays outside `src/` and outside the build.

## 6. Configuration

- Configuration comes from environment variables, validated with Zod in `configs/env.ts`; a missing or invalid value stops the process through `EnvironmentVariableError`.
- Implemented variables:
  - `APP_ENV`: `production`, `development` or `test` (case-insensitive); defaults to `production`.
  - `PORT`: integer from 1 to 65535; defaults to 3000.
  - `DATABASE_URL`: `postgres://` or `postgresql://` URL; read when the pool is created.
  - `JWT_SECRET`: required, minimum 64 characters.
  - `CORS_ORIGIN`: required, one or more comma-separated URLs; split, trimmed, empty items discarded, each validated, normalized to `URL.origin` (removing trailing slash, path, query and hash) and deduplicated. An empty list is invalid.
- Planned variables (confirmed names): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `IDEMPOTENCY_TTL_MS`.
- `.env` is local and ignored by version control. `.env.example` documents the variables in use and is committed, growing with each feature. `package-lock.json` is committed so installs are reproducible.
- Environment loading uses `process.loadEnvFile()` on Node 24; `dotenv` is not used. Loading happens inside `configs/env.ts` before Zod parses the values, so module import order does not affect it. Existing environment variables are not overwritten by `.env`.
- A single `DATABASE_URL` is used for now; tests also read it from `.env`. Test cleanup is destructive; before development and test data need to coexist, a separate test variable or Neon branch is required.
- Secrets are never logged or returned.

## 7. Authentication and security

Confirmed:

- The first auth slice covers register, login, logout and `me`. Email verification, password change/recovery and account deletion are deferred; temporary codes will live in memory with the durations and attempt limits in BR-USR-012 to BR-USR-015.
- Registration (`POST /api/auth/register`) responds 201 with `{ user }` and sets the session cookie immediately (auto-login). Password recovery, when implemented, also establishes a new authenticated session. Logout only clears the cookie and does not require an authenticated session.
- Passwords are hashed with Argon2id.
- Authentication uses a signed JWT in an `HttpOnly` cookie, valid for seven days, renewed at most once per day when `iat` is older than 24 hours.
- The JWT payload is `{ sub, pwdAt }`: `sub` is the user id as a string; `pwdAt` is `users.password_changed_at` in epoch milliseconds. On each request the server checks that the account still exists, the authorization, and that `pwdAt` equals the current column value. Equality on the exact millisecond value avoids the one-second resolution window of comparing `iat`.
- Logout removes the cookie. Password change or recovery sets `password_changed_at`, invalidating older tokens; the session that made the change receives a new token.
- Cookie name and attributes are shared constants used by both `res.cookie` and `res.clearCookie`, so the clearing path always matches the setting path.

Security specifics (confirmed):

| Topic | Decision |
| --- | --- |
| Cookie name | `movari_token` |
| Cookie attributes | `HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/api`, max age of seven days (604800 seconds) |
| Local HTTPS | `Secure` stays enabled in every environment; local development uses `localhost`, where modern browsers accept Secure cookies over http. A different local host requires real HTTPS (mkcert or a development proxy). |
| CSRF | `SameSite=Lax` plus an explicit CORS allowlist; the residual risk (same-site subdomain or legacy browser) is documented and accepted |
| CORS | Exact origins from `CORS_ORIGIN` (multiple allowed, no wildcard), `credentials: true`, methods `GET, POST, PATCH, DELETE`, allowed headers `Content-Type` and `Idempotency-Key` |
| Email normalization | Trim and lowercase before storing and looking up; Zod applies the same normalization to input before validating the email format (confirmed) |
| Password policy | Minimum 8 and maximum 72 characters, no composition rules |
| Password hashing | Argon2id with 19 MiB of memory (19456 KiB), 2 iterations and parallelism 1 as the initial parameters |
| Rate limits | Codes: 3 attempts per minute. Login: 10 per minute per IP and normalized email. Registration: 5 per hour per IP. Authenticated requests: 120 per minute per user |
| Rate-limit placement | Limiters are attached per route, not globally; login keys the limit by IP plus normalized email, registration by IP. Exceeding a limit returns 429 in the `{ code, message }` shape |
| Rate-limit implementation | `express-rate-limit` with its in-memory store; single instance |
| Transport | HTTPS in production behind a reverse proxy; `app.set("trust proxy", 1)` when behind one proxy so the rate limit sees the client IP |

Registered HTTP slice (implemented): the auth router is mounted at `/api/auth`. `POST /register` returns 201 `{ user }` and sets the cookie. `POST /login` returns 200 `{ user }` and sets the cookie; an unknown email and a wrong password both return 401 `Invalid email or password`, and unknown emails still run a dummy Argon2id verification so response time does not reveal account existence. `POST /logout` returns 204 and clears the cookie with the shared options; it needs no authentication and no body. `GET /me` is protected by `requireAuth` and returns 200 `{ user }`. Invalid bodies return 400, duplicate emails return 409 `Email already in use`, and an invalid, expired or revoked session returns 401 `Invalid or expired session`. Controllers only translate HTTP input/output and do not catch errors: Express 5 forwards async rejections to the central error handler.

Rate-limit implementation (implemented in `auth.rate-limiters.ts`, attached per route): `registerLimiter` allows 5 registrations per hour per IP and runs before body validation, so every attempt counts toward the limit. `loginLimiter` allows 10 attempts per minute per IP plus normalized email and runs after `validateLogin`, reading the normalized email from `res.locals.body`; keys combine `ipKeyGenerator(req.ip)` (IPv6 clients grouped by `/56`) with the email. Exceeding a limit passes a `TooManyRequestsError` to the central error handler, producing 429 `{ code, message }`; draft-8 `RateLimit` and `RateLimit-Policy` headers are sent. The 120-per-minute per-user limit (`authenticated-rate-limit.middleware.ts`) is attached per authenticated route after `requireAuth`, so `res.locals.user.id` is always available as the key; it is used by `/api/auth/me` and by company creation, update and deletion.

Companies HTTP slice (implemented): the companies router (`#companies/routes`) is mounted at `/api/companies`. `POST /api/companies` runs `requireAuth`, the 120-per-minute authenticated limiter, `validateCompany`, `requireIdempotencyKey` and the controller. The body carries only `{ name }`: Zod strips unknown keys such as `ownerId`, and the owner always comes from `res.locals.user.id`. `companies.schemas.ts` enforces BR-CMP-002 (trim, 1 to 255 characters, letters from any script, combining marks, digits, spaces and the documented punctuation); an invalid body returns 400 `BAD_REQUEST_ERROR`. The service runs inside `withTransaction`, locks the owner's `users` row with `SELECT ... FOR UPDATE`, counts the owner's companies and compares the result with `maxCompanies`; at the limit it throws `ConflictError` (409 `CONFLICT_ERROR`, `Company limit reached.`) and the transaction rolls back. Locking the owner row serializes creations for the same owner under `READ COMMITTED`, so concurrent requests cannot exceed `maxCompanies` (BR-CMP-006). On success the company is inserted with the database defaults and the route returns 201 `{ company }` containing `id`, `ownerId`, `name`, `maxMembers` (default 10) and `createdAt`. A missing, invalid or expired session returns 401 `UNAUTHORIZED_ERROR`; exceeding the authenticated limit returns 429. Request idempotency is enforced on this route (section 8): after body validation, a missing or non-UUID `Idempotency-Key` returns 400 `BAD_REQUEST_ERROR`, a repeat of an in-progress or recently completed key returns 409 `IDEMPOTENCY_KEY_REUSED` without creating a company, a failed creation releases the key so the same key can be retried, and a successful key is held for one minute from completion.

`DELETE /api/companies/:id` runs `requireAuth`, the 120-per-minute authenticated limiter, `validateCompanyParams`, `validateCompany`, `requireIdempotencyKey` and the controller, in that order: malformed params, body or header are rejected before the idempotency key is touched. The path carries the company `id` (a positive integer, parsed by `validateParams` from `req.params` into `res.locals.params`; invalid values return 400 `BAD_REQUEST_ERROR`), and the body carries only `{ name }` as the deletion confirmation, validated with the same schema as creation (trimmed, then compared exactly with the stored name). The service runs inside `withTransaction`: it loads the user and the company with `findCompanyById(id, { client, forUpdate: true })`, so the confirmation check and the deletion are atomic against a concurrent rename or deletion. A company that does not exist or is owned by another user returns 404 `NOT_FOUND_ERROR` (`Company not found.`), so the route does not reveal whether the company exists to non-owners (BR-CMP-005, BR-CMP-007). A mismatched confirmation name returns 409 `CONFLICT_ERROR` (`Company name does not match.`) and keeps the company. On a match, `deleteCompanyById` must receive the transaction client (it throws `DatabaseError` without one) and deletes the company's dependent rows explicitly in foreign-key order: `stock_movement_items`, then `stock_movements.original_movement_id = NULL`, then `stock_movements`, `products`, `categories`, `company_members`, and finally `companies`, checking that the last delete affected exactly one row. This order is required because `stock_movement_items.product_id` and `stock_movements.original_movement_id` use `ON DELETE NO ACTION`; the explicit sequence permanently removes stock history, memberships and invitations (BR-CMP-008) inside the same transaction, so any failure rolls everything back. Success returns 204 with no body. Idempotency follows the same rule as creation: a failed deletion (400, 404 or 409) releases the key so the retry can succeed with the same key, and a successful deletion holds the key for one minute, after which the company is already gone and a new request returns 404.

`PATCH /api/companies/:id` runs `requireAuth`, the 120-per-minute authenticated limiter, `validateCompanyParams`, `validateCompany`, `requireIdempotencyKey` and the controller, in the same order as deletion. The path carries the company `id` validated as a positive integer; the body carries only `{ name }` validated with the same `companySchema` used by creation (trimmed, 1 to 255 characters, same allowed characters, unknown keys such as `ownerId` stripped). Because name is currently the only updatable field, update reuses `companySchema` and has no separate patch schema or `partial()` variant; an invalid body or id returns 400 `BAD_REQUEST_ERROR`. The service runs inside `withTransaction`, loads the company with `findCompanyById(id, { client, forUpdate: true })`, and returns 404 `NOT_FOUND_ERROR` (`Company not found.`) when the company does not exist, belongs to another user or the authenticated user is only a member: renaming is owner-only (FR-CMP-003, BR-MEM-011) and non-owners cannot distinguish missing from forbidden. On success `updateCompanyById` requires the transaction client, runs `UPDATE companies SET name = $2 WHERE id = $1 RETURNING ...`, throws `DatabaseError` if no row comes back, and the route returns 200 `{ company }` with the updated record. Idempotency follows the same rules as creation and deletion: a missing or non-UUID `Idempotency-Key` returns 400 after params/body validation, a failed update releases the key so the same key can be retried, and a completed update keeps the key for one minute, during which repeats return 409 `IDEMPOTENCY_KEY_REUSED` without applying a second update.

`POST /api/companies/:id/members` runs `requireAuth`, the 120-per-minute authenticated limiter, `validateCompanyParams`, `validateMember`, `requireIdempotencyKey` and the controller, in that order. The path carries the company `id` validated as a positive integer; the body carries only `{ userId }`, a positive integer for the registered user to invite (no string coercion; unknown keys such as `companyId` or `ownerId` are stripped), validated by `memberSchema`; invalid values return 400 `BAD_REQUEST_ERROR`. The service rejects `userId === ownerId` before the transaction with 409 `CONFLICT_ERROR` (`The company owner cannot be added as a member.`, BR-INV-004). Inside `withTransaction`, it locks the company with `findCompanyById(id, { client, forUpdate: true })`; a missing company, another owner or a requester who is only a member returns 404 `NOT_FOUND_ERROR` (`Company not found.`), so only owners can invite (BR-MEM-003). The invited user must exist (404 `NOT_FOUND_ERROR`, `User not found.`); the user lookup uses the transaction client without locking the user row because the company lock serializes invitations per company. `findCompanyMember` loads any `(company_id, user_id)` row together with an `expired` flag computed by the database (`expires_at <= clock_timestamp()`), avoiding clock skew between app and database: an `ACCEPTED` row returns 409 `User is already a member of this company.`; an unexpired `PENDING` row returns 409 `An invitation is already pending for this user.` (BR-INV-004, BR-INV-005); an expired `PENDING` row is deleted with `removeCompanyMember` inside the same transaction before a new invitation is inserted (BR-INV-012). The limit check counts `ACCEPTED` rows plus `PENDING` rows whose `expires_at` is in the future (BR-MEM-009) and returns 409 `Members limit reached.` when the count reaches `maxMembers`; the company row lock keeps the count and insert atomic under concurrent requests (BR-MEM-010). `insertCompanyMember` requires the transaction client and sets `expires_at` to `clock_timestamp()` plus the seven-day `MEMBER_INVITE_TTL_MS` constant (BR-INV-011). Success returns 201 `{ member }` with `id`, `companyId`, `userId`, `status` (`PENDING`), `invitedAt`, `expiresAt` and `joinedAt` (`null`). Idempotency follows the same rules as the other company routes: validation runs before the key is touched, a missing or non-UUID header returns 400, a failed invitation releases the key so the same key can be retried, and a successful invitation keeps the key for one minute, during which repeats return 409 `IDEMPOTENCY_KEY_REUSED`.

`GET /api/companies` runs `requireAuth`, the 120-per-minute authenticated limiter and the controller. It is read-only, so no `Idempotency-Key` is required or validated (BR-IDM-001). The controller calls `findAllCompanies(userId)` directly (no service wrapper, since the listing has no business rule beyond the query), which returns owned companies and companies where the user has an `ACCEPTED` membership (`LEFT JOIN company_members` on `status = 'ACCEPTED'`), excluding any pending invitation, expired or not (BR-CMP-005, FR-CMP-002). Each row includes a computed `role` (`OWNER` when `companies.owner_id = userId`, otherwise `MEMBER`) and results are ordered by `createdAt` ascending, then `id` ascending for a deterministic list. The route returns 200 `{ companies }`. `GET /api/companies/:id` validates the positive integer `id` with `validateCompanyParams` (400 on invalid values), also has no `Idempotency-Key`, and uses `fetchCompany` → `findCompanyForUser(companyId, userId)`: the same owner-or-accepted-member rule in a single query, returning the company with `role` or 404 `Company not found.` when the company is missing, belongs to someone else or is only linked by a pending/expired invitation. Both routes return 401 without a valid session and 429 when the authenticated limit is exceeded. `findOwnedCompany` remains the shared owner-only check for write operations (delete, update, invite).

`GET /api/companies/:id/members` runs `requireAuth`, the 120-per-minute authenticated limiter, `validateCompanyParams` and the controller; it is read-only, so no `Idempotency-Key` is required or validated. The controller calls `fetchCompanyMembers({ companyId, userId })`, which first reuses `fetchCompany` (owner-or-`ACCEPTED`-member check through `findCompanyForUser`) and throws 404 `Company not found.` for a missing company, a pending or expired invitee, an outsider or a member of another company; only then it calls `findAllMembers({ companyId, userId })`. That single query joins `company_members` to `companies` and returns, ordered by `invitedAt` ascending then `id` ascending: every stored row for the owner (both `ACCEPTED` members and `PENDING` invitations, including expired ones - "everything" per confirmed rule), and only `ACCEPTED` rows for an accepted member (the requester's own `ACCEPTED` status is confirmed with an `EXISTS` subquery, and the listed row must also be `ACCEPTED`). The company owner has no row in `company_members` and is therefore not listed. The route returns 200 `{ members }` with the `CompanyMember` shape, 400 for an invalid `id`, 401 without a valid session, 404 `Company not found.` when access is denied and 429 when the authenticated limit is exceeded. There is no separate `findCompanyAccess` helper: the access rule lives in `findCompanyForUser`, reused by `fetchCompany` for both `GET /api/companies/:id` and the member listing. `findCompanyForUser` accepts `QueryOptions` (`client`) and `fetchCompany` forwards them, so access checks can run on a transaction client.

`DELETE /api/companies/:id/members/me` runs `requireAuth`, the 120-per-minute authenticated limiter, `validateCompanyParams`, `requireIdempotencyKey` and the controller. It is the voluntary leave route (BR-MEM-006): `leaveCompany` runs inside `withTransaction`, calls `fetchCompany({ userId, companyId })` and rejects the owner with 409 `CONFLICT_ERROR` (`Company owner cannot leave their own company.`, BR-MEM-005); a user with no accepted access (outsider, pending or expired invitee, missing company) gets 404 `NOT_FOUND_ERROR` (`Company not found.`) from `fetchCompany` and their invitation row is not touched. An accepted member's row is deleted with `removeCompanyMember({ companyId, userId }, { client })`, which revokes access (BR-MEM-007) and releases a member slot (BR-MEM-010); success returns 204 with no body. Idempotency follows the other delete routes: validation runs before the key is touched, a failed request (400/404/409) releases the key so it can be retried, a successful leave keeps the key for one minute and a repeat returns 409 `IDEMPOTENCY_KEY_REUSED`.

`DELETE /api/companies/:id/members/:userId` runs `requireAuth`, the 120-per-minute authenticated limiter, `validateMemberParams` (both `id` and `userId` are positive integers up to `2147483647`), `requireIdempotencyKey` and the controller. `kickMember` runs inside `withTransaction`: it resolves the requester with `fetchCompany({ userId: ownerId, companyId }, { client })`, so an outsider, a pending invitee or a member of another company gets 404 `Company not found.`, while an accepted member of the company gets 403 `FORBIDDEN_ERROR` (`Only the company owner can remove members.`). The API has no custom roles (BR-MEM-001), but owner-only actions distinguish an authenticated member who already has access to the company (403) from users without access (404); `ForbiddenError` (403 `FORBIDDEN_ERROR`) stays in the error hierarchy for these permission checks. Once the requester is confirmed as owner, `userId === ownerId` returns 409 `CONFLICT_ERROR` (`Company owner cannot be removed.`, BR-MEM-005). The target is loaded with `findCompanyMember({ companyId, userId }, { client, forUpdate: true })`, so both `ACCEPTED` memberships and `PENDING` invitations (active or expired) can be removed; a missing row returns 404 `NOT_FOUND_ERROR` (`User not found.`). The row is deleted with `removeCompanyMember({ userId, companyId }, { client })`, revoking access (BR-MEM-007), releasing a member slot (BR-MEM-010) and preserving historical movements (BR-MEM-008); success returns 204 with no body. Idempotency follows the same rules as leaving: 400 on missing/invalid header after params validation, key released on failure, key kept for one minute after success and repeats return 409 `IDEMPOTENCY_KEY_REUSED`.

`GET /api/invitations` is the recipient-facing invitation route. The invitations router (`#invitations/routes`) is mounted at `/api/invitations` in `app.ts`; `GET /api/invitations` runs `requireAuth`, the 120-per-minute authenticated limiter and the controller `list`. It is read-only, so no `Idempotency-Key` is required or validated (BR-IDM-001), and it has no path params or body, so there is no 400 validation path. The controller takes `userId` from `res.locals.user.id` and calls `findAllInvitations(userId)` directly from the repository (no service wrapper, since the operation is a single query; `invitations.services.ts` is not used by this route). The query joins `company_members` to `companies` on `company_id`, reuses `MEMBER_ROW_COLUMNS` from `#constants/database.constants` plus `companies.name AS "companyName"`, and filters `user_id = userId`, `status = 'PENDING'` and `expires_at > clock_timestamp()` (database clock, avoiding skew). Accepted memberships (which have `expires_at IS NULL`), expired invitations, invitations for other users and invitations of other companies are therefore excluded (FR-INV-002, BR-INV-006). Results are ordered by `invited_at ASC, id ASC` and returned as 200 `{ invitations }` with items of type `CompanyMemberInfo` (`CompanyMember` plus `companyName`): `id`, `companyId`, `companyName`, `userId`, `status`, `invitedAt`, `expiresAt` and `joinedAt` (`null`). The owner list of pending invitations remains `GET /api/companies/:id/members`; cancelling a pending invitation remains `DELETE /api/companies/:id/members/:userId`. Missing/invalid session returns 401, exceeding the authenticated limit returns 429; the route uses the `#invitations/*` alias added to `package.json` and the Jest `moduleNameMapper`.

`POST /api/invitations/:id/accept` and `POST /api/invitations/:id/decline` run `requireAuth`, the 120-per-minute authenticated limiter, `validateInviteParams` (`id` is a positive integer up to `2147483647`, stored in `res.locals.params.id`) and `requireIdempotencyKey`, so invalid ids fail as 400 before the key is touched. The controllers take `userId` from `res.locals.user.id`: `accept` calls `acceptInvite({ userId, invitationId })` and returns 200 `{ invitation }` with the updated `CompanyMemberInfo` (`status: ACCEPTED`, `joinedAt` set, `expiresAt: null`, `companyName`, no `expired` field); `decline` calls `declineInvite({ userId, invitationId })` and returns 204 without a body. The invitation flow backs the member-facing side of FR-INV-003 and BR-INV-002/007/009/010/012.

`findInvitationById` selects `MEMBER_INFO_ROW_COLUMNS` plus `COALESCE(company_members.expires_at <= clock_timestamp(), FALSE) AS expired` (database clock, not the application clock), joins `companies` for `companyName`, looks up by `company_members.id` and, with `forUpdate`, adds `FOR UPDATE OF company_members` so only the membership row is locked, not the joined company row. `findValidInvitation` returns the row as `InvitationLookup` (`CompanyMemberInfo` plus `expired`) when it exists, belongs to the authenticated user and has `status = 'PENDING'`: a missing row and another user's row both throw 404 `NOT_FOUND_ERROR` `Invitation not found.` (BR-INV-007), and a row that is no longer `PENDING` throws 409 `CONFLICT_ERROR` `Invitation is no longer pending.` (an accepted membership cannot be declined; leaving is `DELETE /api/companies/:id/members/me`). It returns `expired: true` instead of throwing, because `withTransaction` rolls back on any thrown error: each service deletes an expired row with `removeCompanyMember` inside the transaction, lets the delete commit, and throws `ConflictError("Invitation has expired.")` only after `withTransaction` resolves (BR-INV-006, BR-INV-010, BR-INV-012). Active `PENDING` invitations already count toward `maxMembers` (BR-MEM-009, BR-MEM-010), so acceptance does not recheck the limit; deleting the expired row instead of accepting it is what keeps that slot accounting sound.

Both services run inside `withTransaction` and lock the invitation row with `{ client, forUpdate: true }`. `acceptInvite` calls `updateInvitationById({ invitationId }, { client })`, a single `UPDATE company_members SET status = 'ACCEPTED', joined_at = clock_timestamp(), expires_at = NULL WHERE id = $1 RETURNING ...` (database clock satisfies `joined_at >= invited_at` and `ck_company_members_status_dates`; `companyName` comes from a correlated subquery on `companies`); the repository requires a transaction client and throws `DatabaseError` when no row is updated. `declineInvite` deletes the row with `removeCompanyMember({ companyId, userId }, { client })`, releasing the reserved slot. `FOR UPDATE OF company_members` serializes concurrent accept/accept, decline/decline and accept/decline: the waiting transaction re-reads the committed row and gets 409 `Invitation is no longer pending.` when it was accepted or 404 `Invitation not found.` when it was deleted. Idempotency follows the other state-changing routes: missing/invalid key 400 after params validation, key released on any failure (including 404 and 409) so the same key can be retried, key kept for one minute after 200/204, and repeats return 409 `IDEMPOTENCY_KEY_REUSED`.

Session risk acceptance (MVP): the seven-day token with daily renewal is a sliding inactivity timeout, not an absolute session limit. `pwdAt` only revokes tokens on password change; a stolen token in active use keeps renewing. Rate limits protect credential attacks, not stolen sessions, so the blast radius depends on per-route ownership and membership checks. The seven-day lifetime is accepted for this MVP (portfolio scope); an absolute session cap or server-side revocation is a later improvement if the product grows.

Account enumeration risk acceptance (MVP): registration returns 409 `Email already in use` for an existing email, so the endpoint reveals whether an address is registered. The login path does not leak the same information because unknown emails still run a dummy Argon2id verification and the error is generic. The registration limiter (5 per hour per IP) raises the cost but does not remove the channel, since an attacker can rotate IPs. This is accepted until email verification and SMTP exist; hiding the result then depends on the verification flow, not on the status code.

## 8. Idempotency

Confirmed design:

- The client sends an `Idempotency-Key` UUID on state-changing authenticated requests. The header is validated before any handler runs; a missing or malformed value returns 400 `BAD_REQUEST_ERROR`. Read requests, login, logout and unauthenticated requests are excluded.
- Keys are scoped per user (`userId:key`) and stored in memory with a one-minute lifetime after success; the in-progress state prevents concurrent duplicates.
- The middleware runs after `requireAuth` and route body validation, before the asynchronous controller, and marks the key as in progress synchronously, checking and storing without an `await` in between. An existing key that is in progress or completed and not expired is rejected as a repeated request (409 `IDEMPOTENCY_KEY_REUSED`) without executing the operation. The rejected request must not modify or delete the existing entry and registers no completion tracking of its own.
- The request that acquires the key registers one completion listener (`finish`, once) before calling the next handler. When the response finishes with a status below 400, the key is marked completed and its expiry is reset to the finish time plus one minute, and repeats in that period are rejected. When the response finishes with status 400 or above, the entry is deleted immediately, releasing the key so the same operation can be retried with the same key (BR-IDM-004).
- A transport close or client abort before `finish` does not release the key. The entry stays in progress until its expiry; only an actual HTTP response completes or releases it.
- Every entry, including in-progress ones, carries an expiry timestamp. A periodic in-memory sweep (`setInterval`, unreferenced so it does not keep the process alive) removes expired entries, and a lookup also treats an entry past its expiry as absent before the sweep runs.
- Keys are lost on restart and are not shared across instances.

Confirmed: the repeated-request response uses status 409 with code `IDEMPOTENCY_KEY_REUSED` raised by a dedicated `ConflictError` subclass; the original result is not returned. The message distinguishes a key still being processed from one whose operation already completed successfully.

Status (implemented and wired): `src/middlewares/idempotency.middleware.ts` is attached to `POST /api/companies` after `validateCompany`, to `DELETE /api/companies/:id` and `PATCH /api/companies/:id` after `validateCompanyParams` and `validateCompany`, and to `POST /api/companies/:id/members` after `validateCompanyParams` and `validateMember`, before the controller, and is covered by middleware unit tests and company route tests. Every future authenticated state-changing route must include `requireIdempotencyKey` after its validation middleware and before the controller. The header is documented in `docs/openapi.yaml`; read routes, auth register/login/logout and logout stay excluded.

## 9. Movements and reversals

- A movement contains 1 to 100 operations and is atomic.
- Entries are processed before exits for each product, regardless of submission order.
- Involved products are locked and the balance is validated; negative stock is rejected.
- A reversal is a new `stock_movements` row with `original_movement_id` set; the original is never changed.
- Only two situations skip an operation (both confirmed): the product is currently removed, or its latest restoration is at or after the original movement timestamp. Any other failure aborts the whole reversal with a generic error.
- Skipped operations are not stored as items and are not listed in the reversal response; the client displays only the operations actually applied. They remain identifiable by comparing the original items with the applied inverse items (confirmed).

## 10. Testing

- Jest and Supertest, against a real PostgreSQL test database (Neon only for tests, per the stack decision).
- The tooling configuration exists: `jest.config.js` (ts-jest, diagnostics off, `customExportConditions` for the development import condition) and `eslint.config.js` (flat config with `typescript-eslint`). `tsconfig.test.json` overrides the parent `exclude` so `tests/` is type-checked.
- Tests are written in TypeScript (confirmed). Type checking is a separate step using `tsc --noEmit` with `tsconfig.test.json`, so Jest can run without type diagnostics; the pre-push hook and CI run both.
- Tests read the database configured in `.env`; cleanup is destructive. A separate test variable or Neon branch is required before development and test data need to coexist.
- Migrations run before the suite; each test starts from a known state. Two cleanup strategies are allowed and chosen per test: truncating the tables between tests (the default) and wrapping a test in a transaction that is rolled back (only when it is safe and useful). Tests that need real concurrency use independent connections and are not wrapped in a single transaction (confirmed).
- Unit tests cover isolated rules that do not need a database.
- The current suite covers unit tests (error hierarchy and codes including `IdempotencyKeyReused` (409 `IDEMPOTENCY_KEY_REUSED`), environment parsing, string utilities, auth schemas, auth validation, `companySchema` and `companyParamsSchema`) and HTTP behaviour without a database (health at `/api/health`, unknown route, malformed JSON, error-handler contract, the authenticated rate limiter with 120 requests per minute per user and the 429 shape, and the idempotency middleware with Supertest and direct middleware calls: missing and non-UUID header 400, repeat after success 409 `IDEMPOTENCY_KEY_REUSED`, concurrent and later repeats while in progress, per-user key scoping, failure release and retry with the same key, one-minute retention measured from completion, and transport close without `finish` keeping the key until expiry). Against the configured test database it covers auth repositories, auth services (registration, login, session validation and renewal, password-change invalidation), the `requireAuth` middleware with Supertest (missing/invalid cookie, `res.locals.user`, renewal cookie), the auth controllers, transaction semantics (`withTransaction` commit, `AppError` rethrow with rollback, and `DatabaseQueryError` wrapping), company services (creation, limit, missing owner, concurrent creations; update returning the persisted company and 404 for missing company or non-owner; deletion returning `void`, 404 for missing company or non-owner, 409 for mismatched name, and full cascade removal of memberships, categories, products, movements, reversal references and items) and the mounted `/api/auth` and `/api/companies` routes end to end: auth register, login, logout and me with the `{ user }` envelope, cookie attributes, 400/401/409 and register/login 429 limits; company creation with the `{ company }` envelope, owner from the session, 400/401/409, limit rollback, the authenticated rate-limit headers, missing and invalid `Idempotency-Key` returning 400 without creating a company, repeated key returning 409 `IDEMPOTENCY_KEY_REUSED` without duplicating, failed creation releasing the key for retry, and per-user key scoping; company deletion returning 204 without a body, 400 for missing/invalid `Idempotency-Key`, missing `name` or invalid `id` without deleting, 404 for a missing company or another owner, 409 for a mismatched confirmation name, failure releasing the key for a successful retry, and a repeated key after success returning 409 `IDEMPOTENCY_KEY_REUSED`; company update returning 200 with the `{ company }` envelope, trimmed name and unknown keys stripped, 400 for invalid id, body or header (without consuming the key when validation fails first), 401 without a session, 404 for a missing company, another owner or an accepted member, key released after a failed request, and a repeated key after success returning 409 `IDEMPOTENCY_KEY_REUSED` without applying a second update. Company member invitation covers pending invitation creation with the `{ member }` envelope and seven-day expiry, 401, 400 for invalid id, body or header (without consuming the key when validation fails first), 404 for a missing company, another owner, a member-only requester or an unknown invited user, 409 for inviting the owner, an already accepted member, an unexpired pending invitation or the member limit (accepted members count), replacing an expired pending invitation, key release after failure, repeated key returning 409 `IDEMPOTENCY_KEY_REUSED`, concurrent enforcement of `maxMembers`, and removal of pending invitations when the company is deleted; `memberSchema` rejects missing, string, boolean, array, zero, negative, fractional and null `userId` values without coercion. Company listing and reading cover `findAllCompanies` (owned and accepted-member companies with roles, exclusion of pending and expired invitations, unrelated companies and empty results) and `fetchCompany` (role `OWNER` for the owner, `MEMBER` for an accepted member, 404 for missing companies, another owner's company, pending invitations and expired invitations); the mounted routes cover `GET /api/companies` and `GET /api/companies/:id` with the `{ companies }` and `{ company }` envelopes including `role`, 200 for owner and accepted member, 400 for invalid ids (non-numeric, zero, negative, fractional and above `2147483647`), 401, 404 without leaking company existence, and 200 without any `Idempotency-Key` header or with a malformed one. Member listing covers `findAllMembers` (all `ACCEPTED` and `PENDING` rows for the owner, only `ACCEPTED` rows for an accepted member with the owner and pending invitees absent, dates as `Date` objects without an `expired` field, and an empty list for a company without rows), `fetchCompanyMembers` (empty list for the owner of an empty company; 404 `Company not found.` for pending invitees, outsiders and missing companies) and the mounted `GET /api/companies/:id/members` route: 200 `{ members }` for the owner with accepted members and pending invitations, 200 only with accepted members for an accepted member, 200 `{ members: [] }` for an empty company, 404 for pending invitees, outsiders, members of other companies and missing companies, 401 without or with an invalid session, 400 for invalid ids, and 200 with a malformed `Idempotency-Key` header ignored. Leaving and member removal cover `leaveCompany` (accepted member leaves and loses access, leaving twice returns 404, a slot is released so a new invitation succeeds, owner gets 409, pending/expired invitees, outsiders and missing companies get 404 without deleting invitations) and `kickMember` (owner removes accepted members and active or expired pending invitations, owner removing themselves gets 409, accepted members attempting to remove another member or themselves get 403 without deleting rows, pending invitees, outsiders and members of other companies get 404 `Company not found.`, missing company gets 404 `Company not found.`, non-member or unknown targets get 404 `User not found.`), plus the mounted `DELETE /api/companies/:id/members/me` and `DELETE /api/companies/:id/members/:userId` routes: 204 without a body, access revoked in `GET /api/companies/:id` and `GET /api/companies`, pending invitations removable, 401 without or with an invalid session, 400 for invalid company or user ids (`abc`, `0`, `-1`, `1.5`, `2147483648`) without consuming a valid key, 400 for missing or malformed `Idempotency-Key`, key release after failed requests so the same key succeeds on retry, 409 `IDEMPOTENCY_KEY_REUSED` on repeated success, owner/requester/target errors, and `/me` not captured by the `:userId` route. Invitation listing covers `findAllInvitations` (only the user's pending, unexpired invitations with `companyName`, exclusion of accepted memberships, expired invitations and other users' invitations, `Date` fields without `expired`, `invitedAt` ascending order with `id` tie-breaker, and an empty list) and the mounted `GET /api/invitations` route: 200 `{ invitations }` with `CompanyMemberInfo` fields including `companyName`, ordering, empty list, 401 without or with an invalid session, the authenticated rate-limit header, and 200 with a malformed `Idempotency-Key` header ignored. Invitation acceptance and decline cover `findInvitationById` (pending, expired, accepted and missing rows, `companyName`, dates as `Date`, `expired` flag from the database clock, and `forUpdate` inside a transaction), `updateInvitationById` (accepts only the target row with `status: ACCEPTED`, `joinedAt` set, `expiresAt: null`, leaves other invitations untouched, requires a transaction client and throws `DatabaseError` for a missing row), `findValidInvitation` (active and expired pending rows flagged correctly, 404 `Invitation not found.` for missing or another user's invitation, 409 `Invitation is no longer pending.` for an accepted row), `acceptInvite` (acceptance granting access and removing the invitation from the pending list, acceptance at the last reserved slot with the limit still enforced afterwards, 409 for already accepted rows without changing the row, 409 `Invitation has expired.` with the expired row deleted and no access granted, 404 without touching rows, and two concurrent accepts where only one succeeds), `declineInvite` (row deletion with access denied and slot freed so a new invitation succeeds, 409 `Invitation has expired.` with the row deleted, 409 for an accepted membership without removing it, 404 without deleting rows, and a concurrent accept/decline pair keeping a consistent state), and the mounted `POST /api/invitations/:id/accept` and `POST /api/invitations/:id/decline` routes: 200 `{ invitation }` with `ACCEPTED` membership, company access, member listing and pending list updated, and 204 without a body with membership deleted, access denied and slot freed; 401 without or with an invalid session; 400 for invalid invitation ids (`abc`, `0`, `-1`, `1.5`, `2147483648`) without consuming a valid key; 400 for missing or malformed `Idempotency-Key` keeping the invitation pending; 404 for missing invitations and another user's invitation; 409 for already accepted rows and expired rows (with the row deleted and the key released for a retry that now returns 404); key release after a failed decline followed by a successful retry with the same key, and 409 `IDEMPOTENCY_KEY_REUSED` on a repeated accept or decline after success.
- Jest runs with `APP_ENV=test` forced by `tests/setup.ts`, registered in `setupFiles`. Jest's node sandbox does not see variables written by `process.loadEnvFile()`, so the setup reads `.env` with `fs` and `util.parseEnv`, fills only missing `process.env` entries, and then sets `APP_ENV=test` unconditionally. The logger stays silent (`levels.test = "silent"`) and configures no transport when the level is `silent`, so no thread-stream worker is left open during the suite.
- CI runs on pushes and pull requests, executing type checking and the suite against a PostgreSQL service with the same migration runner. A local pre-push hook runs the same checks before the push (confirmed).

## 11. API documentation

- The specification is a manually written `docs/openapi.yaml`, updated whenever endpoints, parameters, schemas, status codes or authentication change. It is written incrementally as endpoints are implemented and each change is reported. It currently documents `/api/health`, the auth slice (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`), company listing (`GET /api/companies`), company reading (`GET /api/companies/{id}`), company creation (`/api/companies`), company update (`PATCH /api/companies/{id}`), company deletion (`DELETE /api/companies/{id}`), company member invitation (`POST /api/companies/{id}/members`), company member listing (`GET /api/companies/{id}/members`), leaving a company (`DELETE /api/companies/{id}/members/me`), member removal (`DELETE /api/companies/{id}/members/{userId}`) invitation listing for the recipient (`GET /api/invitations`), invitation acceptance (`POST /api/invitations/{id}/accept`) and invitation decline (`POST /api/invitations/{id}/decline`), the error envelope, the public `User`, `Company`, `CompanyWithRole`, `CompanyMember` and `Invitation` schemas, request/response schemas (including `InvitationResponse`), status codes and the `movari_token` cookie security scheme. The `Idempotency-Key` header is documented as required on `POST /api/companies`, `PATCH /api/companies/{id}`, `DELETE /api/companies/{id}`, `POST /api/companies/{id}/members`, `DELETE /api/companies/{id}/members/me`, `DELETE /api/companies/{id}/members/{userId}`, `POST /api/invitations/{id}/accept` and `POST /api/invitations/{id}/decline` (section 8); the four read routes (`GET /api/companies`, `GET /api/companies/{id}`, `GET /api/companies/{id}/members` and `GET /api/invitations`) carry no idempotency header.
- Swagger UI is served with `swagger-ui-express` at `/docs` (confirmed), allowing requests to be executed in the browser. The YAML file is also served at `/docs/openapi.yaml` for Swagger UI to load. Both routes are mounted in `app.ts`; the UI is available at `/docs/` and the raw specification at `/docs/openapi.yaml`.
- There is no version segment in the paths.

## 12. Dependencies

Every dependency must have a concrete role. The importance column runs from 0 to 10 and refers to the current architecture, not to the package in general.

| Package | Scope | Role | Importance |
| --- | --- | --- | ---: |
| `express` | runtime | HTTP framework: routing, middleware and error handling | 10 |
| `pg` | runtime | PostgreSQL driver used by the pool, transactions, repositories and the migration runner | 10 |
| `argon2` | runtime | Argon2id password hashing (section 7) | 10 |
| `zod` | runtime | Input validation and environment parsing | 9 |
| `jsonwebtoken` | runtime | Signs and verifies the session JWT | 9 |
| `cors` | runtime | Origin allowlist with credentials for the private client | 8 |
| `express-rate-limit` | runtime | Login, code and general rate limits | 8 |
| `pino` | runtime | Structured JSON logs | 8 |
| `pino-roll` | runtime | Size/date based log rotation through a pino transport | 6 |
| `pino-pretty` | runtime | Human-readable logs in development | 5 |
| `nodemailer` | runtime | Sends the temporary codes by SMTP | 7 |
| `cookie-parser` | runtime | Reads the `movari_token` cookie | 6 |
| `swagger-ui-express` | runtime | Serves the specification at `/docs` | 6 |
| `supertest` | development | HTTP assertions in integration tests | 7 |
| `typescript` | development | Compiler and type checker | 10 |
| `@types/node` | development | Types for the Node runtime | 10 |
| `jest` | development | Test runner | 9 |
| `@types/express` | development | Types for Express | 9 |
| `ts-jest` | development | Runs the TypeScript tests | 8 |
| `tsx` | development | Runs TypeScript in development and for the migration runner | 8 |
| `typescript-eslint` | development | TypeScript rules for ESLint | 7 |
| `eslint` | development | Static analysis | 7 |
| `@types/cookie-parser`, `@types/cors`, `@types/jsonwebtoken`, `@types/nodemailer`, `@types/supertest` | development | Types for the matching runtime packages | 6-7 |
| `@types/jest` | development | Jest globals in the test project | 6 |
| `@types/swagger-ui-express` | development | Types for the Swagger UI integration | 5 |

Notes:

- `colors` and `dotenv` are not dependencies. `pino` covers logging (ANSI codes would pollute log files) and Node 24 loads the environment natively with `process.loadEnvFile()`.
- `supertest` is test-only and therefore a development dependency; `@types/*` follow the same rule.
- `@types/node` must match the Node major used in development, CI and production; the current runtime is Node 24, so the types are `^24`.
- npm 11 blocks install scripts until they are approved in the `allowScripts` list. The list must cover `argon2` (native binding, runtime), `esbuild` (used by `tsx`) and `@parcel/watcher` (Jest watch mode, through `jest-haste-map`). `@scarf/scarf` is denied: it comes from `swagger-ui-dist` and only reports telemetry, so skipping it has no functional effect. The approved list is committed with `package.json`, otherwise CI installs the native modules without building them.

## 13. Pending architecture decisions

| Topic | Status |
| --- | --- |
| Migration runner language (TypeScript or plain JavaScript) | Confirmed (TypeScript) |
| Migration npm scripts and runner | Done (`scripts/migrate.ts`, `npm run db:migrate`) |
| Test database split and `--env=test` loading | Open |
| CI details (Node version, PostgreSQL service) | Open |
| Request idempotency (`Idempotency-Key`) middleware on state-changing routes | Wired to `POST /api/companies`, `PATCH /api/companies/:id`, `DELETE /api/companies/:id`, `POST /api/companies/:id/members`, `DELETE /api/companies/:id/members/me`, `DELETE /api/companies/:id/members/:userId`, `POST /api/invitations/:id/accept` and `POST /api/invitations/:id/decline` and covered by middleware and route tests; new authenticated state-changing routes must include `requireIdempotencyKey` after params/body validation |
