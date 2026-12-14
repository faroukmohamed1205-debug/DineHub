# Staff browser checks

Chromium captured these screens on a local production build containing the kitchen, authentication and restaurant changes together. The API used PostgreSQL 16 and Redis 7 with the repository seed and disposable integration-test accounts and orders. No external tenant was used.

| Capture | Check |
| --- | --- |
| [Sign-in](signin.png) | Arabic password login in the Golden Jewel tenant |
| [Overview](manager.png) | Branch-local day, deposits and occupancy |
| [Kitchen](progress.png) | Turkish coffee at 35 and 55 EGP, different notes and independent actions |
| [Menu](coffee.png) | English editor opened from the paginated catalogue |
| [Tables](tables.png) | English tablet layout at 980 CSS pixels |

## Repeat on a disposable database

1. Load the schema and seed. Run the API and a production web build with the API origin set at both build and start. Use isolated owner and manager accounts for the seeded Golden Jewel branch.
2. Open `/r/golden-jewel/staff` as the owner. Invite a kitchen user. Open the returned link privately, set a password, then verify a second attempt is refused. Check that the token fragment disappears.
3. Use the paid reservation helper in `tests/test_menu_variants.py` and post single and double coffees with distinct notes. In Kitchen, start just one line. Mark that line ready and verify the sibling still offers Start item. Inspect the PATCH URLs for distinct line IDs.
4. As the manager, switch to English, search for Turkish coffee, inspect its price group, and save without changing the prices. Verify the catalogue refresh and the existing ticket totals.
5. As the owner, switch to a tablet viewport, open Tables, and check the current branch. In two tabs edit the same branch revision. The second save must report a conflict and offer refresh.
