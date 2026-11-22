import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import { renderArticle } from "./scripts/render-article";

export default defineConfig({
  plugins: [{
    name: "vite-plugin-article-html",
    enforce: "pre",
    async load(id) {
      const [path, query] = id.split("?", 2);
      if (!path.endsWith(".md") || !new URLSearchParams(query).has("article")) return;
      this.addWatchFile(path);
      const html = renderArticle(await readFile(path, "utf8"));
      return `export default ${JSON.stringify(html)};`;
    },
  }],
  build: {
    rollupOptions: {
      output: {
        manualChunks: { three: ["three"] },
      },
    },
  },
});
