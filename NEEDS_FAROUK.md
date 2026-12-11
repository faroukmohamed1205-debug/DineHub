# Waiting on Farouk

Sorted by priority. Each item needs something only you can give: money, an account, a legal decision, or a credential. Nothing here can be unblocked by code.

**1. OTP provider and budget (task 6)**
Booking needs a verified phone, and there is no SMS provider configured. This is a running cost per message, not a one-off. I need you to pick a provider and approve a monthly ceiling before I build behind the interface. What I need from you: which provider, and a monthly EGP cap.

**2. Deployment: host, domain, HTTPS, staging (task 14)**
There is no production database, no host and no domain. A small VPS plus a domain is roughly 5 USD a month, but I will not buy anything. What I need from you: approval to spend, and either the VPS/domain credentials or you create them and hand me the names.

**3. Google Play account for the Android build (task 16)**
A signed Android bundle needs a Play developer account (one-off fee) and a data safety form. I will not sign up or pay. What I need from you: the account, or a decision to ship the test build outside Play first.

**4. Notification credentials (task 11)**
Push notifications need a real provider key and a sender identity. I will wire the interface and leave the credential slot empty. What I need from you: the key, when you have it.

**5. Payment gateway for a real deposit (later)**
The transfer deposit works today with a receipt a human reviews. A real gateway (Paymob or Fawry) needs a commercial account and KYC. Not a launch blocker. What I need from you: a decision on whether the pilot goes live on manual transfer only.

**6. Approve or reject the corrected marketplace design**
`docs/marketplace-design.md` on PR #50. I corrected it against the live schema: booking already requires a verified phone, the platform table is `customer_accounts` because `customers` is already taken by the tenant table, the merge is a resumable backfill, and rollback keeps the backfilled data. What I need from you: a yes, or what to change.

**7. Nothing else.**
Everything else on the task list is unblocked engineering and does not need you.
