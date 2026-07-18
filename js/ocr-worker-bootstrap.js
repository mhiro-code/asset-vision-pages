"use strict";

// Tesseract.js v7's bundled regenerator runtime falls back to dynamic code generation
// when this global binding does not exist. Predeclaring it keeps the audited
// upstream worker executable under the CSP without allowing unsafe-eval.
globalThis.regeneratorRuntime = {};
globalThis.importScripts("../vendor/tesseract/worker.min.js");
