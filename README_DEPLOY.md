# Orgo Panacea Offline / GitHub Pages bundle

This bundle is set up for static hosting and offline use.

## What is included
- `index.html` — app shell
- `styles.css` — UI styling
- `app.js` — runtime, smart mode, sketcher, mechanism board, grading
- `data.js` — generated curriculum/problem corpus
- `manifest.webmanifest`, `sw.js`, `.nojekyll` — PWA / GitHub Pages support
- `icons/` — launcher icons

## Corpus summary
- Reaction problems: 795
  - Single-step: 525
  - Multi-step: 270
- Naming problems: 400
- Total problems: 1,195

## Key features
- Offline-first static site with local progress storage
- Reaction practice, mechanism key-move checks, and structure sketching
- Naming practice with fuzzy grading
- Smart curriculum progression and dashboard telemetry
- Nested topic/subtopic library with solved counts
- Random unsolved problem loading based on active filters

## Deploy to GitHub Pages
1. Extract the bundle.
2. Push the extracted files to the root of a GitHub repository (or the `/docs` folder if that is how your repo is configured).
3. Turn on GitHub Pages for that branch/folder.
4. The `.nojekyll` file is already included.

## Important limitation
Mechanism checking is authored/problem-guided. It is not a universal chemical reasoning engine.
