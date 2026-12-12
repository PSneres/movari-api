# Movari — Software Requirements Specification

| Document | Details |
| --- | --- |
| Version | 0.18 |
| Status | Revised MVP specification; open decisions remain |
| Scope | Movari API and its demonstration client |
| Related document | [Business Rules](business-rules.md) |

This document describes the intended system, not features that have already been implemented. Requirements are written using **shall** for MVP obligations. Open decisions and working assumptions are listed separately.

## 1. Introduction

### 1.1 Purpose

Movari is an inventory management platform designed to help small businesses organize products, record stock movements, and identify items that need replenishment. The project also serves as a professional backend engineering portfolio project.

### 1.2 Problem statement

Businesses that manage inventory manually or separately from their sales systems need a way to consolidate stock updates, keep a traceable history of changes, and identify low or unavailable stock without recording every sale individually throughout the day.

### 1.3 Proposed solution

Movari provides a centralized inventory management system in which users can manage multiple companies, collaborate with invited members, organize products into categories, and register individual or batched stock movements. A batch may contain both incoming and outgoing stock, making it suitable for end-of-day reconciliation.

Movari is not a point-of-sale system. Its usefulness does not depend on integration with sales platforms or a large network of users.

### 1.4 Target audience

Small businesses, independent merchants, and their collaborators who need to manage inventory independently of their sales process. The demonstration client is also intended for developers and recruiters evaluating the backend project.

## 2. System overview

### 2.1 System actors

| Actor | Responsibility |
| --- | --- |
| Visitor | Registers an account or signs in. |
| Registered user | Manages their account, creates companies within their assigned limit, and responds to invitations. |
| Company owner | Manages a company and its inventory, invitations, and memberships. |
| Company member | Manages the inventory of a company to which they have been granted access. |

Ownership and membership are company-specific relationships, not global account roles. A user may own one company and be a member of another.

### 2.2 System boundaries

- The backend is the primary public portfolio artifact.
- The frontend is a private-source demonstration client for interacting with the API.
- The MVP is intended for learning and demonstration, not commercial operation.
- The system shall be usable independently of external sales, payment, or logistics platforms.

## 3. Functional requirements

Each requirement has a stable identifier for use in tests, issues, and the [Business Rules](business-rules.md). All requirements in this section belong to the MVP unless marked otherwise.

### 3.1 Authentication and accounts

| ID | Requirement |
| --- | --- |
| FR-AUTH-001 | The system shall allow users to register using a name, email address, and password. |
| FR-AUTH-002 | The system shall allow registered users to authenticate using their email address and password. |
| FR-AUTH-003 | The system shall allow users to verify ownership of their email address with a code. Verification is optional: unverified users can use the system normally, and subsequent logins shall not require verification. |
| FR-AUTH-004 | The system shall allow authenticated users to end their session by removing the authentication cookie. |
| FR-AUTH-005 | The system shall allow password recovery using a short-lived code sent to the registered, verified email address and submitted through the application. Accounts with an unverified email cannot use recovery. |
| FR-AUTH-006 | The system shall allow authenticated users to delete their account only after validating a short-lived code sent to their registered email address. |
| FR-AUTH-007 | The system shall invalidate all tokens issued before a password change or recovery and give the session that made the change a new token. |
| FR-AUTH-008 | The system shall renew the authentication token at most once per day while the user is active, so active users are not signed out; seven days of inactivity require a new login. |
| FR-AUTH-009 | When an email cannot be sent, the system shall return a generic message stating that the operation cannot continue, without consuming attempts and without affecting the rest of the account's functionality. Registration shall not fail because of email delivery. |
| FR-USR-001 | The system shall associate an individually configurable company ownership limit with each account. |
| FR-USR-002 | The system shall allow users to view companies they own and companies they have joined. |

Account deletion is permanent and requires the user to delete all owned companies first. Memberships, invitations and authentication data associated with the deleted account must be removed. Historical inventory records of surviving companies must not be deleted merely because their author deletes an account. Historical records retain only the name of the acting user as captured when the record was created, without a direct user or membership reference. Exact code lifetimes remain open.

### 3.2 Company management

| ID | Requirement |
| --- | --- |
| FR-CMP-001 | The system shall allow users to create companies with a name, subject to their ownership limit. |
| FR-CMP-002 | The system shall allow users to access and switch between authorized companies without signing in again. |
| FR-CMP-003 | The system shall allow authorized company users to update the company name. |
| FR-CMP-004 | The system shall maintain separate inventory, membership, and movement data for each company. |
| FR-CMP-005 | Only the company owner shall be able to delete a company, after entering its name as confirmation. |

Company registration shall not require a tax identifier, physical address, logo, or other information unrelated to inventory management. Company deletion permanently removes the company and its associated inventory, movement history, memberships and invitations from the application database. No restoration is available.

### 3.3 Membership management

| ID | Requirement |
| --- | --- |
| FR-MEM-001 | The system shall allow company owners to view their company's members. |
| FR-MEM-002 | The system shall allow only the company owner to remove other members. |
| FR-MEM-003 | The system shall allow invited members to leave a company voluntarily. |
| FR-MEM-004 | The system shall grant authorized members the same inventory management capabilities as the company owner. |
| FR-MEM-005 | The system shall enforce a configurable limit on invited members per company, by default ten, excluding the owner. Pending, unexpired invitations count toward the limit. |

Custom roles and granular permissions are outside the MVP.

### 3.4 Invitation management

| ID | Requirement |
| --- | --- |
| FR-INV-001 | The system shall allow company owners to invite existing registered users. |
| FR-INV-002 | The system shall make received invitations available within the application. |
| FR-INV-003 | The system shall allow recipients to accept or decline pending invitations. |
| FR-INV-004 | The system shall allow company owners to cancel pending invitations they issued for their company. |
| FR-INV-005 | The system shall expire invitations after seven days. |
| FR-INV-006 | The system shall prevent duplicate pending invitations and duplicate memberships. |

Company invitation delivery shall occur in the application, not through email, SMS, or messaging services.

### 3.5 Category management

| ID | Requirement |
| --- | --- |
| FR-CAT-001 | The system shall allow authorized users to create, list, rename, and remove product categories. |
| FR-CAT-002 | The system shall allow products to be assigned to a category or remain uncategorized. |
| FR-CAT-003 | The system shall allow products to be reassigned between categories and the uncategorized inventory. |
| FR-CAT-004 | The system shall preserve historical movement records when categories are removed. |

Removing a category moves its products to the uncategorized inventory without removing or changing their stock balances or lifecycle status.

### 3.6 Product management

| ID | Requirement |
| --- | --- |
| FR-PRD-001 | The system shall allow authorized users to register products with a name, initial stock, minimum stock, and an optional category. |
| FR-PRD-002 | The system shall allow authorized users to list and view products within a company. |
| FR-PRD-003 | The system shall allow authorized users to update product details, including category and minimum stock. |
| FR-PRD-004 | The system shall allow authorized users to remove products from the active inventory without destroying movement history. |
| FR-PRD-005 | The system shall allow authorized users to view and restore removed products. |
| FR-PRD-006 | The system shall distinguish active products from removed products. |
| FR-PRD-007 | The system shall expose each active product's current stock and stock availability status. |
| FR-PRD-008 | The system shall prevent duplicate product names within the same company. |
| FR-PRD-009 | Restoration shall request the actual stock quantity, defaulting to zero, and directly initialize the restored stock without creating a movement. The latest restoration timestamp shall be retained. |
| FR-PRD-010 | The demonstration client shall advise users to review existing product details, including the minimum stock threshold, after restoration if those details have changed. |

Product cost, SKU, barcode, and description are excluded from the MVP. Product creation timestamps are retained as technical metadata without requiring an additional form field. Ordinary stock quantity changes shall follow the movement or reversal rules. Product creation and restoration initialize the stock directly; product lifecycle operations do not generate automatic movements.

### 3.7 Stock movements

| ID | Requirement |
| --- | --- |
| FR-MOV-001 | The system shall allow authorized users to record incoming and outgoing stock. |
| FR-MOV-002 | The system shall allow one movement to contain between one and 100 product operations. |
| FR-MOV-003 | The system shall allow a batch to combine incoming and outgoing operations. |
| FR-MOV-004 | Each operation shall identify a product, an operation type, and a positive integer quantity. |
| FR-MOV-005 | The system shall update stock balances and retain the corresponding movement history as a single atomic operation. |
| FR-MOV-006 | The system shall reject a movement that violates stock or company access constraints. |
| FR-MOV-007 | Retired in v0.3: automatic initial stock movements are outside the MVP. |
| FR-MOV-008 | The system shall provide movement history containing the acting user's name as captured at creation, timestamp, product operations, quantities, and product names as recorded at the time of each operation. No direct user or membership reference shall be stored. |
| FR-MOV-009 | The demonstration client shall provide a batch editor with product selection, operation selection, and quantity input. |
| FR-MOV-010 | The demonstration client shall automatically assign the opposite operation when a product is selected a second time and lock both operation selectors until only one occurrence remains. |
| FR-MOV-011 | Batch submissions shall follow the request idempotency requirements in section 3.11. |

The backend shall enforce operation uniqueness independently of the demonstration client's behavior. Incoming operations shall be processed before outgoing operations for each product.

### 3.8 Movement reversals

| ID | Requirement |
| --- | --- |
| FR-REV-001 | The system shall allow authorized users to reverse a previously recorded eligible movement by registering its opposite operations. |
| FR-REV-002 | The system shall preserve the original movement and associate it with the reversal. |
| FR-REV-003 | The system shall prevent duplicate reversals of the same movement. |
| FR-REV-004 | The system shall skip removed products and products whose latest restoration occurred at or after the original movement timestamp. Skipped operations are not stored as reversal items and are not returned by the API; they remain identifiable by comparing the original movement items with the reversal items. |
| FR-REV-005 | The system shall enforce the ordinary stock constraints when processing reversal operations. |
| FR-REV-006 | Reversals shall be stored using the same record structure as ordinary movements, identified by their link to the original movement. Reversals cannot themselves be reversed. |
| FR-REV-007 | The system shall reject reversals with no eligible operations and shall return a generic user-facing error for any failed reversal, without disclosing the underlying cause. |

### 3.9 Stock status and notifications

| ID | Requirement |
| --- | --- |
| FR-NTF-001 | The system shall identify active products with normal, low, or unavailable stock, derived from `current_stock` and `minimum_stock`. |
| FR-NTF-002 | The system shall return the resulting product data, including stock status, in the response of every operation that changes a product. |
| FR-NTF-003 | The system shall allow listing the active products of a company that have low or unavailable stock. |

Notifications are handled entirely by the client from the data above. The backend does not persist, emit or deliver alerts, and does not store read or dismissal state.

### 3.10 Dashboard (proposed)

The demonstration client should provide an inventory overview. Candidate indicators include active product count, category count, low-stock count, out-of-stock count, and recent movements. The final selection of indicators and reporting periods is deferred; it does not block implementation of the inventory core.

### 3.11 Request idempotency

| ID | Requirement |
| --- | --- |
| FR-IDM-001 | The system shall require a client-generated UUID in the `Idempotency-Key` header on every state-changing request made by an authenticated user. Read requests, login, logout and unauthenticated requests are excluded. |
| FR-IDM-002 | The system shall reject, without executing it, a request whose key is already in progress or was used by a successful operation within the last minute, with a repeated-request error. |
| FR-IDM-003 | The system shall release the key when the operation fails, so the same operation can be retried with the same key. |
| FR-IDM-004 | The system shall hold keys in application memory with a short, configurable lifetime (one minute) and shall not persist them; keys are lost on restart. |

## 4. Non-functional requirements

| ID | Area | Requirement |
| --- | --- | --- |
| NFR-SEC-001 | Security | Passwords shall be stored using a suitable password hashing mechanism, never as plaintext. |
| NFR-SEC-002 | Authorization | All protected company operations shall enforce server-side ownership or membership checks. |
| NFR-SEC-003 | Security | Credentials, secrets, and verification tokens shall not be exposed in responses, logs, or the public repository. |
| NFR-SEC-004 | Abuse prevention | Authentication and other sensitive operations shall be protected against excessive requests. |
| NFR-SEC-005 | Security | Temporary codes shall be held in application memory, shall expire, and their attempts shall be rate limited as defined in business rules BR-USR-012 to BR-USR-015. |
| NFR-DAT-001 | Isolation | No user shall be able to read or modify another company's data without authorization. |
| NFR-DAT-002 | Integrity | Ordinary stock movements and reversals shall remain consistent with their corresponding history, including when failures occur. Creation and restoration initialize stock without automatic movement records. |
| NFR-DAT-003 | Integrity | Concurrent stock operations shall not cause negative stock, lost updates, or inconsistent history. |
| NFR-DAT-004 | Integrity | Concurrent requests shall not bypass ownership limits, membership limits, or movement reversal restrictions. |
| NFR-REL-001 | Reliability | Retrying or concurrently submitting the same logical stock operation shall not create unintended duplicate movements; the idempotency contract is defined in FR-IDM-001 to FR-IDM-004. |
| NFR-AUD-001 | Auditability | Historical movements shall retain recorded operations after product removal or membership changes. Account deletion must not delete historical operations of surviving companies; the acting user's recorded name remains unchanged, with no direct user or membership reference. Company deletion permanently removes its own history. |
| NFR-PER-001 | Performance | Collection endpoints shall support bounded retrieval, and common queries shall remain efficient as data grows. Pagination limits are deferred to client development; quantitative performance targets are deferred. |
| NFR-MNT-001 | Maintainability | The application shall separate business logic from transport and persistence concerns sufficiently to permit isolated testing and maintenance. |
| NFR-OBS-001 | Observability | The system shall provide operational logs without exposing sensitive information. Reversal failures shall use a generic user-facing error; internal diagnostics may record the cause. |
| NFR-TST-001 | Testability | Automated tests shall cover core rules, authorization, transactional failures, concurrency, and critical inventory workflows. |
| NFR-DOC-001 | Documentation | The public backend shall include setup instructions, API documentation, and documentation of its principal technical decisions. |
| NFR-PORT-001 | Portability | The backend shall be runnable in a documented local development environment without requiring a dedicated VPS. |

## 5. Constraints and assumptions

- The default account ownership limit is three companies, stored as a database column default.
- Membership in another user's company does not consume the account ownership limit.
- Inventory quantities use whole units; fractional quantities are not part of the MVP.
- Each movement batch contains at most 100 operations.
- Names have a maximum length of 255 characters.
- The system is designed for a solo developer; external infrastructure and services should be introduced only when justified.
- Specific frameworks, database types, endpoint contracts, deployment providers, and architectural patterns will be documented in later design stages.
- No production usage, commercial adoption, performance improvement, or implementation completion is claimed by this specification.

## 6. Out of scope

- Point-of-sale, checkout, and individual sales processing.
- Payment processing, subscriptions, invoicing, accounting, and fiscal compliance.
- Supplier management, purchase orders, and automatic procurement.
- Custom roles and fine-grained permissions.
- Warehouse locations, transfers between companies, physical lot tracking, and expiration dates.
- External stock alert delivery and third-party inventory synchronization.
- Commercial plan management and automatic billing.
- Automatic stock movements generated by product creation, removal or restoration.
- Reversals of reversals, and restoration of deleted accounts or companies.

Here, a **batch** refers to grouped stock operations, not a physical manufacturing lot.

## 7. Open decisions

The original decision identifiers are retained for traceability.

| ID | Decision | Remaining question |
| --- | --- | --- |
| OD-008 | Operational limits | 100 operations per batch and 255 characters per name are confirmed. Pagination is deferred to client development (remind when starting the client); maximum quantities are deferred. |
| OD-009 | Dashboard | Deferred to client development (remind when starting the client); no dashboard metrics are finalized. Notification organization and dismissal are decided in the client. |

Additional proposed rules in the business-rules document remain subject to review, including ownership-limit reductions.

### 7.1 Resolved decisions

| ID | Resolution |
| --- | --- |
| OD-002 | Invitations expire after seven days; initial membership limit is ten invited members per company. |
| OD-003 | Category deletion leaves products uncategorized. |
| OD-004 | Restoration requests actual stock, defaults to zero, and advises users to review existing product details separately. |
| OD-005 | Account and company deletion are permanent; owned companies must be deleted before account deletion. Surviving movements and reversals retain only the acting user's recorded name, without a user or membership reference. |
| OD-007 | Reversals skip removed products and operations at or before the latest restoration timestamp; reversal records cannot be reversed; all-skipped requests fail; errors are generic to the user. Automatic lifecycle movements are outside scope. |
| OD-010 | Incoming operations precede outgoing operations for each product. |
| OD-011 | History preserves product names and the acting user's name as recorded at creation. |
| OD-012 | Barcodes are outside the MVP. |
| OD-013 | Stock alerts are not persisted by the backend; the client derives and manages notifications from product data. |
| OD-014 | Invitations and memberships share one table; pending invitations count toward the member limit until removed, declined or expired. |
| OD-015 | Limits such as `max_companies` and `max_members` are column defaults in the database, possibly varying in a future paid plan. |
| OD-016 | Temporary codes live in application memory; durations and attempt limits are defined in BR-USR-012 to BR-USR-015. |
| OD-017 | Category and product names accept letters (including accented), digits, spaces, comma, period and hyphen, and reject other symbols and emojis. Names are unique per company ignoring case and outer spaces; removed products keep reserving their names. |
| OD-018 | Reversals are identified by `original_movement_id`; there is no separate `type` column. |
| OD-019 | Authentication details are defined: all codes last 10 minutes with 3 attempts per minute; logout removes the cookie; a password change invalidates older tokens; tokens last 7 days and are renewed daily on use. |
| OD-020 | Email delivery uses Nodemailer over SMTP behind a small sender interface, configured by environment variables. Mailpit (local) is used for development and tests, Gmail SMTP with an app password for a demo without a domain, and a custom domain with a free provider plan (such as Resend) later. Expected volume is below 100 emails per day, driven by new accounts and forgotten passwords. |
| OD-021 | Email verification is optional. If an email cannot be sent, the dependent operation fails with a generic message and the account keeps working. Unverified users are not restricted beyond losing password recovery; the risk that codes go to an address that is mistyped or not theirs is accepted (BR-USR-020). |
| OD-022 | Idempotency is handled in application memory: UUID in the `Idempotency-Key` header, one-minute lifetime, kept only for successful operations, marked in progress during processing, released on failure. No table or column is added to the database. |
| OD-023 | The reversal date is the reversal record's `created_at`. All timestamp defaults use `clock_timestamp()` instead of `NOW()`, and movement and restoration timestamps are taken after locking the affected rows. |

### 7.2 Deferred items (remind the user when the time comes)

Convention: the backend defines what it expects, and obligations placed on the client are listed here and implemented as mandatory when the client is built.

| Item | When to bring it up |
| --- | --- |
| Product pagination, dashboard indicators, notification organization and dismissal | When starting the client (frontend) |
| Whether the submit button of a batch is disabled while the request is pending (client-side protection against double clicks) | When starting the client (frontend) |
| The client must generate the UUID when an operation starts (not when the button is pressed), keep it for that operation until it succeeds, and send it in the `Idempotency-Key` header (required by the backend, FR-IDM-001) | When starting the client (frontend) |
| Improve the email setup: buy a domain and move from Gmail/Mailpit to a provider such as Resend | When the project is deployed or a domain is available |
| Deployment, VPS and continuous delivery (CD) | After the API is working locally |
| Update `docs/openapi.yaml` | Every time an endpoint is created or changed |

## 8. Glossary

| Term | Definition |
| --- | --- |
| Company | An isolated inventory workspace owned by a user. |
| Member | A registered user granted access to another user's company. |
| Inventory | The set of products and their recorded stock quantities within a company. |
| Movement | A recorded group of one or more stock operations. |
| Entry | An operation that increases stock. |
| Exit | An operation that decreases stock. |
| Reversal | A distinct record, stored using the same structure as a movement, containing eligible inverse operations of a previous movement. |
| Minimum stock | The configured threshold at or below which positive stock is considered low. |
| Removed product | A product excluded from active inventory whose record and movement history remain available. |
| Atomicity | The guarantee that a set of required changes succeeds together or is rolled back together. |
| Idempotency | The guarantee that repeating the same logical operation does not create unintended additional effects. |
