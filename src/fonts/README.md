# Self-hosted latin webfonts

`next/font/google` downloads CSS from fonts.googleapis.com at `next build` time.
Google now serves some families with `fonts.gstatic.com/l/font?kit=` URLs that
the Next.js 15 google-font loader cannot parse (`TypeError: Cannot read
properties of null (reading '1')`), which failed GitHub Actions.

These files are the same families and weights the layout used before:

| CSS variable     | Family          | Weights | License        |
|------------------|-----------------|---------|----------------|
| `--font-display` | Source Serif 4  | 400/600/700 | SIL OFL 1.1 |
| `--font-sans`    | Source Sans 3   | 400/600/700 | SIL OFL 1.1 |
| `--font-mono`    | IBM Plex Mono   | 400/500     | SIL OFL 1.1 |

Latin `.woff2` files come from [Fontsource](https://fontsource.org/). License
texts are next to this README.
