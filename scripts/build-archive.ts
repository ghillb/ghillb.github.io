import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { archiveIndex, archivePath, displayDate, type PostDetails } from "../src/archive-index";
import { escapeMarkup, renderArticle } from "./render-article";

const origin = "https://gerohillebrandt.de";
const feedTitle = "Gero Hillebrandt";
const description = "Writing about software, machine learning, and personal projects.";

// Reuse the exact Latin font asset already emitted for the simulation.
const latin = (await readdir("dist/assets")).find((file) => file.startsWith("space-grotesk-latin-wght-normal-") && file.endsWith(".woff2"));
if (!latin) throw new Error("Missing Space Grotesk asset. Build the homepage first.");
await copyFile("node_modules/@fontsource-variable/space-grotesk/LICENSE", "dist/space-grotesk.LICENSE.txt");

async function write(path: string, contents: string) {
  const file = join("dist", path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
}

function tagPath(tag: string) {
  return `/tags/${tag.replaceAll(" ", "-")}/`;
}

function markdownPath(post: PostDetails) {
  return `${post.path}index.md`;
}

function date(post: PostDetails) {
  return `<time datetime="${post.published}">${displayDate(post.published)}</time>`;
}

function postLinks(posts: readonly PostDetails[]) {
  return `<ul class="entries">${posts.map((post) =>
    `<li><a href="${post.path}">${date(post)}<strong>${escapeMarkup(post.title)}</strong><span>${escapeMarkup(post.description)}</span></a></li>`,
  ).join("\n")}</ul>`;
}

function page(path: string, title: string, summary: string, body: string, post?: PostDetails) {
  const canonical = new URL(path, origin).href;
  const pageTitle = `${title} — ${feedTitle}`;
  const article = post && {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: summary,
    image: new URL(post.cover.src, origin).href,
    datePublished: post.published,
    author: { "@type": "Person", name: feedTitle, url: `${origin}/` },
    mainEntityOfPage: canonical,
    inLanguage: "en",
  };
  const articleMetadata = post && article ? `
  <meta property="og:image" content="${escapeMarkup(article.image)}">
  <meta property="og:image:alt" content="${escapeMarkup(post.cover.alt)}">
  <meta property="article:published_time" content="${post.published}">
  <meta property="article:author" content="${origin}/">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="alternate" type="text/markdown" href="${markdownPath(post)}">
  <script type="application/ld+json">${JSON.stringify(article).replaceAll("<", "\\u003c")}</script>` : "";
  return write(`${path}index.html`, `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeMarkup(summary)}">
  <title>${escapeMarkup(pageTitle)}</title>
  <link rel="canonical" href="${canonical}">
  <link rel="icon" href="/favicon-orbit.png">
  <link rel="alternate" type="application/rss+xml" title="${feedTitle}" href="/index.xml">
  <link rel="describedby" href="/llms.txt">
  <style>
    @font-face { font-family: "Space Grotesk Variable"; font-weight: 300 700; font-display: swap; src: url("/assets/${latin}") format("woff2"); }
  </style>
  <link rel="stylesheet" href="/reading.css">
  <meta property="og:type" content="${post ? "article" : "website"}">
  <meta property="og:site_name" content="${feedTitle}">
  <meta property="og:title" content="${escapeMarkup(post?.title ?? pageTitle)}">
  <meta property="og:description" content="${escapeMarkup(summary)}">
  <meta property="og:url" content="${canonical}">${articleMetadata}
</head>
<body class="reading">
  <nav aria-label="Site navigation">
    <a href="/" class="home" aria-label="Gero Hillebrandt — Orbit" title="Back to orbit">
      <img src="/orbit.svg" width="46" height="38" alt="">
    </a>
    <a href="${archivePath}"${path === archivePath ? ' aria-current="page"' : ""}>Archives</a>
    <a href="/tags/"${path === "/tags/" ? ' aria-current="page"' : ""}>Tags</a>
  </nav>
  <main>
    ${body}
  </main>
  <footer>
    <a href="/">← Back to orbit</a>
    <a href="${archivePath}">Archives</a>
    <a href="/index.xml">RSS</a>
  </footer>
</body>
</html>
`);
}

const articles = await Promise.all(archiveIndex.map(async (post) => {
  const source = await readFile(`src/content/${post.id}.md`, "utf8");
  return { post, source, html: renderArticle(source) };
}));

for (const { post, source, html } of articles) {
  await page(post.path, post.title, post.description, `<article>
    <p class="byline">${date(post)} · <a href="/">${feedTitle}</a><a href="/#${post.id}">Read in orbit ↗</a></p>
    <h1>${escapeMarkup(post.title)}</h1>
    <img class="cover" src="${post.cover.src}" alt="${escapeMarkup(post.cover.alt)}">
    <div class="prose">${html}</div>
    <p class="tags">${post.tags.map((tag) => `<a rel="tag" href="${tagPath(tag)}">${escapeMarkup(tag)}</a>`).join(" ")}</p>
  </article>`, post);
  await write(markdownPath(post), `# ${post.title}

By ${feedTitle} · ${displayDate(post.published)}

[Original article](${origin}${post.path})

${source.trimEnd()}
`);
}

const tags = [...new Set(archiveIndex.flatMap((post) => post.tags))].sort();
await page(archivePath, "Archives", description, `<header><h1>Archives</h1><p>${description}</p></header>${postLinks(archiveIndex)}`);
await page("/tags/", "Tags", "Browse Gero Hillebrandt’s writing by topic.", `<header><h1>Tags</h1></header><ul class="tags">${tags.map((tag) =>
  `<li><a href="${tagPath(tag)}">${escapeMarkup(tag)}</a></li>`,
).join(" ")}</ul>`);
for (const tag of tags) {
  await page(tagPath(tag), tag, `Articles by ${feedTitle} tagged “${tag}”.`,
    `<header><h1>${escapeMarkup(tag)}</h1></header>${postLinks(archiveIndex.filter((post) => post.tags.includes(tag)))}`);
}

for (const path of ["/archives/", "/categories/", "/search/"]) {
  await write(`${path}index.html`, `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Archives — ${feedTitle}</title>
  <link rel="canonical" href="${origin}${archivePath}">
  <meta http-equiv="refresh" content="0; url=${archivePath}">
</head>
<body><a href="${archivePath}">Read the Archives</a></body>
</html>
`);
}

async function feed(path: string, selections: typeof articles) {
  const items = selections.map(({ post, html }) => `<item>
      <title>${escapeMarkup(post.title)}</title>
      <link>${origin}${post.path}</link>
      <guid>${origin}${post.path}</guid>
      <pubDate>${new Date(post.published).toUTCString()}</pubDate>
      <description>${escapeMarkup(html)}</description>
    </item>`).join("\n");
  await write(path, `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${feedTitle}</title>
    <link>${origin}/</link>
    <description>${description}</description>
    <atom:link href="${origin}${path}" rel="self" type="application/rss+xml" />
    ${items}
  </channel>
</rss>
`);
}

await feed("/index.xml", articles);
await feed("/posts/index.xml", articles);
for (const tag of tags) {
  await feed(`${tagPath(tag)}index.xml`, articles.filter(({ post }) => post.tags.includes(tag)));
}

const paths = ["/", archivePath, "/tags/", ...archiveIndex.map((post) => post.path), ...tags.map(tagPath)];
await write("sitemap.xml", `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join("\n")}
</urlset>
`);

await write("llms.txt", `# ${feedTitle}

> Personal site for Gero Hillebrandt, who builds developer tools, automations, and apps. The Archives collect his writing.

## Writing

- [Archives](${origin}${archivePath}): Index of the canonical HTML articles.
${archiveIndex.map((post) => `- [${post.title}](${origin}${markdownPath(post)}): ${post.description}`).join("\n")}

## Optional

- [Home](${origin}/): Interactive binary black hole simulation and links to Gero’s profiles.
- [RSS feed](${origin}/index.xml): Published articles and updates.
- [Sitemap](${origin}/sitemap.xml): Canonical HTML URLs.
`);
