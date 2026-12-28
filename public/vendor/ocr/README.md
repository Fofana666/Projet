# OCR embarqué — lecture de capture de facture

Ces fichiers sont servis tels quels par l’application (Node ou Cloudflare) et
chargés dans le navigateur **uniquement** quand l’utilisateur lance une
capture de facture. Aucune photo n’est envoyée à un service externe.

- `tesseract.min.js`, `worker.min.js` — Tesseract.js 5.1.1 (Apache-2.0,
  voir les fichiers `*.LICENSE.txt`).
- `tesseract-core-lstm.wasm.js` — tesseract.js-core (voir
  `TESSERACT_CORE_LICENSE.txt`).
- `fra.traineddata.gz` — données de langue française
  `@tesseract.js-data/fra` 1.0.0, variante `4.0.0_best_int` (MIT,
  https://github.com/naptha/tessdata).
