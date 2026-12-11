# gerohillebrandt.de

Personal website with an interactive Three.js binary black hole and Gero’s writing in the Archives. The site uses Vite and Bun and is hosted on GitHub Pages.

Hold **Merge** for two seconds to start the merger. The pale wave crests trace the outgoing gravitational strain. Reset restores the binary. Hover over or tap a black hole for simulation details, or the orbiting astronaut for Gero’s bio. Drag to pull the astronaut, then release to let him coast under gravity. Reset restores his starting orbit. Use the orbiter lensing menu to switch between lensed and direct orbiters. Turn on time dilation in the bottom menu to see slower orbiter clocks and delayed motion during close approaches.

## Development

```sh
bun install --frozen-lockfile
bun run dev
```

Run `bun run build` to build the complete static site in `dist/`. Run `bun run preview` after building to check the Archives, article URLs, and feed locally. WebGL is the default renderer. Its lensing pass uses the orbiters’ camera depths and splits Messenger’s trail into depth bands. Add `?renderer=webgpu` to try the experimental sky and disk renderer with the orbiters on a separate overlay.

## Visual model

The camera uses a linear scale for the binary and a smooth inverse hyperbolic sine scale for distant orbiters. This keeps the contacts in view while leaving room to see the gas. Forecast paths, trails, comet dust, lens inputs, and the astronaut’s drag tether share that projection. The drag handler applies the inverse mapping. Distances and time in the gravity integrator stay in simulation units.

Both renderers trace disk intersections and use the gas density and heating from the numerical model. Finer filaments, the narrow unresolved photon ring and the color of the interstellar dust are visual approximations. A finite star footprint lets the lens stretch starlight into arcs. Four levels of filtered light provide the glow around bright sources. The view and wave colors are illustrative.

Hover over **Galaxy glow** or tap it to adjust the luminous dust independently of the stars and disks. It starts at a faint 12%. At zero, only the stars remain in the sky. Scroll or pinch to zoom from 0.38× to 2×.

Each disk launches a pair of animated jets along its normal. Hover over Jet intensity or tap it to reveal the slider. The slider controls both brightness and length. At 0% both pairs disappear. At 50% they have their default reach and brightness. At 100% they extend 75% farther with eight times the default brightness before tone mapping. Their apparent motion and brightness approximate light travel time and Doppler beaming at 0.88c, with contrast compressed to keep the receding jet visible. The jets are a visual model and do not affect the gas or orbital dynamics.

The astronaut follows a spring tether that lets go immediately on release. Fast throws have a speed limit. A curved release near a hole gets a small push along the orbit. A direct plunge can cross the simulated event horizon inside the visible shadow. His image slows, reddens and fades over 1.5 seconds to illustrate the view from afar. Three seconds later he returns to his starting orbit. Pausing the simulation also pauses this sequence.

Orbiter time dilation combines the two holes’ Schwarzschild potentials with a speed-dependent clock rate, then approximates the near-horizon delay of outgoing light. It samples the existing trajectories for display and leaves the gravity integrator on its shared coordinate clock.

The WebGL gas integrator uses double-precision WebAssembly SIMD where available and falls back to JavaScript with the same equations. When editing the integrator, update both implementations and regenerate the checked-in kernel with Clang 21 and LLD.

```sh
clang --target=wasm32 -msimd128 -O3 -ffp-contract=off -fno-math-errno -nostdlib \
  -Wl,--no-entry -Wl,--export=advance -Wl,--export=__heap_base -Wl,--strip-all \
  src/gas-step.c -o src/gas-step.wasm
```

## Writing

Edit articles in `src/content/` and their metadata in `src/archive-index.ts`. The orbit HUD and the standalone Archives share the same Markdown and dates. Keep the published `path` when updating an existing article. The build generates the Archives at `/posts/`, tag pages, feeds, and `sitemap.xml`. The old `/archives/` URL redirects to `/posts/`. Each article has a standalone HTML page with a canonical URL, search and social metadata, and an `index.md` edition linked from `llms.txt`.

## Deployment

The GitHub Pages workflow builds and publishes `dist/` on pushes to `main`. Repository Pages settings hold the production domain, `gerohillebrandt.de`.

## License

The original site code is free to use and modify under the [MIT License](LICENSE). Keep the copyright and license notices when redistributing the code. If you reuse the project, a credit to Gero Hillebrandt and a link to [gerohillebrandt.de](https://gerohillebrandt.de/) are appreciated.

Third-party assets carry their own license terms. See Microsoft's [Fluent astronaut emoji license](public/astronaut-emoji.LICENSE.txt). The build copies the Space Grotesk font license to `dist/space-grotesk.LICENSE.txt`.
