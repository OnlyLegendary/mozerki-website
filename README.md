# MOZERKI website

Static site (HTML, CSS, vanilla JS). No build step. Works on GitHub Pages with the custom domain `mozerki.com`.

## Files
- `index.html`, `products.html`, `philosophy.html`, `engineering.html`, `support.html`, `about.html`, `404.html`
- `styles.css`, `script.js`
- `assets/images/` television concept (cropped, transparent background, WebP), favicons, social preview image
- `CNAME` (custom domain), `.nojekyll`, `robots.txt`, `sitemap.xml`

## Deploy
1. Copy everything in this folder to the root of the `OnlyLegendary/mozerki-website` repository and commit to `main`.
2. In GitHub: **Settings > Pages**, set Source to **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. Under **Custom domain**, enter `mozerki.com` and enable **Enforce HTTPS** once the certificate is ready.
4. At your DNS provider, point the apex domain to GitHub Pages: four `A` records (`185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`) and a `CNAME` for `www` pointing to `onlylegendary.github.io`. Confirm these against GitHub's current Pages documentation.

## Update
- Edit the HTML files directly and commit; the site updates in a minute or two.
- The header, nav and footer are repeated in each page. If you change navigation, edit it in every page.
- Brand colors are CSS variables at the top of `styles.css`. The wordmark letter colors (M orange, O yellow, Z light blue, E light green, R pink, K red, I baby blue) are set in the `.wm` rules and must stay as is.
- When a product becomes real, change its status label on `products.html` and add its manuals and parts to `support.html`.
- Fonts (Archivo, Source Serif 4) load from Google Fonts with system fallbacks. For no external requests, download them and self-host.
