import type { Metadata, Viewport } from "next";
import { Figtree, Montserrat } from "next/font/google";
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
  metadataBase: new URL(process.env.ADMIN_ORIGIN ?? "https://admin.daljirone.com"),
  title: { default: "Daljir One Admin", template: "%s · Daljir One Admin" },
  description: "Platform administration for Daljir One.",
  applicationName: "Daljir One",
  openGraph: {
    type: "website",
    siteName: "Daljir One",
    title: "Daljir One Admin",
    description: "Platform administration for Daljir One.",
    images: [
      { url: "/brand/og-image.png", width: 1200, height: 630, alt: "Daljir One — One Platform. Every Business." },
    ],
  },
  twitter: { card: "summary_large_image", images: ["/brand/og-image.png"] },
};

export const viewport: Viewport = {
  themeColor: "#000922",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${figtree.variable} ${montserrat.variable} h-full antialiased`}>
      <body className="min-h-full">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
