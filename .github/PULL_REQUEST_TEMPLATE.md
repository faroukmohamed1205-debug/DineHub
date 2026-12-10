## What changed

<!-- One paragraph. What does this pull request do, and why. -->

## How it was verified

- [ ] `python -m pytest tests -q`
- [ ] `npm --prefix mobile run typecheck`
- [ ] `npm --prefix web run typecheck`
- [ ] Manually exercised the changed screen or route

## Checklist

- [ ] The change is one concern, branched off `main`
- [ ] New or changed routes have a row in `backend/policies/policy.csv`
- [ ] Tenant-owned queries go through `TenantRepository`
- [ ] `docs/api-contract.md` updated if the contract changed
- [ ] No secrets, keys or real customer data in the diff
- [ ] Every CI check green before merge

## Anything the reviewer should know

<!-- Risky areas, follow-ups, screenshots. -->
