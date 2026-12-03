// v68b GPU texture compression for an Apex map pack (user 12-03 2A), in place on assets/maps/apex-<map>/pack/:
//   · glb + door: every embedded image → KTX2 ETC1S (normal maps flagged as such), like tools/sf2_ktx2.mjs
//   · lm_inner / lm_outer (the baked light, JPEG, 4096² = 85 MB of GPU memory decoded): KTX2 UASTC + RDO + zstd — smooth
//     gradients band in ETC1S. skullTexture() in src/07w_skulltown.js reads either (KTX2 by its magic bytes).
// Re-chunks the pack the way tools/pack-apex-js.mjs does (index.js layout + N.js base64 pieces). git keeps the old pack.
//   node tools/apex_ktx2.mjs skulltown|range|thunderdome
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import { chromium } from 'playwright';
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf'; import { ktx2 } from 'ktx2-encoder/gltf-transform'; import { encodeToKTX2 } from 'ktx2-encoder'; import { basisu } from './basisu.mjs';
const map = process.argv[2], dir = path.join('assets/maps', 'apex-' + map, 'pack');
// 1. read the pack: run its scripts against a stand-in APEX_PACK (same code path as the game's loader)
const got = {}; const P = { layout(id, L) { got.id = id; got.L = L; got.buf = Buffer.alloc(L.bytes); }, chunk(id, i, b64) { Buffer.from(b64, 'base64').copy(got.buf, i * got.L.chunk); } };
const ctx = vm.createContext({ APEX_PACK: P });
vm.runInContext(fs.readFileSync(path.join(dir, 'index.js'), 'utf8'), ctx);
for (let i = 0; i < got.L.chunks; i++) vm.runInContext(fs.readFileSync(path.join(dir, i + '.js'), 'utf8'), ctx);
const parts = {}; for (const [k, [o, n]] of Object.entries(got.L.parts)) parts[k] = got.buf.subarray(o, o + n);
// 2. images are decoded by headless Chrome
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage();
const imageDecoder = async (buf) => {
  const r = await page.evaluate(async (s) => {
    const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), bmp = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data; let bin = ''; for (let i = 0; i < d.length; i += 0x8000) bin += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
    return { w: bmp.width, h: bmp.height, data: btoa(bin) };
  }, Buffer.from(buf).toString('base64'));
  return { data: new Uint8Array(Buffer.from(r.data, 'base64')), width: r.w, height: r.h };
};
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule() });
const common = { generateMipmap: true, imageDecoder, isUASTC: false, qualityLevel: 160 };
const glbKTX = async (bytes) => {
  const doc = await io.readBinary(new Uint8Array(bytes));
  await doc.transform(ktx2({ ...common, slots: /normalTexture/, isNormalMap: true, qualityLevel: 255 }));
  await doc.transform(ktx2({ ...common, slots: /baseColorTexture|emissiveTexture/, isSetKTX2SRGBTransferFunc: true }));
  await doc.transform(ktx2({ ...common, isSetKTX2SRGBTransferFunc: false }));
  const left = doc.getRoot().listTextures().filter((t) => t.getMimeType() !== 'image/ktx2').length;
  return { out: Buffer.from(await io.writeBinary(doc)), left };
};
const isKTX2 = (b) => b[0] === 0xab && b[1] === 0x4b && b[2] === 0x54 && b[3] === 0x58;
// (ktx2-encoder's basis 2.5 build refuses more than ~12 Mpix per image: a 4096² lightmap stays JPEG — returns null)
// v68e … so those go through the encoder's own command-line tool (tools/basisu.mjs, no size limit), same settings; null if it is missing
const lmBasisu = async (b, k) => {
  const dir = path.resolve('tools/out/lm'); fs.mkdirSync(dir, { recursive: true });
  const src = `${map}_${k}.jpg`, dst = `${map}_${k}.ktx2`; fs.writeFileSync(path.join(dir, src), b); fs.rmSync(path.join(dir, dst), { force: true });
  try { await basisu(['-uastc', '-uastc_level', '2', '-uastc_rdo_l', '1', '-mipmap', '-srgb', '-ktx2', '-file', src, '-output_file', dst], dir); } catch (e) { console.log('basisu:', e.message); return null; }
  return fs.existsSync(path.join(dir, dst)) ? fs.readFileSync(path.join(dir, dst)) : null;
};
const lmKTX = async (b, k) => { try { return Buffer.from(await encodeToKTX2(new Uint8Array(b), { generateMipmap: true, imageDecoder, isUASTC: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1, isSetKTX2SRGBTransferFunc: true })); } catch (e) { if (/exceed the encoder limit/.test(e.message)) return lmBasisu(b, k); throw e; } };
const out = {}, log = [];
for (const [k, b] of Object.entries(parts)) {
  if ((k === 'glb' || k === 'door') && !b.includes(Buffer.from('image/ktx2'))) { const r = await glbKTX(b); out[k] = r.out; log.push(`${k} ${(b.length / 1e6).toFixed(1)} → ${(r.out.length / 1e6).toFixed(1)} MB (${r.left} images left)`); }
  else if (/^lm_/.test(k) && !isKTX2(b)) { const e = await lmKTX(b, k); if (!e) { out[k] = b; log.push(`${k} kept as JPEG (over the encoder's 12 Mpix limit and no tools/out/basisu)`); continue; } out[k] = e; log.push(`${k} ${(b.length / 1e6).toFixed(1)} → ${(e.length / 1e6).toFixed(1)} MB`); }
  else out[k] = b;
}
await browser.close();
// 3. re-chunk (same layout rules as tools/pack-apex-js.mjs)
let at = 0; const layoutParts = {}, bufs = [];
for (const [k, b] of Object.entries(out)) { layoutParts[k] = [at, b.length]; bufs.push(b); const pad = (8 - (b.length % 8)) % 8; if (pad) bufs.push(Buffer.alloc(pad)); at += b.length + pad; }
const all = Buffer.concat(bufs), CH = got.L.chunk, n = Math.ceil(all.length / CH);
for (const f of fs.readdirSync(dir)) if (/^\d+\.js$/.test(f)) fs.unlinkSync(path.join(dir, f));
fs.writeFileSync(path.join(dir, 'index.js'), `/* ${got.id}: built by tools/pack-apex-js.mjs, textures KTX2 by tools/apex_ktx2.mjs */\nAPEX_PACK.layout(${JSON.stringify(got.id)}, ${JSON.stringify({ bytes: all.length, chunk: CH, chunks: n, parts: layoutParts })});\n`);
for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dir, i + '.js'), `APEX_PACK.chunk(${JSON.stringify(got.id)},${i},"${all.subarray(i * CH, (i + 1) * CH).toString('base64')}");\n`);
console.log(log.join('\n')); console.log(`pack ${(got.L.bytes / 1e6).toFixed(1)} → ${(all.length / 1e6).toFixed(1)} MB in ${n} chunks`); console.log('APEX_KTX2_OK');
