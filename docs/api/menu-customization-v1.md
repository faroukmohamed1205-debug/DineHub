# Menu customization v1

Apply ledger migration 0005 offline. These paths follow /r/{slug}/v1.
The branch and resource identifiers are UUIDs. Use JSON and tenant Bearer
credentials. Staff editors are owners or managers of that branch.
All prices are integer EGP piastres. Requests cannot set tenant or order
prices. Store both languages and choose Arabic by default on display.

## Catalogue

| Method and path | Role and request | Success |
|---|---|---|
| GET /branches/{branch}/categories | public, no body | 200 items array in sortOrder then slug order, no paging |
| GET /branches/{branch}/menu | public, no body | 200 available items excluding current sellouts |
| PUT /menu/{branch}/categories/{slug} | editor, Category | 200 id and revision |
| GET /menu/{branch}/items/{item} | editor, no body | 200 item including revision, even when unavailable |
| PUT /menu/{branch}/items/{item} | editor, Dish | 200 id and revision |

Category is nameAr, nameEn (nonblank), section food/drinks/dessert and
sortOrder 0–32767. Results also have id, slug and revision. A slug starts
with a lowercase letter and uses lowercase ASCII letters, digits and
hyphens, up to 64 characters. For PUT create omit revision and generate a
new item UUID or category slug. For replacement include the current
integer revision from GET. Replaying an old revision returns 409. Read
back after timeouts. Item changes preserve other catalogue metadata.

Dish requires categorySlug in this branch, name (English), nameAr,
description, descriptionAr, pricePiastres, available boolean, prepMinutes
1–240 and choiceGroups (0–30). Optional nullable fields are imageUrl
(HTTPS or local path) and soldOutUntil (RFC3339 instant). Send the full
editable object on replacement. Each group has id, labelAr, labelEn,
required boolean, optional maxSelections (default 1) and choices (1–50).
Choices have id, labelAr, labelEn, optional extraPiastres (default zero)
and optional pricePiastres. Identifiers are unique within their parent,
1–64 lowercase ASCII letters, digits, hyphens or underscores.

Only one group can replace the base price. It must be required, single
select and price every choice. Its minimum equals the advertised price.
Other groups supply free preferences or per-unit extras. Example group

```json
{"id":"size","labelAr":"الحجم","labelEn":"Size","required":true,"choices":[{"id":"single","labelAr":"سنجل","labelEn":"Single","pricePiastres":3500},{"id":"double","labelAr":"دبل","labelEn":"Double","pricePiastres":5500}]}
```

## Ordering and kitchen

| Method and path | Role and input | Success |
|---|---|---|
| POST /reservations/{id}/orders | owning customer, UUID Idempotency-Key and items | 201 Order, identical replay 200 |
| GET /reservations/{id}/orders | owning guest or authorized reservation staff, no body | 200 page of Orders |
| GET /orders/{id} | owning guest or authorized staff, no body | 200 Order |
| GET /branches/{branch}/kitchen/orders | branch kitchen or manager, no body | 200 page of released active Orders |
| PATCH /orders/{id}/items/{lineId} | branch kitchen or manager, status preparing or ready | 200 updated Order. Same state repeats safely. |

Menu and order lists take limit (1–100, default 50) and opaque cursor,
returning items and nullable nextCursor. Object operations have no paging.
Order includes id, reservationId, status, createdAt, releaseAt,
preparationEtaAt, totalPiastres and items. Each item retains menuItemId,
name, quantity, unitPricePiastres, lineTotalPiastres, status, prepMinutes
and prepStartedAt. Added fields are lineId, nullable nameAr and notes,
additionalPiastres per unit and selectedOptions. Each snapshot option
carries groupId, groupAr, groupEn and all Choice fields including prices.
Pre-migration rows retain their stored name and price. Arabic names and
selections unavailable at purchase are not inferred.

Request example for two Turkish coffees

```json
{"items":[{"menuItemId":"42000000-0000-4000-8000-000000000094","quantity":1,"selections":{"size":["single"]}},{"menuItemId":"42000000-0000-4000-8000-000000000094","quantity":1,"selections":{"size":["double"]},"notes":"بدون سكر"}]}
```

Expected totalPiastres is 9000, with separate line IDs. Send 1–50 lines,
quantity 1–99, optional notes up to 500 characters and selections mapping
group IDs to unique choice ID arrays. Required groups need a choice.
Omit selections on plain items. Combine identical variants into one
quantity. Key carts by variant and rendered tickets by lineId. Existing
kitchen menuItemId paths still work when only one matching line exists.
Line totals equal quantity times the selected base plus per-unit extras
applied to every unit. The server locks the authoritative item rows.
Retries retain the original quote even after menu changes.

Errors use error.code/message/requestId. 400 INVALID_REQUEST covers unknown
choices, missing required options, duplicates, client prices or bad bounds.
400 IDEMPOTENCY_KEY_REQUIRED for absent order key. 401 UNAUTHENTICATED,
403 FORBIDDEN, 404 NOT_FOUND for inaccessible resources. 409 INVALID_STATE,
AMBIGUOUS_LINE, IDEMPOTENCY_CONFLICT or MENU_ITEM_UNAVAILABLE. 413
PAYLOAD_TOO_LARGE above 64 KiB and 429 RATE_LIMITED.
