import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { GLYNNE_URL, SEO_CONFIG, SITE_URL } from "./lib/seoConfig";

const interFont = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "servexcopilot",
    template: "%s | servexcopilot",
  },
  description: SEO_CONFIG.description,
  applicationName: SEO_CONFIG.siteName,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
    ],
    shortcut: ["/favicon.ico"],
  },
  keywords: [
    "Servex Copilot",
    "Servex Command",
    "Servex US",
    "Catalog Creator XML",
    "Configura CET Designer",
    "PIM orchestration",
    "XML schema validation",
    "automated ETL pipelines",
    "GLYNNE",
    "axglynne",
    "Servex Solution",
  ],
  authors: [{ name: SEO_CONFIG.creator, url: GLYNNE_URL }],
  creator: SEO_CONFIG.creator,
  publisher: SEO_CONFIG.publisher,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "/",
    siteName: SEO_CONFIG.siteName,
    title: `${SEO_CONFIG.title} | by GLYNNE`,
    description: SEO_CONFIG.description,
    images: [
      {
        url: SEO_CONFIG.ogImage,
        width: 1200,
        height: 630,
        alt: "Servex Copilot — XML & Catalog Orchestration Engine engineered by GLYNNE",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SEO_CONFIG.title} | by GLYNNE`,
    description: SEO_CONFIG.description,
    images: [SEO_CONFIG.ogImage],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  other: {
    google: "notranslate",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" translate="no" className="notranslate">
      <body
        className={`${interFont.variable} ${jetbrainsMono.variable} antialiased notranslate`}
      >
        {children}
      </body>
    </html>
  );
}
