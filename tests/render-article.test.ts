import { expect, test } from "bun:test";
import { renderArticle } from "../scripts/render-article";

test("article rendering displays raw HTML as text and removes unsupported destinations", () => {
  const html = renderArticle("<details>literal</details>\n\n[unsupported](ftp://example.test)");

  expect(html).toContain("&lt;details&gt;literal&lt;/details&gt;");
  expect(html).toContain("<p>unsupported</p>");
});

test("article links and images escape attribute values without losing relative paths", () => {
  const html = renderArticle("[post](/posts/?a=1&b=2) [relative](example&colon;name) ![cover](/img/cover.webp?a=1&b=2)");

  expect(html).toContain('href="/posts/?a=1&amp;b=2"');
  expect(html).toContain('href="example&amp;colon;name"');
  expect(html).toContain('src="/img/cover.webp?a=1&amp;b=2" alt="cover"');
});
