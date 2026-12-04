// Fingerprint the files index.html loads, so a browser can never mix a new page with old cached scripts or
// styles (GitHub Pages lets browsers keep files for 10 minutes, and phones hold on to them).
// Rewrites every  src="app/…"  /  href="app/…"  (and the manifest and icons) to  …?v=<first 8 hex of its SHA-1>.
//   node tools/stamp-assets.js          update index.html
//   node tools/stamp-assets.js --check  exit 1 if any fingerprint is out of date (used by the tests)
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const root = path.join(__dirname, "..");
const page = path.join(root, "index.html");
const ASSET = /(src|href)="((?:app|icons)\/[^"?#]+|manifest\.webmanifest)(?:\?v=[0-9a-f]*)?"/g;

// text files are hashed with Unix line endings, so a Windows checkout gives the same fingerprint as GitHub
const TEXT = /\.(js|css|html|svg|webmanifest|json)$/;
const hashOf = rel => {
  let bytes = fs.readFileSync(path.join(root, rel));
  if (TEXT.test(rel)) bytes = Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
  return crypto.createHash("sha1").update(bytes).digest("hex").slice(0, 8);
};

function stamp(html) {
  return html.replace(ASSET, (all, attr, rel) => fs.existsSync(path.join(root, rel)) ? `${attr}="${rel}?v=${hashOf(rel)}"` : all);
}

if (require.main === module) {
  const html = fs.readFileSync(page, "utf8"), next = stamp(html);
  if (process.argv.includes("--check")) {
    if (html !== next) { console.error("index.html asset fingerprints are out of date: run npm run stamp"); process.exit(1); }
    console.log("asset fingerprints up to date");
  } else {
    fs.writeFileSync(page, next);
    console.log(html === next ? "index.html already up to date" : "index.html asset fingerprints updated");
  }
}
module.exports = { stamp, ASSET };
