import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

// GitHub Pages serves the site under /<repository>. With a custom domain: SITE_URL=https://eyeshine.dev SITE_BASE=/
const site = process.env.SITE_URL ?? "https://eyeshine-dev.github.io";
const base = process.env.SITE_BASE ?? "/eyeshine";
const repository = "https://github.com/eyeshine-dev/eyeshine";

const tutorial = (slug, en, es, fr) => ({ slug: `tutorial/${slug}`, label: en, translations: { es, fr } });

export default defineConfig({
  site,
  base,
  trailingSlash: "always",
  integrations: [
    starlight({
      title: "eyeshine",
      description:
        "Visual testing for Playwright and Cypress. Pixels find the change; people decide if it matters.",
      logo: { dark: "./src/assets/logo-dark.svg", light: "./src/assets/logo-light.svg", alt: "" },
      favicon: "/favicon.svg",
      defaultLocale: "root",
      locales: {
        root: { label: "English", lang: "en" },
        es: { label: "Español", lang: "es" },
        fr: { label: "Français", lang: "fr" },
      },
      social: [{ icon: "github", label: "GitHub", href: repository }],
      editLink: { baseUrl: `${repository}/edit/main/website/` },
      customCss: [
        "@fontsource-variable/atkinson-hyperlegible-next",
        "@fontsource-variable/atkinson-hyperlegible-mono",
        "./src/styles/theme.css",
      ],
      components: {
        Hero: "./src/components/Hero.astro",
        Footer: "./src/components/Footer.astro",
        PageTitle: "./src/components/PageTitle.astro",
      },
      routeMiddleware: "./src/route-data.ts",
      sidebar: [
        {
          label: "Tutorial",
          translations: { es: "Tutorial", fr: "Tutoriel" },
          items: [
            tutorial(
              "1-first-baseline",
              "1. Your first baseline",
              "1. Tu primera baseline",
              "1. Votre première baseline",
            ),
            tutorial(
              "2-catch-a-change",
              "2. Catch a change",
              "2. Caza un cambio",
              "2. Attraper un changement",
            ),
            tutorial(
              "3-moving-parts",
              "3. Leave moving parts out",
              "3. Deja fuera lo que se mueve",
              "3. Écarter ce qui bouge",
            ),
            tutorial(
              "4-ai-rules",
              "4. Rules in plain words",
              "4. Reglas con tus palabras",
              "4. Des règles en clair",
            ),
            tutorial(
              "5-review",
              "5. Let a person decide",
              "5. Que decida una persona",
              "5. Laisser une personne décider",
            ),
            tutorial(
              "6-pull-requests",
              "6. Review in pull requests",
              "6. Revisa en las pull requests",
              "6. Relire dans les pull requests",
            ),
          ],
        },
        {
          label: "Good to know",
          translations: { es: "Conviene saber", fr: "Bon à savoir" },
          items: [
            {
              slug: "privacy",
              label: "What leaves your machine",
              translations: { es: "Qué sale de tu equipo", fr: "Ce qui sort de votre machine" },
            },
            {
              link: "/sample-report/",
              label: "A real report",
              translations: { es: "Un informe real", fr: "Un vrai rapport" },
              attrs: { target: "_blank" },
            },
          ],
        },
        {
          label: "Reference",
          translations: { es: "Referencia", fr: "Référence" },
          items: [
            "configuration",
            "names",
            "commands",
            "review",
            "github",
            "recorded-answers",
            "cypress",
            "ai-eval",
            "mcp",
            "benchmarks",
          ].map((page) => `reference/${page}`),
        },
      ],
    }),
  ],
});
