import { DRACOLoader, GLTFLoader, KTX2Loader } from './01_core.js';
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

export { apexGLTF, apexPack, setKTX2Renderer, sharedRenderer, ktx2Texture };
