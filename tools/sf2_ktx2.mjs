// v68a GPU texture compression for a map pack (user 12-02 1A): every PNG / JPEG / WebP inside the pack's GLB becomes KTX2
// (Basis Universal), which the GPU keeps compressed — about 1/4–1/8 of the memory of the decoded RGBA image.
//   colour (baseColor, emissive): ETC1S, sRGB · normal maps: UASTC + zstd (ETC1S smears normals) · the rest: ETC1S linear
// The images are decoded by headless Chrome (no native image library needed); the encoder is ktx2-encoder (basis WASM).
//   node tools/sf2_ktx2.mjs assets/maps/sf2-desertcamp [--out map_ktx2.js]   (default: rewrites map.js in place — git keeps the old one)
import fs from 'node:fs'; import path from 'node:path'; import { chromium } from 'playwright';
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf'; import { ktx2 } from 'ktx2-encoder/gltf-transform';
const dir = process.argv[2], oi = process.argv.indexOf('--out'), out = path.join(dir, oi > 0 ? process.argv[oi + 1] : 'map.js');
const src = fs.readFileSync(path.join(dir, 'map.js'), 'utf8'), k = src.lastIndexOf("glb: '");
if (k < 0) throw new Error('no glb in ' + dir);
const head = src.slice(0, k), b64 = src.slice(k + 6, src.lastIndexOf("'"));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule() });
const doc = await io.readBinary(Buffer.from(b64, 'base64'));
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage();
const imageDecoder = async (buf) => {
  const r = await page.evaluate(async (s) => {
    const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), bmp = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { colorSpace: 'srgb' }); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data; let bin = ''; for (let i = 0; i < d.length; i += 0x8000) bin += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
    return { w: bmp.width, h: bmp.height, data: btoa(bin) };
  }, Buffer.from(buf).toString('base64'));
  return { data: new Uint8Array(Buffer.from(r.data, 'base64')), width: r.w, height: r.h };
};
const before = doc.getRoot().listTextures().reduce((a, t) => a + (t.getImage() ? t.getImage().byteLength : 0), 0);
const common = { generateMipmap: true, imageDecoder };
// normal maps: UASTC (+ RDO, which trades a little error for much better zstd packing) or, NORMAL=etc1s, ETC1S like the rest
const NQ = process.env.NORMAL || 'uastc', RDO = +(process.env.RDO || 2), CQ = +(process.env.CQ || 160);
await doc.transform(ktx2(NQ === 'etc1s' ? { ...common, slots: /normalTexture/, isUASTC: false, isNormalMap: true, qualityLevel: 255 }
  : { ...common, slots: /normalTexture/, isUASTC: true, isNormalMap: true, needSupercompression: true, enableRDO: RDO > 0, rdoQualityLevel: RDO }));
await doc.transform(ktx2({ ...common, slots: /baseColorTexture|emissiveTexture/, isUASTC: false, qualityLevel: CQ, isSetKTX2SRGBTransferFunc: true }));
await doc.transform(ktx2({ ...common, isUASTC: false, qualityLevel: CQ, isSetKTX2SRGBTransferFunc: false })); // whatever is left (roughness, occlusion …)
await browser.close();
const T = doc.getRoot().listTextures(), left = T.filter((t) => t.getMimeType() !== 'image/ktx2').length;
const after = T.reduce((a, t) => a + (t.getImage() ? t.getImage().byteLength : 0), 0);
const glb = await io.writeBinary(doc);
fs.writeFileSync(out, head + "glb: '" + Buffer.from(glb).toString('base64') + "' };\n");
console.log(`${T.length} textures (${left} not KTX2) · images in file ${(before / 1048576).toFixed(1)} → ${(after / 1048576).toFixed(1)} MB · ${path.basename(out)} ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
console.log('KTX2_OK');
