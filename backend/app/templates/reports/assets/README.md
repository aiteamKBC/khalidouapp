# Report assets

Fonts and logo for the WeasyPrint report, inlined as data URIs by
`app/services/report_assets.py`. All fonts are under the SIL Open Font
Licence 1.1 (see `fonts/Inter-LICENSE.txt` and `fonts/Tajawal-LICENSE.txt`).

| File | Source |
| --- | --- |
| `fonts/Inter-Regular.ttf` (400), `fonts/Inter-SemiBold.ttf` (600), `fonts/Inter-Bold.ttf` (700) | Static instances of `frontend/admin-dashboard/public/fonts/InterVariable.woff2` (command below) |
| `fonts/Tajawal-Regular.ttf`, `fonts/Tajawal-Medium.ttf`, `fonts/Tajawal-Bold.ttf` | Copied unchanged from `frontend/admin-dashboard/public/fonts` |
| `fonts/Inter-LICENSE.txt`, `fonts/Tajawal-LICENSE.txt` | Copied unchanged from `frontend/admin-dashboard/public/fonts` |
| `logo.png` | `frontend/admin-dashboard/public/admin/khaliduo-logo.png`, cropped to its alpha bounding box plus 16 px on each side, RGBA, saved with Pillow `optimize=True` (714 x 953) |

The Inter instances pin `wght` to 400/600/700 and `opsz` to its default (14),
are saved as plain TrueType (no WOFF2 flavor) and keep the source's GSUB
features, including `tnum`. They were not subset further (the source is
already a Latin subset, about 66 KB per instance). Run from the repository
root with fontTools installed:

```
python -c "from fontTools.ttLib import TTFont; from fontTools.varLib import instancer; src='frontend/admin-dashboard/public/fonts/InterVariable.woff2'; [(lambda f: (setattr(f, 'flavor', None), f.save(f'backend/app/templates/reports/assets/fonts/Inter-{n}.ttf')))(instancer.instantiateVariableFont(TTFont(src), {'wght': w, 'opsz': 14}, updateFontNames=True, static=True)) for w, n in [(400, 'Regular'), (600, 'SemiBold'), (700, 'Bold')]]"
```
