/* Loads the PDF libraries (pdf.js to read, pdf-lib to write) for every tool that needs them.
   A browser can fail to load a library once (dropped connection, damaged saved copy) and then keep failing until the page
   is reloaded. So a failed load is never remembered, and each retry uses a new address, which skips the browser's saved copy. */
(function () {
  "use strict";
  var DIR = "/assets/vendor/", got = {};
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  async function load(path) {
    var waits = [0, 300, 1500, 4000], err;
    for (var i = 0; i < waits.length; i++) {
      if (waits[i]) await wait(waits[i]);
      var q = i ? "?r=" + Date.now().toString(36) : "";
      try { return { mod: await import(DIR + path + q), q: q }; } catch (e) { err = e; }
    }
    console.error("PDF library not loaded:", path, err);
    throw new Error("the PDF reader couldn't be downloaded. Check the internet connection and try again");
  }
  function once(key, make) {
    if (!got[key]) got[key] = make().catch(function (e) { got[key] = null; throw e; });
    return got[key];
  }
  window.wpPdfjs = function () {
    return once("pdfjs", async function () {
      var r = await load("pdfjs/pdf.min.js");
      r.mod.GlobalWorkerOptions.workerSrc = DIR + "pdfjs/pdf.worker.min.js" + r.q;
      return r.mod;
    });
  };
  window.wpPdfLib = function () {
    return once("pdflib", async function () { return (await load("pdf-lib/pdf-lib.esm.min.js")).mod; });
  };
})();
