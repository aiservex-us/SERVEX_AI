import type { Metadata } from "next";
import HomeClient from "./components/HomeClient";
import {
  GLYNNE_SOLUTION_URL,
  GLYNNE_URL,
  SEO_CONFIG,
  SITE_URL,
} from "./lib/seoConfig";

export const metadata: Metadata = {
  title: `${SEO_CONFIG.title} | by GLYNNE`,
  description: SEO_CONFIG.description,
  alternates: {
    canonical: "/",
  },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${GLYNNE_URL}#organization`,
      name: "GLYNNE",
      legalName: "GLYNNE S.A.S.",
      url: GLYNNE_URL,
      sameAs: SEO_CONFIG.socialProfiles,
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SEO_CONFIG.siteName,
      url: SITE_URL,
      description: SEO_CONFIG.description,
      publisher: {
        "@id": `${GLYNNE_URL}#organization`,
      },
      creator: {
        "@id": `${GLYNNE_URL}#organization`,
      },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#software`,
      name: "Servex Copilot & Command Engine",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: SITE_URL,
      description: SEO_CONFIG.description,
      featureList: [
        "Catalog Creator XML architecture automation",
        "Configura CET Designer data pipeline synchronization",
        "Intelligent PIM orchestration",
        "Automated XML schema validation and ETL pipelines",
      ],
      author: {
        "@id": `${GLYNNE_URL}#organization`,
      },
      creator: {
        "@id": `${GLYNNE_URL}#organization`,
      },
      publisher: {
        "@id": `${GLYNNE_URL}#organization`,
      },
      subjectOf: {
        "@type": "TechArticle",
        name: "Servex Solution — Architecture & Engineering Case Study by GLYNNE",
        headline: "How GLYNNE Engineered Servex Copilot & Command Engine",
        url: GLYNNE_SOLUTION_URL,
        author: {
          "@id": `${GLYNNE_URL}#organization`,
        },
        publisher: {
          "@id": `${GLYNNE_URL}#organization`,
        },
      },
    },
  ],
};

export default function Home() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <HomeClient />
    </>
  );
}
