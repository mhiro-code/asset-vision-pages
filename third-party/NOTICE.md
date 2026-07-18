# Third-party notices for local OCR vendor assets

Prepared: 2026-07-18 (Asia/Tokyo)

This directory records the provenance and license texts for the allowlisted,
same-origin OCR assets under `vendor/tesseract/`. No package manager install or
package install script was run when these files were acquired.

## Primary artifacts

| Component | Version / immutable revision | Vendored files | License |
| --- | --- | --- | --- |
| Tesseract.js | v7.0.0 / `42eae669e4b3a66429d8516f078912cc747a89df` | `tesseract.min.js`, `worker.min.js` | Apache-2.0 |
| tesseract.js-core | v7.0.0 / `acffef2b66eb44a31df297e11d905f4b39001068` | three LSTM-only `.wasm.js` variants | Apache-2.0 plus the compiled dependencies below |
| tessdata_fast | 4.1.0 / `65727574dfcd264acbb0c3e07860e4e9e9b22185` | `jpn.traineddata`, `eng.traineddata` | Apache-2.0 |

Official acquisition sources:

- `https://registry.npmjs.org/tesseract.js/-/tesseract.js-7.0.0.tgz`
- `https://registry.npmjs.org/tesseract.js-core/-/tesseract.js-core-7.0.0.tgz`
- `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/65727574dfcd264acbb0c3e07860e4e9e9b22185/jpn.traineddata`
- `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/65727574dfcd264acbb0c3e07860e4e9e9b22185/eng.traineddata`

The annotated Git tags were dereferenced through the official GitHub API and
matched the immutable revisions above. The two npm tarballs matched the npm
registry SHA-512 integrity values. Their local acquisition SHA-256 values were:

- `tesseract.js-7.0.0.tgz`: `9a93bf51c3387f945d10a24bf8b3a4bf2e45c7c7161b8242aafbaf9d3c4b606a`
- `tesseract.js-core-7.0.0.tgz`: `ba584355515eaff877552022853c0e71f2cb70466e759d1d6940484929718ee0`

## JavaScript bundle dependencies

The distributed source maps and minifier license banners identify these
packages in the two browser bundles. Versions were resolved from the fixed
Tesseract.js v7.0.0 `package-lock.json`.

| Package | Version | License |
| --- | --- | --- |
| base64-js | 1.5.1 | MIT |
| bmp-js | 0.1.0 | MIT |
| buffer | 6.0.3 | MIT |
| idb-keyval | 6.2.1 | Apache-2.0 |
| ieee754 | 1.2.1 | BSD-3-Clause |
| is-url | 1.2.4 | MIT |
| regenerator-runtime | 0.13.11 | MIT |
| wasm-feature-detect | 1.8.0 | Apache-2.0 |
| zlibjs | 0.3.1 | MIT |

Each dependency tarball matched the SHA-512 integrity value in that lock file.
Its original license text is retained in `third-party/licenses/`.

## Dependencies compiled into tesseract.js-core

The fixed core `build.sh` builds every submodule listed below before building
Tesseract. To avoid under-reporting, this notice conservatively treats all of
them as compiled into the distributed WebAssembly payload.

| Component | Fixed submodule revision | License text retained as |
| --- | --- | --- |
| giflib | `fa37672085ce4b3d62c51627ab3c8cf2dda8009a` | `giflib-fa376720-MIT.txt` |
| leptonica | `4af068b56a9674da915debea4ed7e1b9885b17e8` | `leptonica-4af068b5-BSD-2-Clause.txt` |
| libjpeg | `6c0fcb8ddee365e7abc4d332662b06900612e923` | `libjpeg-6c0fcb8d-IJG.txt` |
| libpng | `a37d4836519517bdce6cb9d956092321eca3e73b` | `libpng-a37d4836-Libpng.txt` |
| libtiff | `b51bb157123264e26d34c09cc673d213aea61fc7` | `libtiff-b51bb157-libtiff.txt` |
| libwebp | `20ef03ee351d4ff03fc5ff3ec4804a879d1b9d5c` | `libwebp-20ef03ee-BSD-3-Clause.txt` |
| openlibm | `ae2d91698508701c83cab83714d42a1146dccf85` | `openlibm-ae2d9169-MIT-BSD.txt` |
| Tesseract | `2a9c1c49c360462733c386d2a44fcd22c4e21411` | `tesseract-2a9c1c49-Apache-2.0.txt` |
| zlib | `21767c654d31d2dccdde4330529775c6c5fd5389` | `zlib-21767c65-Zlib.txt` |

## Verification scope and residual uncertainty

PowerShell and Node independently produced the same SHA-256 for every vendored
asset and retained license file; the results are in `SHA256SUMS`. Vendored asset
bytes and sizes also matched their extracted/downloaded sources.

The JavaScript dependency inventory is based on the published source maps and
license banners, not a new bundle build. The core dependency inventory is based
on the fixed upstream build script and submodule pointers, not a function-level
decomposition of the compiled WebAssembly. Including every fixed build
submodule is the conservative response to that remaining uncertainty.

`SHA256SUMS` covers immutable vendored assets and upstream license texts. It
does not include this notice or itself, avoiding a circular ledger hash.
