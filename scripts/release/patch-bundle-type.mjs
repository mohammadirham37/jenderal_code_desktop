// Writes the NSIS bundle type into the Windows app binary, as the Tauri
// bundler does, so the updater knows how the app was installed.
//
// Used when the binary is Authenticode-signed (SignPath) before the
// installer is made: the bundler's own patch would break that signature,
// so the release runs it here, before signing, and bundles with
// --no-binary-patching. Usage: node patch-bundle-type.mjs <app.exe>
import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: patch-bundle-type.mjs <app.exe>");
  process.exit(2);
}
const from = Buffer.from("__TAURI_BUNDLE_TYPE_VAR_UNK");
const to = Buffer.from("__TAURI_BUNDLE_TYPE_VAR_NSS");
const data = readFileSync(file);
const at = data.indexOf(from);
if (at < 0) {
  if (data.indexOf(to) >= 0) {
    console.log(`${file}: already marked as NSIS`);
    process.exit(0);
  }
  console.error(`${file}: bundle type marker not found`);
  process.exit(1);
}
// The first match, like the bundler.
to.copy(data, at);
writeFileSync(file, data);
console.log(`${file}: marked as NSIS`);
