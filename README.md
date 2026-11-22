# gerohillebrandt.de

Personal website with an interactive Three.js binary black hole and a writing archive. The site uses Vite and Bun and is hosted on GitHub Pages.

Hold Merge at the top of the view for two seconds to start the merger. Reset restores the binary. Hover over or tap a black hole for simulation details, or the orbiting astronaut for Gero’s bio. Drag to pull the astronaut, then release to let him coast under gravity. Reset restores his starting orbit.

## Development

```sh
bun install --frozen-lockfile
bun run dev
```

Run `bun run build` to build the complete static site in `dist/`. Run `bun run preview` after building to check the production archive, article URLs, and feed locally. WebGL is the default renderer. Add `?renderer=webgpu` to try the WebGPU renderer.

## Writing

Edit articles in `src/content/` and their metadata in `src/archive-index.ts`. The orbit HUD and the static archive share the same Markdown and dates. The build generates the archive, tag index, articles, feeds, and sitemap, and keeps the published article paths intact.

## Deployment

The GitHub Pages workflow builds and publishes `dist/` on pushes to `main`. Repository Pages settings hold the production domain, `gerohillebrandt.de`.
