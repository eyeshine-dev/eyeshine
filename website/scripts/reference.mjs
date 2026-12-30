// Generates the reference pages. In English they come from docs/*.md and README.md, so the website never holds a second
// copy of them; the translations are in website/reference/<language>. The output (src/content/docs/**/reference) is
// git-ignored; `pnpm dev` and `pnpm build` run this first.
//
// A translation says which English text it translates (`source`, a hash). When the English page changes, the build stops
// until its translations are updated and marked with `pnpm reference --translated`.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import GithubSlugger, { slug as slugOf } from "github-slugger";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const docs = join(root, "website/src/content/docs");
const markTranslated = process.argv.includes("--translated");
const REPOSITORY = "https://github.com/eyeshine-dev/eyeshine";
const BLOB = `${REPOSITORY}/blob/main/`;

/** `sections`: only those "## " sections of the source, for pages taken from README.md. */
const pages = [
  {
    slug: "configuration",
    source: "README.md",
    sections: ["Regions", "Configuration"],
    title: "Regions and configuration",
    description: "Region types, eyeshine.config.ts and what the AI may do.",
  },
  {
    slug: "names",
    source: "docs/names.md",
    description: "Automatic names, several browsers and the step that comes ready-made.",
  },
  {
    slug: "commands",
    source: "README.md",
    sections: ["Commands", "Reviewing"],
    title: "Commands",
    description: "Every eyeshine command and the places where changes are reviewed.",
  },
  {
    slug: "review",
    source: "docs/review.md",
    description: "Approve, reject and update; the review UI and the region editor.",
  },
  {
    slug: "github",
    source: "docs/github.md",
    description: "Workflows, review boxes, baseline updates, forks and the security model.",
  },
  {
    slug: "recorded-answers",
    source: "docs/recorded-answers.md",
    description: "Your model answers on your computer and CI repeats its answers, without a model or a key.",
  },
  { slug: "cypress", source: "docs/cypress.md", description: "The Cypress command and plugin." },
  {
    slug: "ai-eval",
    source: "docs/ai-eval.md",
    description: "Measure a vision model on your own screenshots.",
  },
  { slug: "mcp", source: "docs/mcp.md", description: "A read-only MCP server for AI assistants." },
  { slug: "benchmarks", source: "docs/benchmarks.md", description: "How fast the comparison engine is." },
];
const problems = [];
const CODE = /(```[\s\S]*?```)/;

/** The page of an English file; README.md has several, so there the section decides. */
const pageOf = (file, anchor) =>
  pages.find(
    ({ source, sections }) =>
      source === file && (sections === undefined || sections.some((name) => slugOf(name) === anchor)),
  )?.slug;

/** Text outside code blocks, changed by `change`. */
const outsideCode = (markdown, change) =>
  markdown
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : change(part)))
    .join("");

/** Anchors of the headings, in order: the ones that Astro gives them. */
function anchorsOf(markdown) {
  const anchors = new GithubSlugger();
  const text = markdown.replace(/```[\s\S]*?```/g, "");
  return [...text.matchAll(/^(#{2,6}) (.+)$/gm)].map((m) => ({
    level: m[1].length,
    anchor: anchors.slug(m[2].replace(/[`*]/g, "")),
  }));
}

/** The English text of a page: a whole file of docs/, or some sections of README.md. */
function english({ slug, source, sections, title, description }) {
  const text = readFileSync(join(root, source), "utf8");
  if (!sections)
    return {
      title: title ?? text.match(/^# (.+)\n/)?.[1],
      description,
      body: text.replace(/^# .+\n/, "").trim(),
    };
  const all = text.split(/^(?=## )/m);
  const body = sections.map((name) => {
    const section = all.find((s) => s.startsWith(`## ${name}\n`));
    if (section === undefined) throw new Error(`${slug}: ${source} has no section "${name}"`);
    return section.trim();
  });
  return { title, description, body: body.join("\n\n") };
}

/**
 * `{table 2: Header | …}` in a translation is the second table of the English page with other headers, for tables of
 * numbers. Their decimals get a comma.
 */
function fillTables(markdown, original) {
  const tables = original.match(/(?:^\|.*\n?)+/gm) ?? [];
  return markdown.replace(/^\{table (\d+): (.+)\}$/gm, (_, number, headers) => {
    const [, align, ...rows] = tables[number - 1].trim().split("\n");
    return [`| ${headers} |`, align, ...rows.map((row) => row.replace(/(\d)\.(\d)/g, "$1,$2"))].join("\n");
  });
}

/** What a translation must share with its original: headings, code (its comments may change), links and tables. */
function skeleton(markdown) {
  const code = (markdown.match(/```[\s\S]*?```/g) ?? []).map((block) =>
    block.startsWith("```text")
      ? `text, ${block.split("\n").length} lines`
      : block.replace(/^( *)?(?:#|\/\/) .*$/gm, "$1comment").replace(/ +(?:#|\/\/) .*$/gm, ""),
  );
  const links = [];
  outsideCode(markdown, (part) => {
    for (const [, link] of part.matchAll(/\]\(([^)\s]+)\)/g))
      links.push(link.replace(/^(?:\.\.\/|docs\/)+/, ""));
    return part;
  });
  return {
    headings: anchorsOf(markdown).map(({ level }) => level),
    code,
    links: links.sort(),
    "table rows": (markdown.match(/^\|.*$/gm) ?? []).map(
      (row) => row.replaceAll("\\|", "").split("|").length,
    ),
    "list items": (markdown.match(/^ *(?:-|\d+\.) /gm) ?? []).length,
  };
}

/**
 * Links to files go to the page of that file or to GitHub, and the anchors are always the English ones: they become
 * the ones of the page in its language. Translations write paths from the root of the repository.
 */
function rewriteLinks(markdown, source, anchors, slug) {
  return outsideCode(markdown, (part) =>
    part.replace(/(\]\()([^)\s]+)(\))/g, (match, open, link, close) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) return match;
      const [path, hash] = link.split("#");
      const file = path === "" ? null : posix.normalize(posix.join(posix.dirname(source), path));
      const page = file === null ? slug : pageOf(file, hash);
      if (page === undefined) return `${open}${BLOB}${file}${hash ? `#${hash}` : ""}${close}`;
      const anchor = hash ? anchors.get(page)?.get(hash) : undefined;
      if (hash && anchor === undefined) problems.push(`${slug}: no heading #${hash} in ${page}`);
      return `${open}${file === null ? "" : `../${page}/`}${anchor ? `#${anchor}` : ""}${close}`;
    }),
  );
}

const originals = new Map(pages.map((page) => [page.slug, english(page)]));

for (const language of ["en", "es", "fr"]) {
  const texts = new Map();
  for (const { slug, source } of pages) {
    const original = originals.get(slug);
    if (language === "en") {
      texts.set(slug, { ...original, from: source, edit: source });
      continue;
    }
    const edit = `website/reference/${language}/${slug}.md`;
    const file = join(root, edit);
    const text = readFileSync(file, "utf8");
    const front = text.match(/^---\n([\s\S]*?)\n---\n/);
    const value = (key) => front?.[1].match(new RegExp(`^${key}: (.+)$`, "m"))?.[1];
    const hash = createHash("sha256").update(original.body).digest("hex").slice(0, 12);
    if (markTranslated) writeFileSync(file, text.replace(/^source: .+$/m, `source: ${hash}`));
    else if (value("source") !== hash)
      problems.push(
        `${edit}: ${source} changed since it was translated. Update it and run "pnpm reference --translated"`,
      );
    const body = fillTables(text.slice(front?.[0].length ?? 0).trim(), original.body);
    const [mine, theirs] = [skeleton(body), skeleton(original.body)];
    for (const part of Object.keys(theirs)) {
      const [a, b] = [mine[part], theirs[part]].map((x) => (Array.isArray(x) ? x : [x]));
      const at = b.findIndex((piece, i) => piece !== a[i]);
      if (at >= 0 || a.length !== b.length)
        problems.push(
          `${edit}: other ${part} than ${source}: ${JSON.stringify(b[at])} / ${JSON.stringify(a[at])}`,
        );
    }
    texts.set(slug, {
      title: value("title"),
      description: value("description"),
      body,
      from: "README.md",
      edit,
    });
  }
  const anchors = new Map(
    [...texts].map(([slug, { body }]) => {
      const own = anchorsOf(body);
      return [
        slug,
        new Map(anchorsOf(originals.get(slug).body).map(({ anchor }, i) => [anchor, own[i]?.anchor])),
      ];
    }),
  );
  const target = join(docs, language === "en" ? "" : language, "reference");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const [slug, { title, description, body, from, edit }] of texts) {
    const front = { title, description, editUrl: `${REPOSITORY}/edit/main/${edit}` };
    const yaml = Object.entries(front).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
    writeFileSync(
      join(target, `${slug}.md`),
      `---\n${yaml.join("\n")}\n---\n\n${rewriteLinks(body, from, anchors, slug)}\n`,
    );
  }
}
for (const problem of problems) console.error(`✗ ${problem}`);
if (problems.length > 0) process.exit(1);
console.log(`✓ reference (${pages.length} pages in 3 languages)`);
