import type { Metadata, Viewport } from "next";
import { Figtree, Montserrat } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Providers } from "@/components/providers";
import "./globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
});

/** Headings and the wordmark: the geometric sans of the Daljir One logo. */
const montserrat = Montserrat({
  subsets: ["latin"],
  variable: "--font-montserrat",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.WEB_ORIGIN ?? "https://daljirone.com"),
  title: { default: "Daljir One", template: "%s · Daljir One" },
  description:
    "One Platform. Every Business. Inventory, point of sale, purchasing and credit for every business, by Daljir Technology.",
  applicationName: "Daljir One",
  openGraph: {
    type: "website",
    siteName: "Daljir One",
    title: "Daljir One",
    description:
      "One Platform. Every Business. Inventory, point of sale, purchasing and credit for every business, by Daljir Technology.",
    images: [
      { url: "/brand/og-image.png", width: 1200, height: 630, alt: "Daljir One — One Platform. Every Business." },
    ],
  },
  twitter: { card: "summary_large_image", images: ["/brand/og-image.png"] },
};

export const viewport: Viewport = {
  themeColor: "#000922",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <html lang={locale} className={`${figtree.variable} ${montserrat.variable} h-full antialiased`}>
      <body className="min-h-full">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
