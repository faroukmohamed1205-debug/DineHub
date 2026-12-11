"""Optional receipt deletion after a claim reaches a terminal state."""
import os


def retention_days():
    value = os.getenv("RECEIPT_RETENTION_DAYS", "")
    if not value:
        return None
    if len(value) > 6 or not value.isascii() or not value.isdecimal() or not 1 <= int(value) <= 365000:
        raise RuntimeError("RECEIPT_RETENTION_DAYS must be a positive number of days (1–365000).")
    return int(value)


async def purge_receipts(repo, days):
    async with repo.scoped() as db:
        await db.execute(
            """WITH due AS (
                   SELECT id FROM deposit_transfers
                   WHERE status IN ('confirmed','rejected','expired')
                     AND COALESCE(reviewed_at, receipt_closed_at) <= clock_timestamp() - make_interval(days => $1)
                     AND (receipt_url_enc IS NOT NULL OR receipt_image_enc IS NOT NULL)
                   ORDER BY COALESCE(reviewed_at, receipt_closed_at), id
                   LIMIT 100 FOR UPDATE SKIP LOCKED
               )
               UPDATE deposit_transfers d
               SET receipt_url_enc=NULL, receipt_image_enc=NULL, receipt_content_type=NULL
               FROM due WHERE d.id=due.id""",
            days,
        )
