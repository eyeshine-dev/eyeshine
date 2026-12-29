// Checks the built site (dist) and the translations. Runs at the end of `pnpm build`.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const website = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(website, "dist");
const docs = join(website, "src/content/docs");
const base = (process.env.SITE_BASE ?? "/eyeshine").replace(/\/?$/, "/");
const problems = [];
const walk = (dir, extension) =>
  readdirSync(dir, { recursive: true })
    .filter((file) => file.endsWith(extension))
    .map((file) => file.replaceAll("\\", "/"));

// 1. Every internal link, picture and anchor exists.
const pages = new Map(walk(dist, ".html").map((file) => [file, readFileSync(join(dist, file), "utf8")]));
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
for (const [file, html] of pages) {
  const here = new URL(base + file.replace(/index\.html$/, ""), "http://site");
  const body = html.replace(/<script[\s\S]*?<\/script>|<pre[\s\S]*?<\/pre>/g, "");
  for (const [, raw] of body.matchAll(/\s(?:href|src|poster)="([^"]*)"/g)) {
    const link = raw.replaceAll("&amp;", "&").replaceAll("&#38;", "&");
    if (/^(?:data|mailto):/.test(link)) continue;
    const url = new URL(link, here);
    if (url.origin !== "http://site") continue;
    if (!url.pathname.startsWith(base)) {
      problems.push(`${file}: ${link} is outside ${base}`);
      continue;
    }
    let path = decodeURIComponent(url.pathname.slice(base.length));
    if (path === "" || path.endsWith("/")) path += "index.html";
    if (!existsSync(join(dist, path)) || statSync(join(dist, path)).isDirectory())
      problems.push(`${file}: broken link ${link}`);
    else if (
      url.hash &&
      path.endsWith(".html") &&
      !ids(pages.get(path) ?? "").has(decodeURIComponent(url.hash.slice(1)))
    )
      problems.push(`${file}: no anchor ${link}`);
  }
  // 2. Nothing is loaded from other servers: the privacy page says so.
  for (const [tag] of body.matchAll(/<(?:script|link|img|iframe|video|source)\s[^>]*>/g))
    if (/(?:src|href)="https?:/.test(tag) && !/rel="(?:canonical|alternate|sitemap|me)"/.test(tag))
      problems.push(`${file}: external resource ${tag}`);
}

// 3. The translations have the same pages, with the same pieces in the same order.
const pieces = (file) =>
  [
    ...readFileSync(file, "utf8").matchAll(
      /<(Show|Shot|Video|Results|SpotTheDifference|Path|Tiger|TabItem)\b([^>]*)|^(#{2,3}) |^(:::\w+)|\]\((?:\.\.?\/)+([^)]*)\)/gm,
    ),
  ].map((m) =>
    [
      m[1],
      m[1] === "Show"
        ? m[2].trim()
        : m[2]?.match(
            /name="[^"]*"|label="(?:Playwright|Cypress|OpenAI|Anthropic|Gemini|GitHub Copilot)"/,
          )?.[0],
      m[3],
      m[4],
      // Anchors are in the language of the page; the check of the links looks at them.
      m[5]?.replace(/#.*/, ""),
    ]
      .filter(Boolean)
      .join(" "),
  );
const source = walk(docs, ".mdx").filter((file) => !/^(?:es|fr)\//.test(file));
for (const language of ["es", "fr"]) {
  const translated = walk(join(docs, language), ".mdx");
  for (const file of translated)
    if (!source.includes(file)) problems.push(`${language}/${file} has no English page`);
  for (const file of source) {
    if (!translated.includes(file)) {
      problems.push(`${language}/${file} is missing`);
      continue;
    }
    const [en, other] = [pieces(join(docs, file)), pieces(join(docs, language, file))];
    const at = en.findIndex((piece, i) => piece !== other[i]);
    if (at >= 0 || en.length !== other.length)
      problems.push(
        `${language}/${file} differs from the English page: "${en[at] ?? "(end)"}" / "${other[at] ?? "(end)"}"`,
      );
  }
}

// 4. Each language has its preview card.
for (const [file, language] of [
  ["index.html", "en"],
  ["es/index.html", "es"],
  ["fr/index.html", "fr"],
])
  if (
    !pages.get(file)?.includes(`${base}social/${language}.png`) ||
    !existsSync(join(dist, "social", `${language}.png`))
  )
    problems.push(`${file}: no preview card`);

for (const problem of [...new Set(problems)]) console.error(`✗ ${problem}`);
if (problems.length > 0) process.exitCode = 1;
else console.log(`✓ site check (${pages.size} pages in ${relative(website, dist)})`);
