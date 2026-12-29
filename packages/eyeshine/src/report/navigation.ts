// Index and search of the HTML report. The index is made of links, so it works everywhere; the search needs the only
// script of the report, and its box appears when that script runs (some servers block scripts in published reports).
import { createHash } from "node:crypto";
import { baseCheckId } from "../core/naming";
import type { CheckResult, CheckStatus } from "../core/schema/manifest";
import { escapeHtml } from "./escape";

/** Text in which a check is searched, as the script also writes the search: lower case, without accents. */
export function searchText({ id, name, test, variant }: CheckResult): string {
  return [test.titlePath.join(" "), name, test.file, variant, id]
    .filter((text) => text !== undefined)
    .join(" ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * What the index calls a check: the titles of its test, its own name, its number and its project, without the ones that
 * it does not have. Not escaped.
 */
export function labelOf(check: CheckResult): string {
  const id = baseCheckId(check);
  const number = id.match(/_(\d+)$/)?.[1]; // Only a counter follows a "_" (core/naming.ts).
  return [
    check.test.titlePath.filter((title) => title !== "").join(" › "),
    check.name === id ? undefined : check.name,
    number === undefined ? undefined : `#${number}`,
    check.variant,
  ]
    .filter((text) => text)
    .join(" · ");
}

/** Address of a check in the report: ids of a downloaded run can have any character. */
export const checkHref = (id: string): string => `#check-${encodeURIComponent(id)}`;

/**
 * `<nav class="index">` with the search box, hidden until the script runs, and one `<section>` per status with a link to
 * each check. `checks` come in the order of the report, so equal statuses are together. "" with fewer than two checks:
 * there is nothing to look for.
 */
export function renderIndex(checks: readonly CheckResult[]): string {
  if (checks.length < 2) return "";
  const groups = new Map<CheckStatus, CheckResult[]>();
  for (const check of checks) groups.set(check.status, [...(groups.get(check.status) ?? []), check]);
  const lines = [
    '<nav class="index" id="index" aria-label="Checks">',
    '<form class="search" role="search" hidden>',
    '<input type="search" name="q" placeholder="Search checks" aria-label="Search checks" autocomplete="off" spellcheck="false">',
    '<p class="found" role="status"></p>',
    "</form>",
  ];
  for (const [status, group] of groups) {
    lines.push(
      `<section class="group status-${status}">`,
      `<h2>${status} <span class="number">${group.length}</span></h2>`,
      "<ul>",
      ...group.map(
        (check) =>
          `<li data-text="${escapeHtml(searchText(check))}"><a href="${escapeHtml(checkHref(check.id))}">${escapeHtml(labelOf(check))}</a></li>`,
      ),
      "</ul>",
      "</section>",
    );
  }
  lines.push("</nav>");
  return lines.join("\n");
}

/**
 * The script of the report. It never has data of the run: it reads the page. The entries of the index and the checks
 * are in the same order.
 */
export const REPORT_SCRIPT = `
(() => {
  const form = document.querySelector(".search");
  if (!form) return;
  const input = form.elements.q;
  const found = form.querySelector(".found");
  const entries = [...document.querySelectorAll(".index li")];
  const checks = [...document.querySelectorAll("main > .check")];
  const groups = [...document.querySelectorAll(".group")];
  const plain = (text) => text.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();

  const search = () => {
    const words = plain(input.value).split(/\\s+/).filter(Boolean);
    let count = 0;
    entries.forEach((entry, i) => {
      const match = words.every((word) => entry.dataset.text.includes(word));
      entry.hidden = checks[i].hidden = !match;
      if (match) count++;
    });
    for (const group of groups) {
      const visible = group.querySelectorAll("li:not([hidden])").length;
      group.hidden = visible === 0;
      group.querySelector(".number").textContent = visible;
    }
    found.textContent = words.length === 0 ? "" : count === 0 ? "No check matches" : count + " of " + checks.length;
  };
  input.addEventListener("input", () => {
    search();
    scrollTo(0, 0);
  });
  // Enter goes to the first result.
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    document.querySelector(".index li:not([hidden]) a")?.click();
  });
  addEventListener("keydown", (event) => {
    if (event.key === "/" && event.target !== input && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      input.focus();
      input.select();
    } else if (event.key === "Escape" && event.target === input) {
      input.value = "";
      search();
    }
  });
  form.hidden = false;
  search(); // A browser can keep the text of the box when the page is reloaded.

  // Marks in the index the check that is being read.
  const links = entries.map((entry) => entry.querySelector("a"));
  let current;
  const mark = () => {
    const i = checks.findIndex((check) => !check.hidden && check.getBoundingClientRect().bottom > 80);
    if (links[i] === current) return;
    current?.removeAttribute("aria-current");
    current = links[i];
    if (!current) return;
    current.setAttribute("aria-current", "true");
    const index = document.querySelector(".index");
    const box = index.getBoundingClientRect();
    const at = current.getBoundingClientRect();
    if (at.top < box.top + form.offsetHeight || at.bottom > box.bottom)
      index.scrollTop += at.top - box.top - box.height / 2;
  };
  let waiting = false;
  addEventListener("scroll", () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      mark();
    });
  }, { passive: true });
  mark();
})();
`;

/** Only the script above may run in the report, also if a text of the run were not escaped. */
export const REPORT_POLICY = `script-src 'sha256-${createHash("sha256").update(REPORT_SCRIPT).digest("base64")}'; object-src 'none'; base-uri 'none'`;

export const INDEX_CSS = `
.layout{display:grid;grid-template-columns:300px minmax(0,1000px);justify-content:center;align-items:start}
.layout>main{margin:0}
body:has(.layout) header{max-width:1300px}
.index{position:sticky;top:0;max-height:100vh;overflow:auto;padding:0 0 24px;font-size:.9em;overscroll-behavior:contain}
.search{position:sticky;top:0;z-index:1;padding:16px 12px 8px;background:#f6f8fa}
.search input{width:100%;padding:7px 10px;border:1px solid #8b949e;border-radius:6px;background:#fff;color:inherit;font:inherit}
.search input:focus-visible,.index a:focus-visible{outline:2px solid #1a56db;outline-offset:1px}
.found{min-height:1.5em;margin:4px 0 0;color:#57606a;font-size:.9em}
.group{margin:12px 0 0;padding:0 12px}
.group h2{margin:0 0 4px;font-size:1em}
.group h2::before{content:"";display:inline-block;width:9px;height:9px;margin-right:6px;border-radius:50%;background:#8b949e}
.group.status-passed h2::before{background:#1e7e34}
.group.status-new h2::before{background:#1a56db}
.group.status-failed h2::before,.group.status-error h2::before,.group.status-ai-rejected h2::before{background:#c62828}
.group.status-ai-rescued h2::before{background:#b26a00}
.number{color:#57606a;font-weight:400}
.index ul{margin:0;padding:0;list-style:none}
.index a{display:block;padding:4px 8px;border-left:2px solid #d0d7de;color:#1f2328;text-decoration:none;overflow-wrap:anywhere}
.index a:hover{background:#eaeef2}
.index a[aria-current]{border-left-color:#1a56db;background:#dbe7fd}
.check{scroll-margin-top:16px}
.check:target{box-shadow:0 0 0 2px #1a56db}
.to-index{display:none;float:right;color:#1a56db;font-size:.85em}
[hidden]{display:none!important}
@media (max-width:900px){
.layout{grid-template-columns:minmax(0,1fr)}
.index{position:static;max-height:50vh;border-bottom:1px solid #d0d7de}
.layout .to-index{display:inline}
}
@media print{
.index,.to-index{display:none}
.layout{display:block}
}
`;
