import { DRACOLoader, GLTFLoader, KTX2Loader, THREE } from './01_core.js';
// Both Apex maps ship as script chunks (tools/pack-apex-js.mjs): a double-clicked index.html (file://) blocks fetch, not
// <script>. pack/index.js gives the bundle layout, each chunk decodes straight into one buffer, the parts come back as ArrayBuffers.
const APEX_PACK = window.APEX_PACK = {
  maps: {},
  layout(id, L) { this.maps[id] = Object.assign(L, { buf: new Uint8Array(L.bytes), got: 0 }); },
  chunk(id, i, b64) {
    const L = this.maps[id], at = i * L.chunk;
    if (Uint8Array.fromBase64) L.buf.set(Uint8Array.fromBase64(b64), at);
    else { const s = atob(b64); for (let j = 0; j < s.length; j++) L.buf[at + j] = s.charCodeAt(j); }
    L.got++;
  },
};
const apexScript = (src) => new Promise((res, rej) => {
  const s = document.createElement('script'); s.src = src; s.async = true;
  s.onload = () => { s.remove(); res(); }; s.onerror = () => { s.remove(); rej(new Error('Apex map data missing: ' + src)); };
  document.head.appendChild(s);
});
async function apexPack(id, dir) {
  await apexScript(dir + 'pack/index.js');
  const L = APEX_PACK.maps[id];
  await Promise.all(Array.from({ length: L.chunks }, (_, i) => apexScript(dir + 'pack/' + i + '.js')));
  delete APEX_PACK.maps[id];
  if (L.got !== L.chunks) throw new Error('Apex map data incomplete: ' + id);
  const parts = {}; for (const [k, [o, n]] of Object.entries(L.parts)) parts[k] = L.buf.buffer.slice(o, o + n);
  return parts;
}
// the packed GLBs carry Draco geometry; the decoder comes from the same three.js CDN as the other Blender maps
// v68a KTX2 (Basis) textures, tools/sf2_ktx2.mjs: transcoded in workers to whatever the GPU keeps compressed (BC7 / BC1-3 on
// desktops, ETC / ASTC on phones). One loader for the page (its workers stay warm); it needs the renderer to know the formats.
let ktx2R = null, ktx2L = null;
const setKTX2Renderer = (r) => { ktx2R = r; }, sharedRenderer = () => ktx2R; // (v68n also the SF2 atlas build, 07x)
function ktx2Loader() {
  if (!ktx2L && ktx2R) ktx2L = new KTX2Loader().setTranscoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/basis/').detectSupport(ktx2R);
  return ktx2L;
}
// v68b a lone KTX2 image (the Apex lightmaps, tools/apex_ktx2.mjs) → CompressedTexture; null if not KTX2 or no loader yet
const isKTX2 = (buf) => { const b = new Uint8Array(buf, 0, 4); return b[0] === 0xab && b[1] === 0x4b && b[2] === 0x54 && b[3] === 0x58; };
function ktx2Texture(buf) { const K = isKTX2(buf) && ktx2Loader(); return K ? new Promise((res, rej) => K.parse(buf, res, rej)) : Promise.resolve(null); }
async function apexGLTF(buf) {
  const L = new GLTFLoader(), D = new DRACOLoader();
  D.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/'); L.setDRACOLoader(D);
  const K = ktx2Loader(); if (K) L.setKTX2Loader(K);
  try { return await L.parseAsync(buf, ''); } finally { D.dispose(); }
}

// v68o the texture arrays of the detailed maps' atlases (SF2 07x since v68n, Apex 07w): KTX2 colour maps (BC7 on a desktop) of one
// size, format, colour space and mip count stacked as the layers of one CompressedArrayTexture — still compressed, their own mipmaps,
// a tiling uv still tiles — each array at most 96 MB (D3D11 promises 128 MB a resource on any GPU). Uploaded at once, then its JS copy
// is dropped (the sources keep theirs).
const TEX_ARR_BYTES = 96e6;
function texArrayOk(t) {
  return !!t && t.isCompressedTexture && !t.isCompressedArrayTexture && !!t.mipmaps && t.mipmaps.length > 0 && t.mipmaps.every((q) => q && q.data && q.data.byteLength) && (t.channel || 0) === 0
    && t.wrapS === THREE.RepeatWrapping && t.wrapT === THREE.RepeatWrapping && !t.offset.x && !t.offset.y && t.repeat.x === 1 && t.repeat.y === 1 && !t.rotation;
}
// texs: textures that passed texArrayOk → { layer: texture uuid → { chunk, layer }, arrs } (one whose mip sizes differ from its chunk's: left out)
function texArrays(R, texs) {
  const gl = R.getContext(), maxL = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), layer = new Map(), chunks = [], open = new Map();
  for (const t of texs) {
    if (layer.has(t.uuid)) continue;
    const mm = t.mipmaps, bytes = mm.reduce((a, q) => a + q.data.byteLength, 0), k = [mm[0].width, mm[0].height, t.format, t.type, t.colorSpace, mm.length, t.anisotropy, t.minFilter, t.magFilter].join('|'); // (filtering too: the look of each map kept)
    let ch = open.get(k);
    if (ch && ch.tex[0].mipmaps.some((q, i) => q.data.byteLength !== mm[i].data.byteLength)) continue;
    if (!ch || ch.bytes + bytes > TEX_ARR_BYTES || ch.tex.length >= maxL) { ch = { i: chunks.length, tex: [], bytes: 0 }; chunks.push(ch); open.set(k, ch); }
    layer.set(t.uuid, { chunk: ch.i, layer: ch.tex.length }); ch.tex.push(t); ch.bytes += bytes;
  }
  const arrs = chunks.map((ch) => {
    const t0 = ch.tex[0], n = ch.tex.length;
    const mips = t0.mipmaps.map((q, i) => { const L = q.data.byteLength, d = new Uint8Array(L * n); ch.tex.forEach((t, j) => { const s = t.mipmaps[i].data; d.set(new Uint8Array(s.buffer, s.byteOffset, L), j * L); }); return { data: d, width: q.width, height: q.height }; });
    const a = new THREE.CompressedArrayTexture(mips, mips[0].width, mips[0].height, n, t0.format, t0.type);
    a.colorSpace = t0.colorSpace; a.wrapS = a.wrapT = THREE.RepeatWrapping; a.minFilter = t0.minFilter; a.magFilter = t0.magFilter; a.anisotropy = t0.anisotropy; a.generateMipmaps = false; a.needsUpdate = true;
    R.initTexture(a); for (const q of a.mipmaps) q.data = null; return a; // (on the GPU now: its JS copy dropped — nothing uploads it again)
  });
  return { layer, arrs };
}

export { apexGLTF, apexPack, setKTX2Renderer, sharedRenderer, ktx2Texture, texArrayOk, texArrays };
