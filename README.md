# DineHub

[![CI](https://github.com/faroukmohamed1205-debug/DineHub/actions/workflows/ci.yml/badge.svg)](https://github.com/faroukmohamed1205-debug/DineHub/actions/workflows/ci.yml)

Restaurant table reservation and pre-ordering platform for the Egyptian market.

## What it does
- Customers find a table by mood, reserve it, and pre-order food before arriving.
- Restaurants get a reception screen, a kitchen display, and an admin portal.

## Differentiators
1. Real table locking (Redis Redlock), so the same table can never be booked twice.
2. A small deposit deducted from the bill, which cuts no-shows.
3. Pre-orders synced to the kitchen 15 to 20 minutes before the guest arrives.
4. Flat monthly subscription, no commission per guest.
5. Arabic-first and built for Egypt, including cash and wallet payments.
6. Book by mood: every table is tagged quiet / family / friends / window / study.

## Architecture
- Clients: Expo customer app, staff POS and kitchen display, Next.js admin portal.
- Edge: Cloudflare WAF, Caddy single origin, API gateway, Redis rate limiter, WebSocket for live table updates.
- Booking engine: Redis Redlock hold for 10 minutes, confirmed on payment, auto-released on expiry.
- Data: PostgreSQL 16 (ACID, PostGIS, tstzrange exclusion constraint), Redis 7 cluster, BullMQ / RabbitMQ.
- Rules: prices computed server-side only, idempotency keys on booking and order creation, maximum 3 active reservations per phone number, pending reservations expire after 15 minutes.

## Build stages
1. Docs, API contract, PostgreSQL schema and seed data.
2. Customer app screens.
3. Staff reception and kitchen screens.
4. Backend integration and real time.
5. Testing and store release.

## Continuous integration
Every pull request runs the backend suite, the frontend checks and the image builds. See `docs/ci.md`.
