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

## Config
`CART_MAX_ITEMS` (default 50, max 200).

## Notes
- No rate limiting is applied yet: `@Throttle` is only effective when a `ThrottlerGuard` is
  registered, and none is registered globally. Guest abuse is bounded by the line cap, the
  quantity cap and cascade cleanup.
