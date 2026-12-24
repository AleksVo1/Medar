#!/usr/bin/env sh
set -eu
mkdir -p .medar-output
cp -R index.html shared-data.js favicon.ico robots.txt sitemap.xml tailwind.css assets blog bdzhilka admin-preview comments checkout .medar-output/
node scripts/prepare-storefront-catalog.cjs .medar-output/index.html
# HTML routes are rendered server-side on Vercel; sources stay in GitHub Pages.
find .medar-output/blog -type f -name index.html -delete
rm -f .medar-output/sitemap.xml
sed 's|https://aleksvo1.github.io/Medar/sitemap.xml|https://medarstore.vercel.app/sitemap.xml|' robots.txt > .medar-output/robots.txt
