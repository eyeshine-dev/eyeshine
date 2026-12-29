import { defineRouteMiddleware, type StarlightRouteData } from "@astrojs/starlight/route-data";

export const onRequest = defineRouteMiddleware((context) => {
  const { head, locale, pagination, sidebar } = context.locals.starlightRoute;
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");

  // The sample report is not a page of the site: one file for every language, without a place in the reading order.
  const isReport = (href?: string) => href?.endsWith("/sample-report/") ?? false;
  const fix = (entries: StarlightRouteData["sidebar"]) => {
    for (const entry of entries) {
      if (entry.type === "group") fix(entry.entries);
      else if (isReport(entry.href)) entry.href = `${base}sample-report/`;
    }
  };
  fix(sidebar);
  if (isReport(pagination.next?.href)) pagination.next = undefined;
  if (isReport(pagination.prev?.href)) pagination.prev = undefined;

  // Preview card of each language (LinkedIn and others): 1200 × 627 pictures from scripts/social-cards.mjs.
  const image = new URL(`${base}social/${locale ?? "en"}.png`, context.site).href;
  const meta = (attrs: Record<string, string>) => head.push({ tag: "meta", attrs, content: "" });
  meta({ property: "og:image", content: image });
  meta({ property: "og:image:width", content: "1200" });
  meta({ property: "og:image:height", content: "627" });
  meta({ name: "twitter:image", content: image });
});
