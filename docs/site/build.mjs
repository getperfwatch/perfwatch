// Builds the API's documentation page from docs/api.md (the guide), src/resources/api/v1.json
// (every address and field) and examples/*.json (one answer for each address).
// Stops if an example doesn't match the description, or a link leads nowhere.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import { Marked } from "marked";
import { problems, resolve } from "./schema.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const out = join(here, "dist");
const REPO = "https://github.com/getperfwatch/perfwatch";
const HOST = "https://perfwatch.example.com/api/v1";

for (const [name, lang] of Object.entries({ bash, javascript, json, php, python })) hljs.registerLanguage(name, lang);
hljs.registerAliases("js", { languageName: "javascript" });

const fail = (message) => {
  throw new Error(message);
};
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

function code(text, lang, label) {
  if (!hljs.getLanguage(lang)) fail(`No highlighting for "${lang}": add the language in build.mjs`);
  const html = hljs.highlight(text, { language: lang }).value;
  return `<div class="code"><pre tabindex="0" role="group" aria-label="${esc(label)}"><code>${html}</code></pre></div>`;
}

/* The description and its examples */

const spec = JSON.parse(readFileSync(join(root, "src/resources/api/v1.json"), "utf8"));
const FILTERS = new Set(["range", "from", "to", "device", "page_type", "browser", "country", "connection", "navigation", "release", "page"]);
// What each example was asked for, where it isn't just the address.
const ASKED = {
  sites: "?range=28d",
  site: "?range=28d",
  metric: "?range=28d&by=page_type",
  conversions: "?range=28d",
};
const VALUES = { site: 3, metric: "lcp", month: "2026-12" };

const operations = Object.entries(spec.paths).map(([path, item]) => {
  const op = item.get ?? fail(`${path} has no GET`);
  const answer = resolve(spec, op.responses["200"]);
  const schema = answer.content?.["application/json"]?.schema;
  let example = null;
  // The description of the API can't usefully be an example of itself.
  if (op.operationId !== "openapi") {
    let text;
    try {
      text = readFileSync(join(here, "examples", `${op.operationId}.json`), "utf8");
    } catch {
      fail(`${path} has no example: add docs/site/examples/${op.operationId}.json`);
    }
    example = JSON.parse(text);
    const wrong = problems(spec, example, schema, op.operationId);
    if (wrong.length) fail(`The example for ${path} doesn't match v1.json:\n  ${wrong.join("\n  ")}`);
  }
  const url =
    HOST +
    (path === "/" ? "" : path).replace(/\{(\w+)\}/g, (_, k) => VALUES[k] ?? fail(`No example value for {${k}}`)) +
    (ASKED[op.operationId] ?? "");
  const params = (op.parameters ?? []).map((p) => resolve(spec, p));
  return { path, op, schema, example, url, params, id: `get-${op.operationId}` };
});

const ids = new Set(operations.map((o) => o.op.operationId));
for (const file of readdirSync(join(here, "examples"))) {
  if (!ids.has(file.replace(/\.json$/, ""))) fail(`examples/${file} belongs to no address`);
}

/* The guide */

const guide = readFileSync(join(root, "docs/api.md"), "utf8")
  .replace(/^# .+\n+/, "") // the page has its own title
  .replace(/^This guide is also .+\n+/m, "") // and is that page
  .replace(/^(- \[.+\]\(#.+\)\n)+/m, "") // and its own menu
  .replace(/^For contributors: .+\n?/m, "");
const [intro, ...parts] = guide.split(/^(?=## )/m);
const sections = [];
const byPath = new Map(operations.map((o) => [o.path, o]));

const marked = new Marked({
  renderer: {
    heading({ tokens, depth, text }) {
      const id = slug(text);
      if (depth === 2) sections.push({ id, title: text });
      return `<h${depth} id="${id}"><a class="anchor" href="#${id}">${this.parser.parseInline(tokens)}</a></h${depth}>\n`;
    },
    code({ text, lang }) {
      const names = { bash: "Command", json: "JSON", php: "PHP", js: "JavaScript", python: "Python" };
      return code(text, lang, names[lang] ?? lang);
    },
    link({ href, tokens }) {
      if (!/^(#|https?:)/.test(href)) href = `${REPO}/blob/main/docs/${href}`;
      return `<a href="${esc(href)}">${this.parser.parseInline(tokens)}</a>`;
    },
    html({ text }) {
      return esc(text);
    },
    codespan({ text }) {
      const o = byPath.get(text);
      return o ? `<a href="#${o.id}"><code>${esc(text)}</code></a>` : `<code>${esc(text)}</code>`;
    },
  },
});
const table = (html) =>
  html
    .replaceAll("<table>", '<div class="scroll" tabindex="0" role="group" aria-label="Table"><table>')
    .replaceAll("</table>", "</table></div>");
const introHtml = marked.parse(intro);
const guideHtml = parts.map((p) => `<section class="prose">${table(marked.parse(p))}</section>`).join("\n");

/* The reference */

const wrap = (s) => esc(s).replace(/_/g, "_<wbr>");
const text = (s) => esc(s ?? "").replace(/https?:\/\/[^\s)]+[^\s).,]/g, (u) => `<a href="${u}">${u}</a>`);

function describe(schema) {
  schema = resolve(spec, schema);
  if (schema.oneOf) {
    const real = schema.oneOf.map((s) => resolve(spec, s)).filter((s) => s.type !== "null");
    if (real.length !== 1) fail("oneOf is only supported as one thing or null");
    const inner = describe(real[0]);
    const nullable = real.length < schema.oneOf.length && !inner.type.endsWith("or null");
    return { ...inner, type: inner.type + (nullable ? " or null" : ""), description: schema.description ?? inner.description };
  }
  const types = [schema.type].flat();
  let name = types.filter((t) => t !== "null").join(" or ");
  let fields = schema.properties;
  let each = null;
  if (name === "array") {
    const item = describe(schema.items);
    name = `list of ${item.type.replace(/^(object|string|integer|number)/, "$1s")}`;
    ({ fields, each } = item);
  } else if (name === "object" && !fields && typeof schema.additionalProperties === "object") {
    const item = describe(schema.additionalProperties);
    name = `object of ${item.type.replace(/^(object|string|integer|number)/, "$1s")}`;
    fields = item.fields;
    each = "Each has";
  }
  if (schema.format === "date-time") name = name.replace("string", "time");
  if (schema.format === "uri") name = name.replace("string", "address");
  const notes = [];
  const values = (schema.enum ?? []).filter((v) => v !== null);
  if (values.length) notes.push(`${values.length > 1 ? "One of " : "Always "}${values.map((v) => `<code>${esc(v)}</code>`).join(", ")}.`);
  if (schema.default !== undefined) notes.push(`Default <code>${esc(schema.default)}</code>.`);
  if (schema.maxLength) notes.push(`At most ${schema.maxLength} characters.`);
  return { type: name + (types.includes("null") ? " or null" : ""), fields, each, notes: notes.join(" "), description: schema.description };
}

function fieldList(properties, required, depth = 0) {
  const rows = Object.entries(properties).map(([name, schema]) => {
    const d = describe(schema);
    const about = [text(d.description), d.notes].filter(Boolean).join(" ");
    const always = !required || required.includes(name);
    const count = d.fields ? Object.keys(d.fields).length : 0;
    return `<li><div class="field"><code class="name">${wrap(name)}</code> <span class="type">${esc(d.type)}${always ? "" : ", not always there"}</span></div>${
      about ? `<p>${about}</p>` : ""
    }${
      count
        ? `<details${depth === 0 && count <= 6 ? " open" : ""}><summary>${count} ${count === 1 ? "field" : "fields"}<span class="sr"> of ${esc(name)}</span></summary>${fieldList(d.fields, requiredOf(schema), depth + 1)}</details>`
        : ""
    }</li>`;
  });
  return `<ul class="fields">${rows.join("")}</ul>`;
}

/** The required fields of the object a schema leads to, through lists, null and named schemas. */
function requiredOf(schema) {
  schema = resolve(spec, schema);
  if (schema.oneOf) return requiredOf(schema.oneOf.find((s) => resolve(spec, s).type !== "null"));
  if (schema.properties) return schema.required ?? [];
  const next = schema.items ?? schema.additionalProperties;
  return next && typeof next === "object" ? requiredOf(next) : [];
}

function parameter(p) {
  const d = describe(p.schema);
  return `<li><div class="field"><code class="name">${wrap(p.name)}</code> <span class="type">${esc(d.type)}${
    p.required ? ", needed" : ""
  }</span></div><p>${[text(p.description ?? ""), d.notes].filter(Boolean).join(" ")}</p></li>`;
}

function reference({ path, op, schema, example, url, params, id }) {
  const inPath = params.filter((p) => p.in === "path");
  const filters = params.filter((p) => p.in === "query" && FILTERS.has(p.name));
  // Only the addresses that take a period share the whole set, so only there is it worth folding away.
  const shared = filters.length > 3;
  const own = params.filter((p) => p.in === "query" && !(shared && FILTERS.has(p.name)));
  const list = (title, items) => (items.length ? `<h4>${title}</h4><ul class="fields">${items.map(parameter).join("")}</ul>` : "");
  const data = schema?.properties?.data;
  const errors = Object.entries(op.responses)
    .filter(([status]) => status !== "200")
    .map(([status, r]) => `<li><code>${status}</code> ${text(resolve(spec, r).description)}</li>`);
  const request = `curl -H "Authorization: Bearer pwi_your_token" \\\n  "${url}"`;
  return `<section class="op" aria-labelledby="${id}">
<div class="about">
<h3 id="${id}"><a class="anchor" href="#${id}">${esc(op.summary)}</a></h3>
<p class="path"><span class="verb">GET</span> <code>${esc(path).replace(/\//g, "/<wbr>")}</code></p>
${op.description ? `<p>${text(op.description)}</p>` : ""}
${list("In the address", inPath)}
${list("Parameters", own)}
${shared ? `<h4>Period and filters</h4><details><summary>${filters.length} parameters</summary><ul class="fields">${filters.map(parameter).join("")}</ul></details>` : ""}
${data ? `<h4>Fields in <code>data</code></h4>${fieldList(resolve(spec, data).properties, resolve(spec, data).required)}` : ""}
<h4>Errors</h4><details><summary>${errors.length} kinds of error</summary><ul class="errors">${errors.join("")}</ul></details>
</div>
<div class="example">
<h4>Request</h4>${code(request, "bash", `Request: ${op.summary}`)}
${
  example
    ? `<h4>Answer</h4>${code(JSON.stringify(example, null, 2), "json", `Answer: ${op.summary}`)}`
    : `<p><a href="openapi.json">See the description itself</a></p>`
}
</div>
</section>`;
}

/* The page */

const nav = (title, items) =>
  `<h2>${title}</h2><ul>${items.map((i) => `<li><a href="#${i.id}">${i.html}</a></li>`).join("")}</ul>`;
const about = "Read PerfWatch's figures from another system: a read-only JSON API on every PerfWatch install.";

const guideMenu = nav("Guide", sections.map((s) => ({ id: s.id, html: esc(s.title) })));
const referenceMenu = nav(
  "Reference",
  operations.map((o) => ({ id: o.id, html: `<code>${esc(o.path.replace("/sites/{site}/", "…/")).replace(/\//g, "/<wbr>")}</code>` })),
);

const html = `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PerfWatch API</title>
<meta name="description" content="${esc(about)}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="style.css">
<script src="page.js"></script>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header>
<a class="brand" href="#top">PerfWatch <span>API</span></a>
<nav aria-label="Links"><a href="openapi.json" download="perfwatch-openapi.json">OpenAPI file</a><a href="${REPO}">GitHub</a><button type="button" id="theme" hidden></button></nav>
</header>
<div class="layout">
<nav class="menu" aria-label="Contents"><details id="menu" open><summary>Contents</summary>${guideMenu}${referenceMenu}</details></nav>
<main id="content" tabindex="-1">
<div class="prose intro" id="top"><h1>PerfWatch API</h1>${introHtml}</div>
${guideHtml}
<section class="prose"><h2 id="reference"><a class="anchor" href="#reference">Reference</a></h2>
<p>Every address, with its parameters and every field it returns. The examples are from a made-up shop, and most of their lists are cut short. A field that's <em>or null</em> can be empty: that means there's no figure, never zero.</p></section>
${operations.map(reference).join("\n")}
<footer><p>PerfWatch is open source, under the MIT licence. <a href="${REPO}/blob/main/docs/api.md">The guide on GitHub</a> · <a href="${REPO}/issues">Report a mistake</a></p></footer>
</main>
</div>
</body>
</html>
`;

const targets = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
const all = [...html.matchAll(/ id="([^"]+)"/g)].length;
if (targets.size !== all) fail("Two things on the page have the same id");
for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) if (!targets.has(id)) fail(`A link leads to #${id}, which isn't on the page`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
cpSync(join(here, "assets"), out, { recursive: true });
cpSync(join(root, "src/resources/api/v1.json"), join(out, "openapi.json"));
writeFileSync(join(out, "index.html"), html);
console.log(`Built docs/site/dist: ${sections.length} guide sections, ${operations.length} addresses, ${Math.round(html.length / 1024)} KB`);
