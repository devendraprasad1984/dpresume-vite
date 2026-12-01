# dpresume

Personal resume/portfolio site built with **Next.js (App Router) + React**, JavaScript, statically
exported and hosted on GitHub Pages.

```bash
pnpm install
pnpm dev      # local dev server
pnpm lint     # zero-warning ESLint gate
pnpm build    # static export to ./out
pnpm start    # serve ./out locally
./build.sh    # build and copy ./out into ../devendraprasad1984.github.io
```

App code lives in `src/` (routes in `src/app/`) and static assets in `public/`. Other root
folders are unrelated standalone projects.
