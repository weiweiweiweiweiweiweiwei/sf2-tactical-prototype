// v68e native-size basisu (the encoder's own command-line tool) run by Node's WASI — no install, no compiler.
// The WASM is BinomialLLC/basis_universal v2_50 bin/basisu_st.wasm (8.4 MB), kept in tools/out/basisu/ (not in git):
//   curl -L -o tools/out/basisu/basisu_st.wasm https://raw.githubusercontent.com/BinomialLLC/basis_universal/v2_50/bin/basisu_st.wasm
// Paths given to it are relative to the current directory (preopened as '.').
//   node tools/basisu.mjs -version
import { fileURLToPath } from 'node:url'; import { WASI } from 'node:wasi'; import fs from 'node:fs'; import path from 'node:path';
export async function basisu(args, cwd = process.cwd()) {
  const wasm = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out/basisu/basisu_st.wasm');
  if (!fs.existsSync(wasm)) throw new Error('missing ' + wasm + ' (see tools/basisu.mjs)');
  const wasi = new WASI({ version: 'preview1', args: ['basisu', ...args], preopens: { '.': cwd }, returnOnExit: true });
  const mod = await WebAssembly.compile(fs.readFileSync(wasm));
  const inst = await WebAssembly.instantiate(mod, wasi.getImportObject());
  return wasi.start(inst);
}
import { pathToFileURL } from 'node:url';
if (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = await basisu(process.argv.slice(2));
