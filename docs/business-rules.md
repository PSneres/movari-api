# Movari — Business Rules

| Document | Details |
| --- | --- |
| Version | 0.21 |
| Status | Revised MVP specification; open decisions remain |
| Related document | [Software Requirements](requirements.md) |

This document defines the domain behavior required by Movari. Rules marked **Proposed** are working assumptions or unresolved refinements, not confirmed requirements. They should be reviewed before implementing the affected functionality. All other rules describe the agreed core behavior or direct consequences needed to preserve it.

Names in the domain must not exceed 255 characters.

## 1. User accounts

| ID | Rule |
| --- | --- |
| BR-USR-001 | A user account requires a name, email address, and password. |
| BR-USR-002 | An email address is stored trimmed and lowercased and shall identify at most one account. |
| BR-USR-003 | Email verification is optional. A user may verify ownership of the registered email address with a code, but unverified users can use the system normally. Subsequent logins do not require email verification. |
| BR-USR-004 | Each user has an independently configurable company ownership limit. Its default is three, stored as a database column default so it can vary in a possible future paid plan. |
| BR-USR-005 | Only companies owned by the user count toward their ownership limit. Membership in other companies does not count. |
| BR-USR-006 | A user at or above their ownership limit cannot create another company. |
| BR-USR-007 | **Proposed:** Reducing an ownership limit below the current number of owned companies does not automatically remove existing companies. |
| BR-USR-008 | Password recovery requires a valid short-lived code delivered to the registered, verified email address and submitted through the application. An account whose email was never verified cannot be recovered, which is why verification is strongly encouraged. |
| BR-USR-009 | Account deletion requires an authenticated session and a valid short-lived code delivered to the registered email address and submitted through the application. |
| BR-USR-010 | Account deletion is permanent and requires the user to delete all owned companies first. Associated memberships, invitations and authentication data must be removed. Historical stock records belonging to surviving companies must remain intact. |
| BR-USR-011 | Surviving movement and reversal records retain the acting user's name captured at creation, without a direct user or membership reference. |
| BR-USR-012 | Temporary codes are held in application memory, never in the database, and are lost on restart. This is accepted for a single-instance MVP. |
| BR-USR-013 | Email verification code: valid for 10 minutes, at most 3 attempts per minute. The code may be resent, which resets the attempts. |
| BR-USR-014 | Password recovery code: valid for 10 minutes, at most 3 attempts per minute. After the attempts are used, the user must wait for the next minute. |
| BR-USR-015 | Account deletion code: valid for 10 minutes, at most 3 attempts per minute. Invitations are not codes; they are stored in the database and are valid for seven days. |
| BR-USR-016 | Logout removes the authentication cookie. Tokens are not individually revoked on logout. |
| BR-USR-017 | Changing or recovering a password invalidates every token issued before the change. The session that performed the change receives a new token. |
| BR-USR-018 | Authentication tokens are valid for seven days and are renewed at most once per day while the user is active: a request made with a token older than one day receives a new seven-day token. A user inactive for more than seven days must log in again. |
| BR-USR-019 | When an email cannot be sent, the operation that depends on it (email verification, password recovery, password change, account deletion) fails with a generic message telling the user that it cannot continue now. No attempt is consumed, the account keeps working normally, and account registration itself never fails because of email delivery. |
| BR-USR-020 | Email verification is optional and exists only for account security: it is the condition for password recovery. Codes for password change and account deletion are sent to the registered email address even if unverified. The risk that such an address is mistyped or belongs to someone else is accepted. |
| BR-USR-021 | Passwords must contain between 8 and 72 characters. No composition rules (uppercase, digits, symbols) are required. |
| BR-USR-022 | Registration authenticates the new account immediately by setting the session cookie; a separate login is not required. |
| BR-USR-023 | A successful password recovery changes the password and establishes a new authenticated session for that user. |

Related requirements: FR-AUTH-001–004, FR-USR-001–002.

## 2. Companies

| ID | Rule |
| --- | --- |
| BR-CMP-001 | Every company has one creator who acts as its owner. |
| BR-CMP-002 | A company requires a name. Tax identifiers, addresses, and images are not required. The name is trimmed and must have 1 to 255 characters, using only letters (any script), combining marks, digits, spaces and the punctuation `. , ' & + - ( ) / # ° ª º @ _`. |
| BR-CMP-003 | Categories, products, movements, memberships, and invitations belong to a specific company. |
| BR-CMP-004 | Operations involving multiple company-owned records must use records belonging to the same company. |
| BR-CMP-005 | A user may access a company only as its owner or as an authorized member. |
| BR-CMP-006 | Ownership limits must be enforced even when company creation requests are concurrent. |
| BR-CMP-007 | Only the owner may delete a company, and must confirm the deletion by entering its name. |
| BR-CMP-008 | Company deletion permanently removes the company and its associated records, including stock history, memberships and invitations. The company cannot be restored. |

Related requirements: FR-CMP-001–004, NFR-DAT-001, NFR-DAT-004.

## 3. Memberships and permissions

| ID | Rule |
| --- | --- |
| BR-MEM-001 | Company access is based on two relationships: owner and member. Custom roles and permissions are not supported. |
| BR-MEM-002 | Members have administrative access to the inventory of companies they have joined. |
| BR-MEM-003 | Only the owner may invite or remove other members and cancel outgoing invitations. |
| BR-MEM-004 | A user cannot hold more than one membership in the same company. |
| BR-MEM-005 | The owner cannot be removed through ordinary membership management or leave their own company as a member. |
| BR-MEM-006 | A member may voluntarily leave a company. |
| BR-MEM-007 | Removing a membership or voluntarily leaving a company revokes access to subsequent protected operations. |
| BR-MEM-008 | Removing a membership does not erase movements previously recorded by that user. |
| BR-MEM-009 | A company has a configurable maximum number of invited members, excluding its owner. Accepted members and pending, unexpired invitations both count toward it. The default is ten, stored as a database column default so it can vary in a possible future paid plan. |
| BR-MEM-010 | Creating an invitation must not exceed the membership limit, including under concurrent requests. Declining, cancelling, expiry, removal or leaving releases the slot. |
| BR-MEM-011 | Only the company owner may update the company name. Members have administrative access to the inventory but cannot change company settings such as the company name. |

### 3.1 Permission matrix

| Action | Owner | Member |
| --- | :---: | :---: |
| View company and inventory | Yes | Yes |
| Rename company | Yes | No |
| Manage categories and products | Yes | Yes |
| Record and reverse eligible movements | Yes | Yes |
| View movement history and stock status | Yes | Yes |
| Invite or remove other members | Yes | No |
| Cancel outgoing invitations | Yes | No |
| Leave company voluntarily | No | Yes |
| Delete company with name confirmation | Yes | No |

Ownership transfer is not defined. Account deletion must preserve the inventory history of surviving companies; the acting user's recorded name remains unchanged.

Related requirements: FR-MEM-001–005, NFR-SEC-002, NFR-DAT-004, NFR-AUD-001.

## 4. Invitations

| ID | Rule |
| --- | --- |
| BR-INV-001 | Invitations may be issued only by the company owner to an existing registered user. |
| BR-INV-002 | The recipient must explicitly accept an invitation before gaining company access. |
| BR-INV-003 | Invitations are delivered exclusively through the application. |
| BR-INV-004 | A company cannot invite its owner or an existing member. |
| BR-INV-005 | At most one pending, unexpired invitation may exist for the same company and recipient. |
| BR-INV-006 | Invitations have a finite validity period. Expired invitations cannot be accepted. |
| BR-INV-007 | Only the intended recipient may accept or decline their invitation. |
| BR-INV-008 | Only the company owner may cancel an outgoing pending invitation. |
| BR-INV-009 | Accepting an invitation creates the membership and completes the invitation as one logical operation. |
| BR-INV-010 | A completed, declined, cancelled, or expired invitation cannot grant company access. A new invitation is required. |
| BR-INV-011 | Invitations expire after seven days, and companies initially allow ten invited members, counting pending invitations. |
| BR-INV-012 | Only PENDING and ACCEPTED invitation rows are stored. Declined, cancelled and expired invitations are deleted, because keeping them would provide no useful information. |

### 4.1 Invitation lifecycle

The following conceptual states describe invitation behavior. In storage, only PENDING and ACCEPTED are kept: declined, cancelled and expired invitations are deleted, so those states are not persisted (BR-INV-012).

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> ACCEPTED: Recipient accepts
    PENDING --> REJECTED: Recipient declines
    PENDING --> CANCELLED: Owner cancels
    PENDING --> EXPIRED: Validity period ends
    ACCEPTED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
```

A pending, unexpired invitation reserves one membership slot from the moment it is created, so capacity is checked at invitation creation and acceptance needs no new capacity check. Declining, cancelling or expiry releases the slot.

Related requirements: FR-INV-001–006, FR-MEM-005.

## 5. Categories

| ID | Rule |
| --- | --- |
| BR-CAT-001 | A category belongs to exactly one company and has a name. |
| BR-CAT-002 | A product may belong to at most one category. |
| BR-CAT-003 | A product may remain uncategorized and appear in the main inventory. |
| BR-CAT-004 | A product may only be assigned to a category in its own company. |
| BR-CAT-005 | Removing a category removes its classification but moves its products to the uncategorized inventory, preserving their active status, balances, and movement history. |
| BR-CAT-006 | Category removal must never destroy historical stock movements. |
| BR-CAT-007 | Category names are unique within a company, ignoring case and outer spaces, and follow the same character rule as product names (BR-PRD-017). |

Category removal does not remove products or change their stock; existing lifecycle status is preserved.

Related requirements: FR-CAT-001–004.

## 6. Products

### 6.1 Creation and updates

| ID | Rule |
| --- | --- |
| BR-PRD-001 | A product belongs to exactly one company. |
| BR-PRD-002 | A product requires a name, a current stock quantity, and a minimum stock quantity. Its category is optional. |
| BR-PRD-003 | Current and minimum stock quantities must be non-negative integers. |
| BR-PRD-004 | A newly registered product is initialized directly with the supplied initial stock. No automatic movement is generated. |
| BR-PRD-005 | A product may be initialized with zero stock; no movement is generated. |
| BR-PRD-007 | Ordinary product metadata updates cannot directly overwrite the stock balance. Quantity changes require a corresponding movement. |
| BR-PRD-008 | Changing the minimum stock threshold must trigger stock condition evaluation, even if the current quantity does not change. |
| BR-PRD-017 | Product names must be unique within each company, ignoring case and outer spaces. Names may contain letters (including accented letters), digits, spaces, comma, period and hyphen. Percent signs, other symbols and emojis are rejected. A removed product keeps reserving its name. |
| BR-PRD-018 | Product names must not exceed 255 characters. Barcodes are not part of the MVP. |

### 6.2 Removal and restoration

| ID | Rule |
| --- | --- |
| BR-PRD-009 | Removing a product is a logical removal: its identity and historical movement records remain preserved. |
| BR-PRD-010 | Removed products do not appear in the active inventory and cannot receive new ordinary stock operations. |
| BR-PRD-012 | A removed product may be restored by an authorized company user. |
| BR-PRD-013 | Restoration must not automatically assume the stock recorded before removal is still physically available. |
| BR-PRD-014 | Product removal only records the removal timestamp. Name, category, balances and every other field stay unchanged, and no automatic stock movement is generated. |
| BR-PRD-015 | Restoration requests the actual current quantity, defaulting to zero, and directly initializes that balance without generating a movement. The latest restoration timestamp is updated as part of the same operation. |

Restoration preserves existing product metadata. The demonstration client advises the user to review and update product details (including minimum stock) separately if necessary.

Related requirements: FR-PRD-001–010.

## 7. Stock management

| ID | Rule |
| --- | --- |
| BR-STK-001 | A recorded stock quantity cannot be negative. |
| BR-STK-002 | Ordinary changes to active product stock must be represented by recorded movements or reversals. Product creation and restoration initialize stock directly and are exceptions to this rule. |
| BR-STK-003 | Stock operations use positive whole quantities. A zero-quantity operation is invalid. |
| BR-STK-004 | Stock availability status is determined by current and minimum stock quantities. It is distinct from the product's active or removed lifecycle status. |
| BR-STK-005 | Removed products are excluded from stock status evaluation (BR-NTF-001). |

### 7.1 Stock availability

Conditions are evaluated in the following order:

| Status | Condition |
| --- | --- |
| `OUT_OF_STOCK` | Current stock equals zero. |
| `LOW_STOCK` | Current stock is greater than zero and less than or equal to minimum stock. |
| `IN_STOCK` | Current stock is greater than minimum stock. |

A minimum stock of zero means positive stock is normal and zero stock is unavailable. These labels describe the domain; their exact storage or API representation is not decided here.

Related requirements: FR-PRD-007, FR-MOV-004–006, FR-NTF-001.

## 8. Stock movements

### 8.1 Operation rules

| ID | Rule |
| --- | --- |
| BR-MOV-001 | Every movement belongs to one company and contains between one and 100 operations. |
| BR-MOV-002 | Each operation identifies one product, a type (`ENTRY` or `EXIT`), and a positive integer quantity. |
| BR-MOV-003 | `ENTRY` increases stock; `EXIT` decreases stock. |
| BR-MOV-004 | A product may appear at most twice within one movement: once as `ENTRY` and once as `EXIT`. |
| BR-MOV-005 | Duplicate operations of the same type for the same product in a movement are invalid. |
| BR-MOV-006 | Each product in a movement must belong to the company and be eligible for the requested operation. |
| BR-MOV-007 | The demonstration client shall automatically assign the opposite type when a product is selected a second time. Both types remain locked until only one occurrence remains. Quantities remain editable. |
| BR-MOV-008 | A product with both operation types already selected cannot be selected a third time in the same batch. |

### 8.2 Batch processing

| ID | Rule |
| --- | --- |
| BR-MOV-009 | One movement may contain both entries and exits for different products or for the same product. |
| BR-MOV-010 | A single-product operation follows the same rules as a multi-product movement. |
| BR-MOV-011 | If any required operation is invalid or fails, the entire movement must fail without persisting partial balance changes or history. Reversals have the explicit lifecycle exclusions defined in Section 9. |
| BR-MOV-012 | Incoming operations are processed before outgoing operations for each product, regardless of the submitted order. |
| BR-MOV-013 | Concurrent movements must preserve consistent stock and cannot cause negative balances or lost updates. |
| BR-MOV-015 | Repeated submission of the same logical movement must not create unintended duplicate stock changes. Idempotency is governed by BR-IDM-001 to BR-IDM-005. |

Under the entry-before-exit rule, the projected balance is:

`final stock = initial stock + entry quantity - exit quantity`

**Example:** With ten units in stock, an entry of 50 and an exit of 40 produce a final balance of 20. Both operations are retained separately in the history. An exit of 61 in the same example would invalidate the entire batch.

### 8.3 History

| ID | Rule |
| --- | --- |
| BR-MOV-016 | Each recorded movement retains the acting user's name as captured at creation, timestamp, and constituent operations. No direct user or membership reference is stored. The backend obtains the name from the authenticated account, not the request payload. Later name changes, membership removal, or account deletion do not rewrite the recorded name. |
| BR-MOV-017 | Confirmed movement operations cannot be edited or directly deleted through ordinary inventory management. |
| BR-MOV-018 | Corrections are represented as new movements rather than rewriting the original record. |
| BR-MOV-019 | Historical movements remain accessible when products are removed or members lose company access. |
| BR-MOV-020 | Preserve the stock balance before and after each operation to support auditing. |
| BR-MOV-021 | Movement and restoration timestamps record the actual instant of the write, taken after the affected product rows are locked, so that recorded order matches the order in which operations were applied. |
| BR-MOV-022 | Historical operations preserve the product name as recorded when the operation occurred. Later renaming must not rewrite historical names. |

Related requirements: FR-MOV-001–010, NFR-DAT-002–003, NFR-REL-001, NFR-AUD-001.

## 9. Movement reversals

| ID | Rule |
| --- | --- |
| BR-REV-001 | A reversal creates a new record linked to an existing movement in the same company. The same storage structure is used; a movement is a reversal exactly when it references an original movement. |
| BR-REV-002 | Every eligible original `ENTRY` becomes an `EXIT`, and every eligible original `EXIT` becomes an `ENTRY`, preserving its quantity. |
| BR-REV-003 | The original movement remains intact in the history. |
| BR-REV-004 | An original movement may be reversed at most once, including under concurrent requests. |
| BR-REV-005 | Reversals use the current stock balances rather than restoring historical balance snapshots. |
| BR-REV-006 | Products that are removed when a reversal is requested are skipped. The remaining eligible operations are processed normally. |
| BR-REV-007 | Skipped operations are identifiable in the reversal history by comparing the original items with the reversal items. |
| BR-REV-008 | If any eligible operation would violate stock constraints, the entire reversal fails. Skipped operations are not treated as failures. |
| BR-REV-009 | A reversal records the acting user's name as captured at creation, without a direct user or membership reference. |
| BR-REV-010 | The reversal date is the creation time of the reversal record; no separate reversal date is stored. |
| BR-REV-016 | Reversal records cannot themselves be reversed. |
| BR-REV-011 | If all original operations are skipped, the reversal is rejected without creating an empty record. |
| BR-REV-012 | A completed reversal is final; skipped operations are not subsequently applied, even if a product is restored. |
| BR-REV-013 | Automatic lifecycle movements are outside the MVP. |
| BR-REV-014 | If a product has been restored, skip its original operation when the original movement timestamp is less than or equal to the latest restoration timestamp. |
| BR-REV-015 | All failed reversal requests return a generic user-facing error without exposing the cause. Internal logs may retain diagnostic details. |

### 9.1 Example

| Product | Original operation | Quantity | Current product status | Reversal result |
| --- | --- | ---: | --- | --- |
| Rice | ENTRY | 50 | Active | EXIT 50, if stock allows |
| Beans | EXIT | 20 | Removed | Skipped |
| Coffee | EXIT | 15 | Active | ENTRY 15 |

If Rice currently has fewer than 50 units, the reversal fails and Coffee is not updated either. Otherwise, the two eligible operations are committed together, and Beans is recorded as skipped.

### 9.2 Restoration boundary

A product is ineligible if it is currently removed, or if it has a latest restoration timestamp and the original movement timestamp is earlier than or equal to that timestamp. This protects the stock baseline supplied at restoration. Eligibility must be checked consistently with the reversal transaction. No lifecycle versioning is required by the specification.

Related requirements: FR-REV-001–007, NFR-DAT-002–004.

## 10. Stock status and notifications

Notifications are a **client-side concern**. The backend neither stores nor emits alerts; it only guarantees correct stock values and exposes the stock status of products.

| ID | Rule |
| --- | --- |
| BR-NTF-001 | The stock status of an active product is derived from its balances: `OUT_OF_STOCK` when `current_stock = 0`; `LOW_STOCK` when `0 < current_stock <= minimum_stock`; `IN_STOCK` otherwise. A minimum of zero still allows `OUT_OF_STOCK`. |
| BR-NTF-002 | The backend does not persist, create, update, clear or deliver notifications, and has no notification events. |
| BR-NTF-003 | Every operation that changes a product (creation, edit, restoration, removal, movement, reversal) returns the resulting product data, including `current_stock`, `minimum_stock` and status, so the client can evaluate its own notifications. |
| BR-NTF-004 | The backend provides a way to list the active products of a company that are `LOW_STOCK` or `OUT_OF_STOCK`, so the client can rebuild its state on load. |
| BR-NTF-005 | Creating, updating, replacing or removing notifications, and how they are organized, displayed or dismissed, is decided by the client. Dismissal state is not stored by the backend. |

Related requirements: FR-NTF-001–003.

## 11. Request idempotency

Idempotency keys are held in application memory only. Nothing is stored in the database for them.

| ID | Rule |
| --- | --- |
| BR-IDM-001 | Every state-changing request (create, update, delete, restore, invite, accept, reverse, submit batch) made by an authenticated user must carry a client-generated UUID in the `Idempotency-Key` header. Read requests, login, logout and unauthenticated requests are excluded. The client generates the UUID when the operation starts, not when the button is pressed, and keeps the same UUID for that operation until it succeeds. |
| BR-IDM-002 | While a request is being processed, its key (scoped to the user) is marked as in progress. A second request with the same key is rejected as a repeated request without being executed. |
| BR-IDM-003 | When the operation succeeds, the key is kept for one minute (configurable) and any request with the same key in that period is rejected as a repeated request. The original result is not returned. |
| BR-IDM-004 | When the operation fails, the key is released, so the user can retry the same operation with the same key without reloading or recreating it. |
| BR-IDM-005 | Keys are lost when the application restarts and are not shared between instances. This is accepted for a single-instance MVP. |

Related requirements: FR-IDM-001–004.

## 12. Business invariants

These are the core conditions that must remain true across all supported workflows:

1. No user accesses company data without ownership or an authorized membership.
2. No company-owned record is incorrectly linked to another company's records.
3. No recorded stock balance becomes negative.
4. Ordinary changes to active stock require a corresponding movement or reversal; creation and restoration initialize stock directly.
5. No required movement or reversal operation is partially committed.
6. No movement history is destroyed by product removal or membership changes; permanent company deletion removes its own history.
7. No batch contains two operations of the same type for the same product.
8. No movement is reversed more than once.
9. No ownership or membership limit can be bypassed through concurrent requests.
10. A state-changing request is not applied more than once while its idempotency key is held.

## 13. Decisions pending confirmation

The authoritative open-decision list is in [Software Requirements — Open decisions](requirements.md#7-open-decisions). Before implementing a module, confirm its applicable proposed rules and unresolved cases. The confirmed limits, category removal, restoration quantity, batch ordering, and historical product names are binding rules. Reversal edge cases and permanent company/account deletion are now defined. Historical actor names are now defined as immutable name snapshots without user or membership references. Other explicitly proposed rules still require review.
