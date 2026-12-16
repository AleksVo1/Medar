#!/usr/bin/env sh
set -eu
mkdir -p .medar-output
cp -R index.html shared-data.js favicon.ico robots.txt sitemap.xml tailwind.css assets blog admin-preview comments .medar-output/
