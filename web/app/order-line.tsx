import { money, type Order } from "../lib/api";
import { useTenantTheme } from "../lib/theme";

export function OrderLine({ item }: { item: Order["items"][number] }) {
  const { language } = useTenantTheme();
  const ar = language === "ar";
  return <div className="min-w-0 wrap-anywhere">
    <strong>{item.quantity.toLocaleString(language)} × <bdi>{ar && item.nameAr || item.name}</bdi></strong>
    <p className="text-sm"><bdi>{money(item.lineTotalPiastres, language)}</bdi></p>
    {item.selectedOptions.map(option => (
      <p key={option.groupId + ":" + option.id} className="text-sm">
        {ar ? option.groupAr : option.groupEn} · {ar ? option.labelAr : option.labelEn}
      </p>
    ))}
    {item.notes && <p dir="auto" className="notice mt-2 whitespace-pre-wrap">{item.notes}</p>}
  </div>;
}
