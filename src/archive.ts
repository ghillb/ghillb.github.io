import { archiveIndex, displayDate, type PostDetails } from "./archive-index";

export interface ArchivePost extends PostDetails {
  date: string;
  body: string;
}

const markdown = import.meta.glob<string>("./content/*.md", { eager: true, query: "?raw", import: "default" });

export const posts: readonly ArchivePost[] = archiveIndex.map((post) => {
  const body = markdown[`./content/${post.id}.md`];
  if (!body) throw new Error(`Missing article content for ${post.id}`);
  return { ...post, date: displayDate(post.published), body };
});
