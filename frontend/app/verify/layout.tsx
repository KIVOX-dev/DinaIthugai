import type { Metadata } from "next";
import "../globals.css";
import { fontVars } from "@/lib/fonts";

export const metadata: Metadata = { title: "Press ID verification · DINAIDHIGAI", robots: { index: false, follow: false } };

/** Standalone layout: the QR verification page must load fast on any phone, without the site chrome. */
export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ta" className={fontVars}>
      <body className="min-h-screen bg-paper2">{children}</body>
    </html>
  );
}
