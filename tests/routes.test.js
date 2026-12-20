import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { PRODUCTS } from "../src/data/catalog.js";
import { ARTICLE_META } from "../src/data/articles.js";
import {
  STATIC_ROUTES,
  allRoutes,
  sitemapRoutes,
  routeMeta,
  canonicalUrl,
  isPublished,
  publishedArticleMeta,
  RESEARCH_LIBRARY_ENABLED,
  PRODUCT_REFERENCES_ENABLED,
} from "../src/data/routes.js";
import { productGraph, articleGraph } from "../src/data/structured-data.js";

test("no two routes claim the same path", () => {
  const paths = allRoutes().map(r => r.path);
  assert.equal(new Set(paths).size, paths.length);
});

test("every route has a title (or is the homepage) and a description", () => {
  for (const route of allRoutes()) {
    assert.ok(route.description, `${route.path} has no description`);
    if (route.path !== "/") assert.ok(route.title, `${route.path} has no title`);
  }
});

test("every product has its own URL", () => {
  const paths = new Set(allRoutes().map(r => r.path));
  for (const product of PRODUCTS) {
    assert.ok(paths.has(`/product/${product.id}`), `${product.id} has no route`);
  }
});

test("transactional pages are served but never indexed", () => {
  for (const path of ["/cart", "/login", "/signup", "/account"]) {
    assert.equal(routeMeta(path).noindex, true, `${path} should be noindex`);
  }
});

test("all staff routes use empty application shells and stay out of the sitemap", () => {
  const staffPaths = STATIC_ROUTES.filter(route => /^\/admin(?:\/|$)/.test(route.path)).map(route => route.path);
  assert.deepEqual(staffPaths.toSorted(), ["/admin", "/admin/dealers", "/admin/finance", "/admin/inventory", "/admin/orders"]);
  for (const path of staffPaths) {
    assert.equal(routeMeta(path).staffOnly, true, `${path} must not prerender public content`);
    assert.equal(routeMeta(path).noindex, true);
    assert.ok(!sitemapRoutes().some(route => route.path === path));
  }
  assert.ok(!routeMeta("/products").staffOnly, "catalog access must not require a staff role");
});

test("the sitemap contains no noindex page", () => {
  for (const route of sitemapRoutes()) {
    assert.notEqual(route.noindex, true, `${route.path} is noindex but in the sitemap`);
  }
});

test("the sitemap keeps public pages and excludes gated products and resources", () => {
  const listed = new Set(sitemapRoutes().map(r => r.path));
  assert.ok(listed.has("/"));
  for (const product of PRODUCTS) {
    assert.ok(!listed.has(`/product/${product.id}`), `${product.id} must require sign-in`);
  }
  for (const path of ["/products", "/lab-results", "/cart", "/research"]) {
    assert.equal(routeMeta(path).loginRequired, true);
    assert.ok(!listed.has(path));
  }
  for (const route of allRoutes().filter(route => route.product)) {
    assert.equal(route.loginRequired, true);
    assert.equal(route.noindex, true);
  }
});

test("the research library stays hidden without deleting its source content", () => {
  assert.ok(ARTICLE_META.length > 0, "article content should remain available for a future re-enable");
  assert.equal(RESEARCH_LIBRARY_ENABLED, false,
    "re-enabling the research library requires explicit owner approval and test updates");
  assert.equal(routeMeta("/research").hidden, true);
  const routed = allRoutes().filter(route => /^\/research(?:\/|$)/.test(route.path));
  const indexed = sitemapRoutes().filter(route => /^\/research(?:\/|$)/.test(route.path));
  assert.deepEqual(routed, []);
  assert.deepEqual(indexed, []);
});

test("peer-reviewed references stay off every product page", () => {
  assert.equal(PRODUCT_REFERENCES_ENABLED, false);
  const source = readFileSync("site_1.jsx", "utf8");
  assert.match(source, /PRODUCT_REFERENCES_ENABLED\s*&&\s*getReferences\(product\.name\)/);
  assert.match(source, /const REFERENCES = \{/,
    "vetted product references should remain available for an owner-directed re-enable");
});

test("the sitemap generator never invents a modification date", () => {
  const source = readFileSync("scripts/generate-sitemap.js", "utf8");
  assert.doesNotMatch(source, /route\.lastmod\s*\|\|\s*today/);
  assert.match(source, /if \(route\.lastmod\)/);
});

// A queued article is in the bundle but must not be advertised to Google, or
// the crawler is invited to index a page that renders as Not Found.
test("articles queued for a future date are excluded everywhere", () => {
  const future = "2020-01-01"; // pretend "today" is before every article
  const published = publishedArticleMeta(future);
  assert.equal(published.length, 0, "nothing should be published relative to 2020");
  const paths = new Set(allRoutes(future).map(r => r.path));
  for (const article of ARTICLE_META) {
    assert.equal(paths.has(`/research/${article.slug}`), false, `${article.slug} leaked`);
  }
});

test("an article with no date is treated as published", () => {
  assert.equal(isPublished({ title: "x" }), true);
});

// isPublished takes an optional `today`. Passing it straight to Array.filter
// feeds the array index into that parameter and hides every article — which is
// exactly what shipped and blanked the research library. Both the guard below
// and the source check keep that from recurring.
test("isPublished ignores the extra arguments Array.filter supplies", () => {
  const article = { title: "x", date: "2020-01-01" };
  assert.equal(
    [article].filter(isPublished).length, 1,
    "isPublished must survive being used as a bare filter callback"
  );
  assert.equal([article, article, article].filter(isPublished).length, 3);
});

test("no callback with a defaulted parameter is passed bare to filter/map", () => {
  const source = readFileSync("site_1.jsx", "utf8")
    .split("\n")
    .filter(line => !line.trim().startsWith("//")) // don't flag prose about the bug
    .join("\n");
  const offenders = [...source.matchAll(/\.(?:filter|map|find|some|every)\(\s*(isPublished|todayISO|applySale|lineUnitPrice|clampQuantity)\s*\)/g)];
  assert.deepEqual(
    offenders.map(m => m[0]), [],
    "wrap it — Array callbacks pass (element, index, array) into the default parameter"
  );
});

// complianceHold withdraws an article from the site without deleting it. The
// point of routing it through isPublished() is that the sitemap, the prerender
// list and the build check all inherit the exclusion automatically.
test("a compliance-held article is withheld regardless of its date", () => {
  assert.equal(isPublished({ title: "x", date: "2000-01-01", complianceHold: true }), false);
});

test("compliance-held articles reach neither the site nor the sitemap", () => {
  const held = ARTICLE_META.filter(a => a.complianceHold);
  assert.ok(held.length > 0, "expected at least one held article to be exercising this path");
  const published = new Set(publishedArticleMeta().map(a => a.slug));
  const routed = new Set(allRoutes().map(r => r.path));
  const indexed = new Set(sitemapRoutes().map(r => r.path));
  for (const article of held) {
    assert.equal(published.has(article.slug), false, `${article.slug} is still published`);
    assert.equal(routed.has(`/research/${article.slug}`), false, `${article.slug} still has a route`);
    assert.equal(indexed.has(`/research/${article.slug}`), false, `${article.slug} is still in the sitemap`);
  }
});

// Wikipedia is legitimate background reading and not a citation. It stays in
// the data; it must not be rendered under a "peer-reviewed research" heading.
test("no Wikipedia entry is presented to customers as a citation", () => {
  const source = readFileSync("site_1.jsx", "utf8");
  assert.match(source, /NON_CITABLE_SOURCES/, "the citation filter is missing");
  assert.ok(
    !/\{article\.references\.map/.test(source),
    "article references are rendered unfiltered"
  );
});

test("canonical URLs are absolute and have no trailing slash except the root", () => {
  assert.equal(canonicalUrl("/"), "https://www.tierone.bio/");
  assert.equal(canonicalUrl("/products"), "https://www.tierone.bio/products");
  assert.equal(canonicalUrl("/products/"), "https://www.tierone.bio/products");
});

test("every route the app renders is registered in the route table", () => {
  // Mirrors the build-time guard: with real 404s, a route that exists in the
  // app but not here would work in dev and 404 in production.
  const source = readFileSync("site_1.jsx", "utf8");
  const declared = [...source.matchAll(/<Route\s+path="([^"]+)"/g)].map(m => m[1]);
  const exempt = new Set(["*", "/checkout", "/product/:id", "/research/:slug"]);
  const known = new Set(STATIC_ROUTES.map(r => r.path));
  assert.ok(declared.length > 0, "no routes found — the check is broken");
  for (const path of declared) {
    if (exempt.has(path)) continue;
    assert.ok(known.has(path), `route ${path} is missing from src/data/routes.js`);
  }
});

test("every product schema excludes research citations and unsupported stock claims", () => {
  for (const product of PRODUCTS) {
    const graph = productGraph(product)["@graph"];
    const products = graph.filter(node => node["@type"] === "Product");
    assert.equal(products.length, 1, product.id);
    assert.equal(products[0].image[0]["@type"], "ImageObject");
    assert.match(products[0].image[0].caption, /research vial$/);
    assert.equal(products[0].image[0].width, 1254);
    assert.equal(products[0].image[0].height, 1254);
    assert.equal(products[0].offers.availability, undefined, "must not assert InStock");
    assert.equal(products[0].offers.priceValidUntil, undefined, "must not assert a validity date");
    assert.ok(graph.some(node => node["@type"] === "BreadcrumbList"));
    assert.ok(!graph.some(node => ["Article", "ScholarlyArticle"].includes(node["@type"])),
      `${product.id} schema must not publish research articles`);
    assert.doesNotMatch(JSON.stringify(graph), /"(?:citation|isBasedOn|subjectOf)":/,
      `${product.id} schema must not publish citation relationships`);
  }
});

test("article schema carries a headline, a date and a breadcrumb trail", () => {
  const article = publishedArticleMeta()[0];
  const graph = articleGraph(article)["@graph"];
  const node = graph.find(n => n["@type"] === "Article");
  assert.equal(node.headline, article.title);
  assert.equal(node.datePublished, article.date);
  assert.ok(graph.some(n => n["@type"] === "BreadcrumbList"));
});
