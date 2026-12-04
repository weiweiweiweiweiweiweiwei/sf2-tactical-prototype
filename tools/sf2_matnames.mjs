// v68m every SF2 map's glTF material names with placed triangle counts → tools/out/sf2_matnames.json, the input of tools/sf2_physmat.py
//   node tools/sf2_matnames.mjs
import fs from 'node:fs'; import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions'; import draco3d from 'draco3dgltf';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const out = {};
for (const m of ['desertcamp', 'tower', 'alcatraz', 'dustcity']) {
  const src = fs.readFileSync(`assets/maps/sf2-${m}/map.js`, 'utf8'), win = {}; new Function('window', src)(win); const d = Object.values(win.SF2_MAPS)[0];
  const doc = await io.readBinary(Buffer.from(d.glb, 'base64')), root = doc.getRoot();
  const use = new Map(); for (const n of root.listNodes()) { const me = n.getMesh(); if (me) use.set(me, (use.get(me) || 0) + 1); }
  const by = {}; for (const [me, k] of use) for (const p of me.listPrimitives()) { const ix = p.getIndices(), t = (ix ? ix.getCount() : p.getAttribute('POSITION').getCount()) / 3 * k, nm = p.getMaterial() ? p.getMaterial().getName() : ''; by[nm] = (by[nm] || 0) + t; }
  out[m] = by; console.log(m, Object.keys(by).length, 'materials');
}
fs.writeFileSync('tools/out/sf2_matnames.json', JSON.stringify(out, null, 1));
