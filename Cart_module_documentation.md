# Cart Module

Carts for guests (guest token) and `USER` buyers (access token). Phase 2 covers
cart CRUD; merge-on-login and checkout arrive in Phase 3.

## Ownership
- A cart has exactly one owner: `user_id` (the canonical cart) or `guest_id`
  (FK to `guest_sessions.guest_id`, `ON DELETE CASCADE`). When the hourly job
  deletes an expired guest session, its cart and lines go with it.
- Carts are created lazily on the first add (race-safe through the unique owner columns).
- `CartOwnerGuard` accepts either token. VENDOR and ADMIN access tokens get `403`.

## Eligibility (shared with direct orders: `orders/order-rules.ts`)
Ads that are inactive, owned by the buyer, bid-enabled, or without a price are rejected on add
and flagged (`available: false` + `unavailableReason`) on `GET /cart`.

## Endpoints
| Method | Path | Notes |
|---|---|---|
| GET | `/cart` | Lines with live price, `priceChanged`, availability, totals (available lines only). |
| GET | `/cart/count` | `{ itemCount }` = sum of quantities. |
| POST | `/cart/items` | `{ adId, quantity = 1 }`. Existing line: quantity added, capped at 99. 409 over `CART_MAX_ITEMS`. |
| PATCH | `/cart/items/:adId` | `{ quantity }` (1-99). 404 if not in cart. |
| DELETE | `/cart/items/:adId` | Idempotent, 204. |
| DELETE | `/cart` | Idempotent, 204. |
| POST | `/cart/checkout` | USER only (guest: 401). Header `Idempotency-Key`; body `{ address, message?, expectedTotal }`. |

## Guest -> user merge (login)
`POST /auth/login` already requires the guest token. For `USER` logins `AuthService.login(dto, guestId)`
calls `CartMergeService.mergeGuestCart` (one transaction, lock order guest cart -> user cart):
- same ad in both carts: larger quantity wins;
- own ads are skipped (`OWN_AD`); lines beyond `CART_MAX_ITEMS` are skipped (`CART_FULL`);
- the guest cart is deleted afterwards, so repeating the merge is a no-op;
- a merge failure is logged and never blocks login. The response carries `cartMerge: { merged, skipped[] }`.

## Checkout
One transaction: lock the cart, check the idempotency record, re-validate every line with the shared
order rules, compare the live total with `expectedTotal`, create one `order_groups` row and one PENDING
order per line, empty the cart. Seller notifications are sent after commit.
- 409 `CART_ITEMS_UNAVAILABLE` (nothing ordered, `details` lists the lines) / 409 `PRICE_CHANGED` (`details.total`).
- Same key + same body: 200 with `Idempotent-Replayed: true`. Same key, different body: 422.
- Error responses now include `code` / `details` when the exception provides them (`GlobalExceptionFilter`).
- No payment is taken; `order_groups.payment_*` are inert until a gateway exists.

## Config
`CART_MAX_ITEMS` (default 50, max 200).

## Notes
- No rate limiting is applied yet: `@Throttle` is only effective when a `ThrottlerGuard` is
  registered, and none is registered globally. Guest abuse is bounded by the line cap, the
  quantity cap and cascade cleanup.
