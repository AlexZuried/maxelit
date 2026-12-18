#!/usr/bin/env python3
"""Swap the Google Fonts CDN block for the self-hosted stylesheet (audit C7).

Every page used to load three font families from fonts.googleapis.com (two
preconnects, an async stylesheet, a noscript fallback). This script replaces
that four-line block with a single

    <link rel="stylesheet" href="vendor/fonts/fonts.css">

served from our own origin, pairing with the woff2 files written by
scripts/vendor_fonts.py - same zero-third-party policy as
frontend/vendor/katex.

404.html never loaded webfonts but styles its numeral with 'Manrope'; it gets
the self-hosted link too (absolute /vendor/fonts path because the Pages host
serves the 404 page from arbitrary URL depths).

Pages live under frontend/ (the Pages output dir); the legacy flat layout
(*.html at the repo root) is still accepted so the script works both before
and after scripts/restructure.mjs.

Idempotent: pages already carrying the self-hosted link are left untouched.
Runs in CI via .github/workflows/vendor-fonts.yml.
"""
import glob
import re

GF_BLOCK = re.compile(
    r'[ \t]*<link rel="preconnect" href="https://fonts\.googleapis\.com">\n'
    r'[ \t]*<link rel="preconnect" href="https://fonts\.gstatic\.com" crossorigin>\n'
    r'[ \t]*<link href="https://fonts\.googleapis\.com/css2\?[^"]*"[^>]*>\n'
    r'[ \t]*<noscript><link href="https://fonts\.googleapis\.com/css2\?[^"]*"[^>]*></noscript>\n?',
    re.ASCII)

LOCAL_LINK = '<link rel="stylesheet" href="vendor/fonts/fonts.css">\n'
LOCAL_LINK_404 = '<link rel="stylesheet" href="/vendor/fonts/fonts.css">\n'

changed, skipped = [], []
pages = sorted(glob.glob('frontend/*.html')) or sorted(glob.glob('*.html'))
for path in pages:
    with open(path, encoding='utf-8') as f:
        html = f.read()
    if 'vendor/fonts/fonts.css' in html:
        skipped.append(path + ' (already self-hosted)')
        continue
    html2 = None
    if 'fonts.googleapis.com' in html:
        html2 = GF_BLOCK.sub(LOCAL_LINK, html, count=1)
        note = 'swapped CDN block'
    elif '/css/style.css' in html:
        html2 = html.replace(
            '<link rel="stylesheet" href="/css/style.css">',
            LOCAL_LINK_404 + '<link rel="stylesheet" href="/css/style.css">', 1)
        note = 'added link (404)'
    if not html2 or html2 == html:
        skipped.append(path + ' (no match!)')
        continue
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html2)
    changed.append('%s (%s)' % (path, note))

print('swapped %d: %s' % (len(changed), ', '.join(changed) or 'none'))
print('skipped %d: %s' % (len(skipped), ', '.join(skipped) or 'none'))
