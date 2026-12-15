# Movari — Database Design

| Document | Details |
| --- | --- |
| Version | 0.17 |
| Status | Seven-table model approved as the implementation baseline; not yet implemented |
| Database | PostgreSQL 15 or later |
| Related documents | [Requirements](requirements.md) · [Business Rules](business-rules.md) |

This document describes the physical database model for the Movari MVP. The seven-table model was approved as the implementation baseline on 10 December 2026. The naming conventions, identity-based primary keys, historical product names and historical author names are confirmed decisions. Column-level details still marked as proposed, or listed in section 10, remain subject to review. No migrations have been executed.

## 1. Design goals

- Isolate company data and enforce referential integrity.
- Preserve stock history independently of product renames, membership changes and account deletion.
- Prevent negative balances, duplicate operations and duplicate reversals.
- Keep the schema small; introduce additional persistence only when required.
- Permanently remove all company-owned data when a company is deleted.

## 2. Naming conventions

All SQL identifiers use English, lowercase letters and `snake_case`. Table names are plural; column names are singular. Primary keys use `id`; foreign key columns use `{entity}_id` (or a descriptive relationship name such as `owner_id`). Boolean columns use `is_` or `has_`; timestamp columns end in `_at`. Use descriptive names without unnecessary abbreviations and keep identifiers within PostgreSQL's 63-byte limit.

| Object | Naming pattern |
| --- | --- |
| Primary key | `pk_{table}` |
| Foreign key | `fk_{table}_{column}` |
| Unique constraint | `uq_{table}_{column}` |
| Check constraint | `ck_{table}_{condition}` |
| Index | `ix_{table}_{column}` |
| Unique index | `ux_{table}_{column}` |
| Trigger | `trg_{table}_{action}` |
| Function | `fn_{action}` |
| Sequence | `seq_{table}_{column}` |

Composite constraints and indexes include the relevant column names where the length limit permits. For composite foreign keys, the descriptive relationship column identifies the constraint. Do not create redundant indexes already provided by primary key or unique constraints.

### 2.1 Primary keys and identity generation (confirmed)

All tables use `INTEGER GENERATED ALWAYS AS IDENTITY` for their primary key. `SERIAL` is not used. Each identity sequence is explicitly named.

```sql
CREATE TABLE users (
    id INTEGER GENERATED ALWAYS AS IDENTITY (
        SEQUENCE NAME seq_users_id
    ),
    CONSTRAINT pk_users PRIMARY KEY (id)
);
```

The example illustrates identity syntax only, not the complete table definition. Identity values need not be consecutive and are not business identifiers or authorization credentials.

### 2.2 Data types

| Purpose | Proposed type |
| --- | --- |
| Identifiers and quantities | `INTEGER` |
| Configurable limits | `SMALLINT` |
| Names and email | `VARCHAR(255)` |
| Password hashes | `TEXT` |
| Timestamps | `TIMESTAMPTZ` |
| Finite states and operations | `VARCHAR` with named `CHECK` constraints |

Columns are `NOT NULL` unless explicitly identified as nullable. Store and compare timestamps as instants; presentation time zones are a client concern. Timestamp defaults use `clock_timestamp()`, not `NOW()`, so the stored instant is the moment of the write.

## 3. Entity relationship diagram

```mermaid
erDiagram
    users ||--o{ companies : owns
    users ||--o{ company_members : participates
    companies ||--o{ company_members : contains
    companies ||--o{ categories : contains
    companies ||--o{ products : contains
    categories o|--o{ products : categorizes
    companies ||--o{ stock_movements : records
    stock_movements ||--|{ stock_movement_items : contains
    products ||--o{ stock_movement_items : references
    stock_movements o|--o| stock_movements : reverses
```

There is no direct relationship between users and stock movements. A movement stores the acting user's name as a historical snapshot. Company lists, member lists and product lists are queried through relationships rather than stored as arrays of IDs.

## 4. Data dictionary

`—` indicates no explicit default. Every `id` has an identity sequence named `seq_{table}_id` and a primary key named `pk_{table}`.

### 4.1 `users`

Registered user accounts.

| Column | Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | No | Identity | User identifier |
| `name` | VARCHAR(255) | No | — | Display name |
| `email` | VARCHAR(255) | No | — | Normalized email address |
| `password_hash` | TEXT | No | — | Password hash |
| `max_companies` | SMALLINT | No | 3 | Maximum number of owned companies; column default, may vary in a possible future paid plan |
| `email_verified_at` | TIMESTAMPTZ | Yes | NULL | Email verification time; NULL means not verified (verification is optional) |
| `password_changed_at` | TIMESTAMPTZ | No | clock_timestamp() | Last password creation or change; tokens issued before it are rejected |
| `created_at` | TIMESTAMPTZ | No | clock_timestamp() | Account creation time |

| Constraint or index | Definition |
| --- | --- |
| `pk_users` | PRIMARY KEY (`id`) |
| `uq_users_email` | UNIQUE (`email`) |
| `ck_users_name_not_empty` | Nonblank name after trimming |
| `ck_users_max_companies` | `max_companies >= 0` |

`password_changed_at` is a cutoff date: on each request the server compares the token's issue time with it, so a password change or recovery invalidates older tokens without a sessions table. Normalize email by trimming and lowercasing before inserting or looking up an account (confirmed). Email verification is optional and is not required on each login; recovery requires a verified email. Passwords are never stored as plaintext. The ownership limit counts only rows in `companies` with the user's `owner_id`.

### 4.2 `companies`

Company-owned inventory workspaces.

| Column | Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | No | Identity | Company identifier |
| `owner_id` | INTEGER | No | — | Owner account |
| `name` | VARCHAR(255) | No | — | Company name |
| `max_members` | SMALLINT | No | 10 | Maximum members including pending invitations, excluding owner; column default, may vary in a possible future paid plan |
| `created_at` | TIMESTAMPTZ | No | clock_timestamp() | Creation time |

| Constraint or index | Definition |
| --- | --- |
| `pk_companies` | PRIMARY KEY (`id`) |
| `fk_companies_owner_id` | `owner_id` → `users.id`, ON DELETE RESTRICT |
| `ck_companies_name_not_empty` | Nonblank name after trimming |
| `ck_companies_max_members` | `max_members >= 0` |
| `ix_companies_owner_id` | INDEX (`owner_id`) |

The owner does not need a row in `company_members`. The owner must delete all owned companies before deleting their account. Company names need not be globally unique.

### 4.3 `company_members`

Shared storage (confirmed) for pending invitations and accepted memberships. Invitation history is not retained.

| Column | Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | No | Identity | Membership or invitation identifier |
| `company_id` | INTEGER | No | — | Associated company |
| `user_id` | INTEGER | No | — | Invited or accepted user |
| `status` | VARCHAR(8) | No | 'PENDING' | PENDING or ACCEPTED |
| `invited_at` | TIMESTAMPTZ | No | clock_timestamp() | Invitation creation time |
| `expires_at` | TIMESTAMPTZ | Yes | — | Pending invitation expiration |
| `joined_at` | TIMESTAMPTZ | Yes | NULL | Membership acceptance time |

| Constraint or index | Definition |
| --- | --- |
| `pk_company_members` | PRIMARY KEY (`id`) |
| `fk_company_members_company_id` | `company_id` → `companies.id`, ON DELETE CASCADE |
| `fk_company_members_user_id` | `user_id` → `users.id`, ON DELETE CASCADE |
| `uq_company_members_company_id_user_id` | UNIQUE (`company_id`, `user_id`) |
| `ck_company_members_status` | Status is PENDING or ACCEPTED |
| `ck_company_members_status_dates` | PENDING requires an expiration after invitation time and no join date; ACCEPTED requires a join date at or after invitation time and a null expiration |
| `ix_company_members_user_id` | INDEX (`user_id`) |

The service sets `expires_at` to seven days after invitation and verifies it at acceptance. Accepted memberships never expire automatically. Only PENDING and ACCEPTED rows exist: declined, cancelled and expired invitations are deleted (confirmed), since keeping them would add no useful information. An expired invitation stops counting as soon as `expires_at` passes, even before its row is deleted; an expired row must be removed or replaced before reinviting that user. Leaving or removal deletes the membership row. The service prohibits inviting the owner. Capacity is counted as accepted rows plus pending rows whose `expires_at` is in the future, so an expired invitation stops counting even before its row is deleted. Pending invitations reserve a slot (confirmed); the limit is enforced under concurrent requests when the invitation is created.

### 4.4 `categories`

Optional product classification within one company.

| Column | Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | No | Identity | Category identifier |
| `company_id` | INTEGER | No | — | Owning company |
| `name` | VARCHAR(255) | No | — | Category name |
| `created_at` | TIMESTAMPTZ | No | clock_timestamp() | Creation time |

| Constraint or index | Definition |
| --- | --- |
| `pk_categories` | PRIMARY KEY (`id`) |
| `fk_categories_company_id` | `company_id` → `companies.id`, ON DELETE CASCADE |
| `ck_categories_name_not_empty` | Nonblank name after trimming |
| `uq_categories_company_id_id` | UNIQUE (`company_id`, `id`), composite FK target |
| `ux_categories_company_id_name` | UNIQUE INDEX (`company_id`, lower(btrim(`name`))) |
| `ck_categories_name_characters` | Letters (including accented), digits, spaces, comma, period and hyphen only |

Deleting a category permanently removes it and clears category references without changing product lifecycle status or stock. Category names follow the same character rule as product names and are unique per company ignoring case and outer spaces (confirmed).

### 4.5 `products`

Product identity, current stock and lifecycle timestamps.

| Column | Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | No | Identity | Product identifier |
| `company_id` | INTEGER | No | — | Owning company |
| `category_id` | INTEGER | Yes | NULL | Optional category |
| `name` | VARCHAR(255) | No | — | Product name |
| `current_stock` | INTEGER | No | — | Current stock quantity |
| `minimum_stock` | INTEGER | No | — | Low-stock threshold |
| `created_at` | TIMESTAMPTZ | No | clock_timestamp() | Creation time |
| `deleted_at` | TIMESTAMPTZ | Yes | NULL | Logical removal time |
| `restored_at` | TIMESTAMPTZ | Yes | NULL | Most recent restoration time, set with `clock_timestamp()` after the product row is locked |

| Constraint or index | Definition |
| --- | --- |
| `pk_products` | PRIMARY KEY (`id`) |
| `fk_products_company_id` | `company_id` → `companies.id`, ON DELETE CASCADE |
| `fk_products_category_id` | (`company_id`, `category_id`) → `categories(company_id, id)`, ON DELETE SET NULL (`category_id`) |
| `ck_products_name_not_empty` | Nonblank name after trimming |
| `ck_products_current_stock` | `current_stock >= 0` |
| `ck_products_minimum_stock` | `minimum_stock >= 0` |
| `uq_products_company_id_id` | UNIQUE (`company_id`, `id`), composite FK target |
| `ux_products_company_id_name` | UNIQUE INDEX (`company_id`, lower(btrim(`name`))) |
| `ck_products_name_characters` | Letters (including accented), digits, spaces, comma, period and hyphen only |
| `ix_products_company_id_category_id` | INDEX (`company_id`, `category_id`) |

Products are initialized directly with the supplied stock. Ordinary balance changes require a movement or reversal. Logical removal sets `deleted_at` and makes the product unavailable for ordinary stock operations; removal changes only `deleted_at`; name, category, balances and all other columns stay as they were (confirmed). Restoration clears `deleted_at`, overwrites the balance with the supplied actual stock (default zero), and updates `restored_at` in one transaction. Creation, removal and restoration do not generate automatic movements.

Product names must be unique within a company. Because removal only sets `deleted_at`, the unique index also reserves the names of removed products; to reuse such a name, the removed product must be restored or renamed. No barcode, SKU, price, description or stored stock status is required. `created_at` is retained as technical metadata (ordering and diagnostics) and needs no form field.

### 4.6 `stock_movements`

Movement and reversal headers.

| Column | Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | No | Identity | Movement identifier |
| `company_id` | INTEGER | No | — | Owning company |
| `author_name` | VARCHAR(255) | No | — | Historical acting user's name |
| `original_movement_id` | INTEGER | Yes | NULL | Original movement for a reversal |
| `created_at` | TIMESTAMPTZ | No | clock_timestamp() | Movement or reversal processing time; for a reversal this is the reversal date |

| Constraint or index | Definition |
| --- | --- |
| `pk_stock_movements` | PRIMARY KEY (`id`) |
| `fk_stock_movements_company_id` | `company_id` → `companies.id`, ON DELETE CASCADE |
| `fk_stock_movements_original_movement_id` | (`company_id`, `original_movement_id`) → `stock_movements(company_id, id)`, ON DELETE NO ACTION |
| `uq_stock_movements_original_movement_id` | UNIQUE (`original_movement_id`) |
| `uq_stock_movements_company_id_id` | UNIQUE (`company_id`, `id`), composite FK target |
| `ck_stock_movements_original_movement_not_self` | `original_movement_id IS NULL OR original_movement_id <> id` |
| `ck_stock_movements_author_name_not_empty` | Nonblank author name after trimming |
| `ix_stock_movements_company_id_created_at` | INDEX (`company_id`, `created_at`, `id`) |

A movement is a reversal exactly when `original_movement_id IS NOT NULL`; there is no separate type column (confirmed). A reversal is a new record linked to the original, not a mutation of the original. Its `created_at` serves as the reversal timestamp, so a separate `reversed_at` is not proposed. The service must ensure the referenced original is an ordinary movement (null `original_movement_id`), not a reversal. `author_name` is taken from the authenticated account by the server. No user or membership foreign key is stored.

### 4.7 `stock_movement_items`

Individual entry and exit operations within a movement or reversal.

| Column | Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | INTEGER | No | Identity | Item identifier |
| `company_id` | INTEGER | No | — | Owning company; integrity guard |
| `stock_movement_id` | INTEGER | No | — | Parent movement or reversal |
| `product_id` | INTEGER | No | — | Affected product |
| `product_name` | VARCHAR(255) | No | — | Historical product name snapshot |
| `operation` | VARCHAR(5) | No | — | ENTRY or EXIT |
| `quantity` | INTEGER | No | — | Positive operation quantity |
| `previous_stock` | INTEGER | No | — | Balance immediately before operation |
| `new_stock` | INTEGER | No | — | Balance immediately after operation |

| Constraint or index | Definition |
| --- | --- |
| `pk_stock_movement_items` | PRIMARY KEY (`id`) |
| `fk_stock_movement_items_stock_movement_id` | (`company_id`, `stock_movement_id`) → `stock_movements(company_id, id)`, ON DELETE CASCADE |
| `fk_stock_movement_items_product_id` | (`company_id`, `product_id`) → `products(company_id, id)`, ON DELETE NO ACTION |
| `uq_stock_movement_items_stock_movement_id_product_id_operation` | UNIQUE (`stock_movement_id`, `product_id`, `operation`) |
| `ck_stock_movement_items_product_name_not_empty` | Nonblank product name snapshot after trimming |
| `ck_stock_movement_items_operation` | Operation is ENTRY or EXIT |
| `ck_stock_movement_items_quantity` | `quantity > 0` |
| `ck_stock_movement_items_previous_stock` | `previous_stock >= 0` |
| `ck_stock_movement_items_new_stock` | `new_stock >= 0` |
| `ck_stock_movement_items_stock_balance` | ENTRY: new − previous = quantity; EXIT: previous − new = quantity |
| `ix_stock_movement_items_company_id_product_id` | INDEX (`company_id`, `product_id`) |

The composite foreign keys enforce that the product and its parent movement belong to the same company. The uniqueness constraint allows at most one ENTRY and one EXIT per product in each batch. The balance snapshots describe individual operations, not necessarily the net change for a product across the entire batch.

```sql
CONSTRAINT ck_stock_movement_items_stock_balance
CHECK (
    (operation = 'ENTRY' AND new_stock - previous_stock = quantity)
    OR
    (operation = 'EXIT' AND previous_stock - new_stock = quantity)
)
```

The product name snapshot is confirmed: subsequent product renames must not change historical records. The application obtains it from the product record, not the request body. The balance snapshots are confirmed as an audit trail: they preserve the balance at the moment of each operation even after a restoration overwrites the current balance directly.

## 5. Referential integrity and deletion

| Deletion | Expected result |
| --- | --- |
| Account with owned companies | Rejected by ownership FK and application rule |
| Account without owned companies | Permanent deletion; membership and pending invitation rows cascade; surviving company history remains intact |
| Company | Permanent deletion of all its categories, products, memberships, movements and items |
| Category | Permanent deletion; only `products.category_id` becomes NULL |
| Membership or invitation | Permanent deletion of the corresponding association |
| Product | Logical removal only, except when the owning company is deleted |
| Movement or item | No direct deletion through the API; removed only during company deletion |

`NO ACTION` references between movement records and from items to products must not prevent a complete company deletion. Verify the cascade behavior in integration tests; if needed, delete the company-owned rows in dependency order within one transaction. The category composite FK uses column-specific `SET NULL`, which is supported by PostgreSQL 15 and later.

## 6. Transactions and concurrency

- **Company creation:** lock the owner account row before checking the ownership count and inserting the company.
- **Invitation creation:** lock the company row, count accepted plus unexpired pending rows, reject at the limit, and insert the pending row atomically.
- **Invitation acceptance:** validate that the invitation is pending and unexpired and update it to accepted atomically; the slot was already reserved at creation.
- **Stock movement:** validate 1–100 items, authorize the company, lock all involved product rows in a stable ID order, process entries before exits for each product, validate balances, and persist the header, items and final stock in one transaction.
- **Reversal:** authorize access, lock the original movement and affected product rows, reject duplicate reversals, ignore removed products or those restored at or after the original movement timestamp, and process eligible inverse operations in one transaction. Reject if none remain or any eligible operation fails. Return a generic user-facing error on failure.
- **Product removal/restoration:** lock the product row and apply lifecycle changes atomically. A movement's `created_at` and a product's `restored_at` must reflect the order in which the operations were actually applied. Both are taken with `clock_timestamp()` (the real instant of the write, not the transaction start returned by `NOW()`), and only after the affected product rows are locked, so a movement that waited for a lock is stamped after the operation it waited for (confirmed). A tie at microsecond precision is treated conservatively by the reversal eligibility rule.
- **Company/account deletion:** perform authorization and required confirmation in the service; remove records atomically.

For successful partial reversals, the skipped operations can be derived by comparing original items with inverse operations actually stored in the reversal, keyed by product ID and opposite operation. This proposed representation preserves which operations were skipped without an extra table. Persisting specific skip reasons is not required by the current design.

Request idempotency is handled in application memory (confirmed): the `Idempotency-Key` header is checked against a short-lived in-memory store, and nothing is persisted in the database for it (see business rules BR-IDM-001 to BR-IDM-005). The unique reversal reference additionally prevents duplicate reversal records at the database level.

## 7. Stock status (confirmed)

No `notifications` table exists. Notifications are a client-side concern; the backend only exposes stock status derived from product balances:

```sql
SELECT id, name, current_stock, minimum_stock,
       CASE
           WHEN current_stock = 0 THEN 'OUT_OF_STOCK'
           ELSE 'LOW_STOCK'
       END AS stock_status
FROM products
WHERE company_id = $1
  AND deleted_at IS NULL
  AND current_stock <= minimum_stock;
```

The application must authorize the company before running this query. Zero stock is unavailable; positive stock at or below the configured minimum is low; higher stock is normal. A minimum of zero still allows out-of-stock status. No alert history or read state is stored. Product-changing operations return the updated product so the client can evaluate its own notifications.

## 8. Authentication-related persistence

No `sessions` or `user_verification_codes` tables exist. Temporary codes are held in application memory (confirmed), are lost on restart and are not shared across instances, which is accepted for a single-instance MVP. Only the seven-day invitation is stored in the database, in `company_members`. Durations and attempt limits are defined in business rules BR-USR-012 to BR-USR-015.

Tokens are stateless signed JWTs in an `HttpOnly` cookie, verified by the server on every request together with current user existence, permissions and `users.password_changed_at`. The payload carries `sub` (the user id as a string) and `pwdAt` (the epoch-millisecond value of `users.password_changed_at` at issuance); validation compares `pwdAt` with the current column value by equality, which avoids the one-second resolution window of comparing `iat`. Logout removes the cookie (confirmed). A password change or recovery sets `password_changed_at`, invalidating older tokens, and the session that made the change receives a new token (confirmed). Registration also sets the session cookie immediately (confirmed). Tokens are valid for seven days and are renewed at most once per day while the user is active (confirmed): a request made with a token older than one day receives a new token with a fresh issue time. Rate limiting details remain for `architecture.md`.

## 9. Indexing and migrations

The listed indexes support owner/member lookups, product/category queries, movement history and product-specific history. Primary key and unique constraints already create supporting indexes. Add other indexes only after measuring actual queries. No custom triggers or functions are planned for the initial schema.

Migrations are numbered SQL files in `migrations/`, applied by the small runner described in `architecture.md` and tracked in a `schema_migrations` table. They are forward-only: an applied file is never edited, and corrections become new files. The schema must be created through migrations rather than by hand, so an empty database can always reproduce it. The final schema must be validated on the selected PostgreSQL version, including composite foreign keys, deletion cascades and concurrent transactions.

## 10. Open design decisions

| Topic | Status |
| --- | --- |
| Seven-table model | Confirmed implementation baseline (10 December 2026) |
| Merged memberships/invitations; pending invitations reserve capacity | Confirmed |
| Configurable limits as column defaults | Confirmed |
| Naming conventions and identity sequences | Confirmed |
| Product and author name snapshots | Confirmed |
| PostgreSQL 15+ and composite foreign keys | Confirmed |
| Category and product name characters and uniqueness | Confirmed |
| Reversal identified only by `original_movement_id` | Confirmed |
| Reservation of removed product names | Confirmed |
| Removal changes only `deleted_at` | Confirmed |
| Reversal date is the reversal record's `created_at`; no `reversed_at` column | Confirmed |
| In-memory verification codes | Confirmed |
| JWT in `HttpOnly` cookie; logout; invalidation on password change | Confirmed |
| Daily token renewal while active | Confirmed |
| No `notifications` table; stock status derived on demand | Confirmed |
| Request idempotency in application memory; no table or column | Confirmed |
| `clock_timestamp()` for all timestamp defaults and after locking for movement and restoration timestamps | Confirmed |
| Declined, cancelled and expired invitations are deleted; only PENDING and ACCEPTED are stored | Confirmed |
| `previous_stock` and `new_stock` audit snapshots in `stock_movement_items` | Confirmed (BR-MOV-020) |
| `products.created_at` as technical metadata | Confirmed |
| Migrations as numbered SQL files, forward-only and tracked in `schema_migrations` | Confirmed |

