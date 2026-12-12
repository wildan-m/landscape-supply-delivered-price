import type { Metadata, Viewport } from "next";
import { SiteHeader } from "@/components/site-header";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Groundload · Landscape materials, delivered price", template: "%s · Groundload" },
  description: "Mulch, soil, gravel and stone from local yards, every price shown with delivery to your address included.",
};

export const viewport: Viewport = {
  themeColor: "#364e2f",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col font-sans text-stone-900">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-stone-200/80 bg-white/60">
          <div className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-6 text-xs text-stone-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>Groundload. Delivered prices for bulk landscape materials.</p>
            <p>Every person, yard and record shown is fictional test data.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
