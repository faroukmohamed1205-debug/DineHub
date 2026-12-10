import type { Metadata } from "next";
import { TenantThemeProvider } from "../lib/theme";
import "./styles.css";

export const metadata: Metadata = {
  title: "داين هب | تشغيل المطعم",
  description: "إدارة حجوزات المطعم ومتابعة طلبات المطبخ",
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <TenantThemeProvider>{children}</TenantThemeProvider>
      </body>
    </html>
  );
}
