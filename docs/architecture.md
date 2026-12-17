# Movari — Architecture

| Document | Details |
| --- | --- |
| Version | 0.30 |
| Status | Initial architecture draft; items marked **Proposed** are not final |
| Scope | Movari API (private demonstration backend) |
| Database | PostgreSQL 15 or later |
| Related documents | [Requirements](requirements.md) · [Business Rules](business-rules.md) · [Database](database.md) |

This document describes how the Movari API is organized and how its main technical concerns are handled. It records confirmed decisions and marks open items explicitly. The project base exists (`app.ts`, `server.ts`, dependencies and build configuration) and the auth core is being implemented as the first feature module; the remaining business features are not implemented yet.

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
    types/
      AppEnvironment.ts
      Result.ts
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

`src/` is the compiled source root (`rootDir`); `dist/` is generated. `migrations/` holds the numbered SQL files, `tests/` holds the Jest suite and `scripts/` holds tooling that runs outside the application; none of them is compiled into the build. Each feature lives in its own folder under `src/modules/`, and every file is prefixed with the feature name. This avoids generic names such as `service.ts` and makes imports explicit. The feature folders cover auth, users, companies, members, categories, products and movements, plus a health route. A service file is created only when justified; it is not mandatory per feature.

**Imports** (confirmed): imports across modules or layers use the `#...` aliases declared in `package.json` `imports`; relative imports inside `src/` include the `.js` extension (NodeNext). Jest's `moduleNameMapper` maps the aliases and the relative `.js` paths to their TypeScript sources. Named exports are used in module files that can hold more than one item (for example `auth.middleware.ts` exports `requireAuth` by name); a default export is reserved for a file with a single concrete export.

**Resource loading and not found** (confirmed): a lookup returns the row or throws `NotFoundError`; helpers such as `getProductOrFail(id)` live in the service or repository, so controllers never repeat an existence check before fetching. Middleware does not run existence-only checks. A loader is used only when several handlers need the same row; it loads the row once and attaches it to the request. Company-scoped lookups verify membership as part of the same operation. State-changing operations (stock movements, reversals, product removal and restoration) load and lock the row inside the transaction instead of trusting a value attached earlier. Single-statement writes may use `RETURNING` or the affected row count instead of a prior lookup.

**Validation** (confirmed): every module that accepts input has two files. `<feature>.schemas.ts` holds the Zod schemas for the module's operations. `<feature>.validate.ts` holds the middleware that applies them to body, params and query before the controller runs; a failed parse becomes `BadRequestError` carrying a single message, because the error body has only `code` and `message`. Parsed values are exposed through `res.locals` instead of being assigned back to `req`, because `req.query` is a getter without a setter in Express 5; controllers read the validated values from `res.locals`. Modules without input (such as `health`) have neither file.

The body-validation logic is a shared factory, `validateBody(schema)`, in `src/middlewares/validate-body.middleware.ts`. A module's `<feature>.validate.ts` only instantiates the factory with its schemas and exports named middlewares (for example `validateRegister`), so routes stay free of inline validation and every module reuses the same parsing/error behaviour.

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
  "#health/*": {
    "development": "./src/modules/health/health.*.js",
    "default": "./dist/modules/health/health.*.js"
  }
}
```

The granularity follows the target. A single file imported across the codebase gets a direct alias (`#env`). A folder that holds several files gets a folder alias (`#database/*`, `#errors/*`, `#middlewares/*`, `#utils/*`, `#types/*`). Each feature module gets one pattern whose target repeats the feature prefix, so `#health/routes` resolves to `health.routes.ts`; a new module adds its own pattern.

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
- `withTransaction(callback)` acquires a client, runs `BEGIN`, passes the client to the callback and commits when it returns a successful `Result`; a failed `Result` rolls back and is returned, and a thrown error rolls back and becomes a `DatabaseQueryError`. The client is always released.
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

Rate-limit implementation (implemented in `auth.rate-limiters.ts`, attached per route): `registerLimiter` allows 5 registrations per hour per IP and runs before body validation, so every attempt counts toward the limit. `loginLimiter` allows 10 attempts per minute per IP plus normalized email and runs after `validateLogin`, reading the normalized email from `res.locals.body`; keys combine `ipKeyGenerator(req.ip)` (IPv6 clients grouped by `/56`) with the email. Exceeding a limit passes a `TooManyRequestsError` to the central error handler, producing 429 `{ code, message }`; draft-8 `RateLimit` and `RateLimit-Policy` headers are sent. The 120-per-minute per-user limit is not attached yet: only `/me` is authenticated today, and it will be added with the first authenticated business routes.

Session risk acceptance (MVP): the seven-day token with daily renewal is a sliding inactivity timeout, not an absolute session limit. `pwdAt` only revokes tokens on password change; a stolen token in active use keeps renewing. Rate limits protect credential attacks, not stolen sessions, so the blast radius depends on per-route ownership and membership checks. The seven-day lifetime is accepted for this MVP (portfolio scope); an absolute session cap or server-side revocation is a later improvement if the product grows.

## 8. Idempotency

Confirmed design:

- The client sends an `Idempotency-Key` UUID on state-changing authenticated requests.
- Keys are scoped per user and stored in memory with a one-minute lifetime after success; the in-progress state prevents concurrent duplicates.
- Failure releases the key; success keeps it for one minute and repeats are rejected.
- Keys are lost on restart and are not shared across instances.

Confirmed: the repeated-request response uses status 409 with code `IDEMPOTENCY_KEY_REUSED`; the original result is not returned.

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
- The current suite covers unit tests (error hierarchy and codes, environment parsing, string utilities, auth schemas, auth validation) and HTTP behaviour without a database (health at `/api/health`, unknown route, malformed JSON, error-handler contract). Against the configured test database it covers auth repositories, auth services (registration, login, session validation and renewal, password-change invalidation), the `requireAuth` middleware with Supertest (missing/invalid cookie, `res.locals.user`, renewal cookie), the auth controllers and the mounted `/api/auth` routes end to end (register, login, logout, me, `{ user }` envelope, cookie attributes, 400/401/409 and register/login 429 rate limits).
- Jest runs with `APP_ENV=test` forced by `tests/setup.ts`, registered in `setupFiles`. Jest's node sandbox does not see variables written by `process.loadEnvFile()`, so the setup reads `.env` with `fs` and `util.parseEnv`, fills only missing `process.env` entries, and then sets `APP_ENV=test` unconditionally. The logger stays silent (`levels.test = "silent"`) and configures no transport when the level is `silent`, so no thread-stream worker is left open during the suite.
- CI runs on pushes and pull requests, executing type checking and the suite against a PostgreSQL service with the same migration runner. A local pre-push hook runs the same checks before the push (confirmed).

## 11. API documentation

- The specification is a manually written `docs/openapi.yaml`, updated whenever endpoints, parameters, schemas, status codes or authentication change. It is written incrementally as endpoints are implemented and each change is reported. It currently documents `/api/health` and the auth slice (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`), the error envelope, the public `User` schema, request/response schemas, status codes and the `movari_token` cookie security scheme.
- Swagger UI is served with `swagger-ui-express` at `/docs` (confirmed), allowing requests to be executed in the browser. The YAML file is also served at `/docs/openapi.yaml` for Swagger UI to load; mounting both routes in `app.ts` is pending.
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
