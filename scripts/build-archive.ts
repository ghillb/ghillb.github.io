import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Marked, Renderer } from "marked";
import { archiveIndex, displayDate, type PostDetails } from "../src/archive-index";

const origin = "https://gerohillebrandt.de";
const feedTitle = "Gero Hillebrandt";
const description = "Writing about software, machine learning, and personal projects.";

function escapeMarkup(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function safeLink(href: string) {
  return ["http:", "https:", "mailto:"].includes(URL.parse(href, origin)?.protocol ?? "");
}

const renderer = new Renderer();
renderer.html = ({ text }) => escapeMarkup(text);
renderer.link = function (token) {
  return safeLink(token.href) ? Renderer.prototype.link.call(this, token) : this.parser.parseInline(token.tokens);
};
renderer.image = function (token) {
  return safeLink(token.href) ? Renderer.prototype.image.call(this, token) : escapeMarkup(token.text);
};
const markdown = new Marked({ renderer });

async function write(path: string, contents: string) {
  const file = join("dist", path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents);
}

function tagPath(tag: string) {
  return `/tags/${tag.replaceAll(" ", "-")}/`;
}

function date(post: PostDetails) {
  return `<time datetime="${post.published}">${displayDate(post.published)}</time>`;
}

function postLinks(posts: readonly PostDetails[]) {
  return `<ul class="entries">${posts.map((post) =>
    `<li><a href="${post.path}">${escapeMarkup(post.title)}</a> ${date(post)}</li>`,
  ).join("\n")}</ul>`;
}

function page(path: string, title: string, body: string, post?: PostDetails) {
  const canonical = new URL(path, origin);
  const cover = post ? `<meta property="og:image" content="${new URL(post.cover.src, origin)}">` : "";
  return write(`${path}index.html`, `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeMarkup(post ? post.title : description)}">
  <title>${escapeMarkup(title)} — ${feedTitle}</title>
  <link rel="canonical" href="${canonical}">
  <link rel="icon" href="/favicon-orbit.png">
  <link rel="alternate" type="application/rss+xml" title="${feedTitle}" href="/index.xml">
  <link rel="stylesheet" href="/reading.css">
  ${cover}
</head>
<body>
  <nav aria-label="Site navigation">
    <a href="/">Orbit</a> <a href="/archives/">The Archive</a> <a href="/tags/">Tags</a>
  </nav>
  <main>
    ${body}
  </main>
</body>
</html>
`);
}

const articles = await Promise.all(archiveIndex.map(async (post) => ({
  post,
  html: await markdown.parse(await readFile(`src/content/${post.id}.md`, "utf8"), { gfm: true }),
})));

for (const { post, html } of articles) {
  await page(post.path, post.title, `<article>
    ${date(post)}
    <h1>${escapeMarkup(post.title)}</h1>
    <p><a href="/#${post.id}">Read in orbit</a></p>
    <img src="${post.cover.src}" alt="${escapeMarkup(post.cover.alt)}">
    ${html}
    <p class="tags">${post.tags.map((tag) => `<a rel="tag" href="${tagPath(tag)}">${tag}</a>`).join(" ")}</p>
  </article>`, post);
}

const tags = [...new Set(archiveIndex.flatMap((post) => post.tags))].sort();
await page("/archives/", "The Archive", `<h1>The Archive</h1>${postLinks(archiveIndex)}`);
await page("/tags/", "Tags", `<h1>Tags</h1><ul class="tags">${tags.map((tag) =>
  `<li><a href="${tagPath(tag)}">${tag}</a></li>`,
).join(" ")}</ul>`);
for (const tag of tags) {
  await page(tagPath(tag), tag, `<h1>${tag}</h1>${postLinks(archiveIndex.filter((post) => post.tags.includes(tag)))}`);
}

for (const path of ["/posts/", "/categories/", "/search/"]) {
  await write(`${path}index.html`, `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>The Archive — ${feedTitle}</title>
  <link rel="canonical" href="${origin}/archives/">
  <meta http-equiv="refresh" content="0; url=/archives/">
</head>
<body><a href="/archives/">Read the archive</a></body>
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

const paths = ["/", "/archives/", "/tags/", ...archiveIndex.map((post) => post.path), ...tags.map(tagPath)];
await write("sitemap.xml", `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join("\n")}
</urlset>
`);
