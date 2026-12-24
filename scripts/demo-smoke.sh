#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source scripts/demo-compose.sh

api="http://localhost:${API_PORT:-8000}/v1"
request() {
  curl --fail-with-body --silent --show-error --max-time 15 "$@"
}

python_in_api() {
  demo_compose exec -T api python -c "$1"
}

field() {
  python_in_api "import json, sys; print(json.load(sys.stdin)$1)"
}

post() {
  local path=$1 body=$2 token=${3:-}
  local headers=(-H 'Content-Type: application/json')
  if [[ -n $token ]]; then
    headers+=(-H "Authorization: Bearer $token")
    headers+=(-H "Idempotency-Key: $(python_in_api 'from uuid import uuid4; print(uuid4())')")
  fi
  request "${headers[@]}" --data "$body" "$api/$path"
}

login() {
  local role=$1
  local session
  session=$(post dev/sessions "{\"role\":\"$role\"}")
  printf '%s' "$session" | python_in_api "import json, sys; p = json.load(sys.stdin)['principal']; assert p.get('role', p['type']) == '$role'; print(p, file=sys.stderr)"
  printf '%s' "$session" | field "['sessionToken']"
}

customer=$(login customer)
manager=$(login manager)
reception=$(login reception)
kitchen=$(login kitchen)
printf 'Signed in as customer, manager, reception and kitchen.\n'

restaurant=$(request "$api/restaurants" | field "['items'][0]['id']")
branch=$(request "$api/restaurants/$restaurant/branches" | field "['items'][0]['id']")
read -r start end <<< "$(python_in_api 'from datetime import UTC, datetime, timedelta; start = datetime.now(UTC).replace(microsecond=0) + timedelta(minutes=8); print(start.isoformat(), (start + timedelta(hours=1)).isoformat())')"

# Starting within 15 minutes makes the pre-order visible to the kitchen immediately.
tables=$(request --get --data-urlencode "startAt=$start" --data-urlencode "endAt=$end" \
  --data-urlencode 'partySize=2' --data-urlencode 'mood=quiet' "$api/branches/$branch/availability")
printf 'Quiet tables: %s\n' "$(printf '%s' "$tables" | field "[\"items\"]")"
table=$(printf '%s' "$tables" | python_in_api "import json, sys; tables = json.load(sys.stdin)['items']; assert tables and all(t['mood'] == 'quiet' for t in tables); print(tables[0]['id'])")

# The guest picks a start time only: how long the table is held is the house's
# decision, so sending slot.endAt is a 400 and not a duration the guest controls.
hold=$(post reservations "{\"tableId\":\"$table\",\"partySize\":2,\"slot\":{\"startAt\":\"$start\"}}" "$customer")
reservation=$(printf '%s' "$hold" | python_in_api "import json, sys; r = json.load(sys.stdin); assert r['status'] == 'held', r['status']; print(r['id'])")
printf 'Held reservation %s.\n' "$reservation"

payment=$(post "reservations/$reservation/payments" '{"purpose":"deposit","method":"cash"}' "$reception")
printf '%s' "$payment" | python_in_api "import json, sys; p = json.load(sys.stdin); assert p['status'] == 'paid' and p['method'] == 'cash'; print('Cash deposit recorded:', p['amountPiastres'], 'piastres')"

# Menu images must work from the web origin, including without Caddy.
web_origin="http://localhost:${DEMO_STAFF_PORT:-3100}"
photo=$(request "$api/branches/$branch/menu" | python_in_api 'import json, sys; print(next(row["imageUrl"] for row in json.load(sys.stdin)["items"] if (row.get("imageUrl") or "").endswith("/menu/golden-jewel-mixed-grill.svg")))')
for asset in /assets/golden-jewel.svg "$photo"; do
  mime=$(request -o /dev/null -w '%{content_type}' "$web_origin$asset")
  [[ "$mime" == image/* ]] || { echo "Expected image at $asset, got $mime" >&2; exit 1; }
done

item=$(request "$api/branches/$branch/menu" | field "['items'][0]['id']")
order=$(post "reservations/$reservation/orders" "{\"items\":[{\"menuItemId\":\"$item\",\"quantity\":2}]}" "$customer")
order_id=$(printf '%s' "$order" | field "['id']")

printf '\nReservation (manager):\n'
request -H "Authorization: Bearer $manager" "$api/reservations/$reservation" |
  python_in_api "import json, sys; r = json.load(sys.stdin); assert r['status'] == 'confirmed'; print(json.dumps(r, indent=2))"

printf '\nKitchen order (kitchen):\n'
request -H "Authorization: Bearer $kitchen" "$api/branches/$branch/kitchen/orders" |
  python_in_api "import json, sys; order = next(o for o in json.load(sys.stdin)['items'] if o['id'] == '$order_id'); assert order['reservationId'] == '$reservation' and order['status'] == 'placed'; print(json.dumps(order, indent=2))"

# The kitchen walks the order forward and the guest watches it happen: after each
# staff transition the guest reads the same order back, so the customer-visible
# status is proven on the live stack and not only in the unit suite.
printf '\nKitchen walks the order and the guest follows it:\n'
for status in preparing ready; do
  request -X PATCH -H 'Content-Type: application/json' -H "Authorization: Bearer $kitchen" \
    --data "{\"status\":\"$status\"}" "$api/orders/$order_id" |
    python_in_api "import json, sys; o = json.load(sys.stdin); assert o['status'] == '$status', o['status']; print('kitchen ->', o['status'])"
  request -H "Authorization: Bearer $customer" "$api/orders/$order_id" |
    python_in_api "import json, sys; o = json.load(sys.stdin); assert o['status'] == '$status', o['status']; print('guest sees', o['status'])"
done

if [[ ${1:-} == --marketplace ]]; then
  request "$api/directory/restaurants" | python_in_api '
import json, sys
cards = json.load(sys.stdin)["items"]
assert {c["slug"] for c in cards} == {"golden-jewel", "nile-table", "cedar-grill", "canal-cafe"}
assert len(cards) == len({c["branchId"] for c in cards}) == 4
assert all(c["name"]["ar"] and c["name"]["en"] for c in cards)
'
  request "$api/directory/restaurants?cuisine=cafe" | python_in_api '
import json, sys
assert [c["slug"] for c in json.load(sys.stdin)["items"]] == ["canal-cafe"]
'
  request -H "Authorization: Bearer $customer" "$api/me/bookings" |
    python_in_api "import json,sys; assert any(r['id']=='$reservation' for r in json.load(sys.stdin)['items'])"
  request -H "Authorization: Bearer $customer" "$api/me/favorites" |
    python_in_api 'import json,sys; assert isinstance(json.load(sys.stdin)["items"], list)'
  # A second tenant session must resolve to the same fictional account.
  second=$(request -H 'Content-Type: application/json' --data '{"role":"customer"}' \
    "${api%/v1}/r/canal-cafe/v1/dev/sessions" | field "['sessionToken']")
  request -H "Authorization: Bearer $second" "${api%/v1}/r/canal-cafe/v1/me/bookings" |
    python_in_api "import json,sys; assert any(r['id']=='$reservation' and r['slug']=='golden-jewel' for r in json.load(sys.stdin)['items'])"
  echo 'Marketplace directory, filters, history and favorites passed.'
fi
