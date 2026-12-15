export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "https://servex-copilot.vercel.app");

export const GLYNNE_URL = "https://axglynne.com/";
export const GLYNNE_SOLUTION_URL = "https://axglynne.com/Servex_solution";

export const SEO_CONFIG = {
  title: "Servex Copilot — Next-Gen XML & Catalog Orchestration",
  description:
    "Automate Catalog Creator XML architectures and Configura CET Designer data pipelines. Servex Copilot delivers deterministic PIM orchestration and automated XML schema validation, engineered by GLYNNE.",
  siteName: "Servex Copilot",
  creator: "GLYNNE",
  publisher: "GLYNNE S.A.S.",
  ogImage: "/imgMain1.png",
  socialProfiles: [
    "https://www.youtube.com/@AXGLYNNE",
    "https://www.instagram.com/glynneai/",
    "https://www.linkedin.com/in/alexander-quiroga-a992452b4/",
  ],
} as const;
