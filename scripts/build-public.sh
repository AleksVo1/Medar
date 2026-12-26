#!/usr/bin/env sh
set -eu
mkdir -p .medar-output
cp -R index.html shared-data.js favicon.ico robots.txt sitemap.xml llms.txt tailwind.css assets blog bdzhilka admin-preview comments checkout .medar-output/
node scripts/prepare-storefront-catalog.cjs .medar-output/index.html
# HTML routes are rendered server-side on Vercel; sources stay in GitHub Pages.
find .medar-output/blog -type f -name index.html -delete
rm -f .medar-output/sitemap.xml
SITE_ORIGIN="$(printf '%s' "${SITE_URL:-https://medarstore.vercel.app}" | sed 's|/*$||')"
sed "s|https://aleksvo1.github.io/Medar|$SITE_ORIGIN|g" robots.txt > .medar-output/robots.txt
printf 'Sitemap: %s/sitemap-products.xml\n' "$SITE_ORIGIN" >> .medar-output/robots.txt
sed "s|https://aleksvo1.github.io/Medar|$SITE_ORIGIN|g" llms.txt > .medar-output/llms.txt
sed "s|https://aleksvo1.github.io/Medar|$SITE_ORIGIN|g" .medar-output/index.html > .medar-output/index.html.tmp && mv .medar-output/index.html.tmp .medar-output/index.html
sed "s|https://aleksvo1.github.io/Medar|$SITE_ORIGIN|g" .medar-output/bdzhilka/index.html > .medar-output/bdzhilka/index.html.tmp && mv .medar-output/bdzhilka/index.html.tmp .medar-output/bdzhilka/index.html
node scripts/compact-storefront.cjs
