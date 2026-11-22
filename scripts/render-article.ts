import { Marked, Renderer } from "marked";

export function escapeMarkup(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function safeLink(href: string) {
  return ["http:", "https:", "mailto:"].includes(URL.parse(href, "https://gerohillebrandt.de")?.protocol ?? "");
}

const renderer = new Renderer();
renderer.html = ({ text }) => escapeMarkup(text);
renderer.link = function (token) {
  return safeLink(token.href)
    ? Renderer.prototype.link.call(this, { ...token, href: escapeMarkup(token.href) })
    : this.parser.parseInline(token.tokens);
};
renderer.image = function (token) {
  return safeLink(token.href)
    ? Renderer.prototype.image.call(this, { ...token, href: escapeMarkup(token.href) })
    : escapeMarkup(token.text);
};
const markdown = new Marked({ renderer });

export function renderArticle(source: string) {
  return markdown.parse(source, { async: false, gfm: true });
}
