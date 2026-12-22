# LIMIT Audio PCB

Slides for the LIMIT-1 Audio board: a title, a typical live rig, the idea behind LIMIT-1, a clickable 3D model, and a
markdown viewer for supporting documents.

`npm run dev` to work on it. Pushing to `main` deploys to GitHub Pages. ← → / PageUp PageDown change slides. On the board
slide: L opens the layer list, T hides or shows the traces, S the coloured signal path (both start shown), M comments on the selected part, A lists
all comments.

This repo holds only the viewer. Every slide's words and photos, the board model, the part data and the comments sit
behind a passcode in a Cloudflare Worker that lives in a separate private repo; until it accepts the passcode, the site
shows only a passcode prompt. The site reads its address from the `API_URL` repository variable at build time
(`VITE_API_URL` in `.env.local` for local work).

## Font

ITC Tiffany is licensed and not included. Put `Tiffany.woff2` (or `Tiffany.otf`) in `public/fonts/`.
