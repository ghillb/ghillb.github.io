import { archiveIndex, displayDate } from "./archive-index";

const articles = import.meta.glob<string>("./content/*.md", { eager: true, query: "?article", import: "default" });

export const posts = archiveIndex.map((post) => {
  const html = articles[`./content/${post.id}.md`];
  if (!html) throw new Error(`Missing article content for ${post.id}`);
  return { ...post, date: displayDate(post.published), html };
});
