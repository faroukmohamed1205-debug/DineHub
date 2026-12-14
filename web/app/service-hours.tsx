"use client";

import { useState, type FormEvent } from "react";
import type { ServiceHours, ServiceWindow } from "../lib/api";
import { useLabels } from "../lib/labels";

const weekdays = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];

function DayFields({ index, window }: { index: number; window: ServiceWindow | null }) {
  const {tr,locale,language}=useLabels();
  const [open, setOpen] = useState(window !== null);
  return (
    <fieldset className="flex flex-wrap items-end gap-3 border-b border-line pb-3">
      <legend className="text-sm font-bold">{tr(weekdays[index])}</legend>
      <label className="flex items-center gap-2 pb-2">
        <input type="checkbox" name={`open-${index}`} checked={open} onChange={event => setOpen(event.target.checked)} />
        {tr("يوم خدمة")}
      </label>
      {open && <>
        <label className="grid gap-1 text-sm">{tr("الفتح")}
          <input className="field" dir="ltr" type="time" name={`opens-${index}`} defaultValue={window?.opensAt} required />
        </label>
        <label className="grid gap-1 text-sm">{tr("الإغلاق")}
          <input className="field" dir="ltr" type="time" name={`closes-${index}`} defaultValue={window?.closesAt} required />
        </label>
      </>}
    </fieldset>
  );
}

export function ServiceHoursEditor({ hours, busy, save }: {
  hours: ServiceHours;
  busy: boolean;
  save: (days: ServiceHours["days"]) => Promise<void>;
}) {
  const {tr,locale,language}=useLabels();
  const [enabled, setEnabled] = useState(hours.days !== null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const days = weekdays.map((_, index) => form.has(`open-${index}`) ? {
      opensAt: String(form.get(`opens-${index}`)),
      closesAt: String(form.get(`closes-${index}`)),
    } : null);
    void save(enabled ? days : null);
  }

  return (
    <form className="mt-4 space-y-3" onSubmit={submit}>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />
        {tr("تطبيق جدول أسبوعي")}
      </label>
      {enabled && <>
        <p className="text-sm text-muted">{tr("الأوقات بتوقيت الفرع. الإغلاق قبل الفتح يعني اليوم التالي. تساوي الوقتين يعني ٢٤ ساعة.")}</p>
        {weekdays.map((day, index) => <DayFields key={day} index={index} window={hours.days?.[index] ?? null} />)}
      </>}
      <button className="action" disabled={busy}>{tr("حفظ مواعيد الخدمة")}</button>
    </form>
  );
}
