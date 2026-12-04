"""v68m SF2 map material -> SF2 physical material -> our penetration class (src/04_collision.js PEN / TRI_SURFACES), written into
src/07x_sf2maps.js between // <sf2-phys> and // </sf2-phys>. A material instance without its own PhysMaterial takes its parent's
(looked up across the map packages); names nothing resolves get a guess from the name (lamp / pipe -> metal, decal -> decal...).
  node tools/sf2_matnames.mjs        (the names the maps' glTFs use -> tools/out/sf2_matnames.json)
  python tools/sf2_physmat.py        (the packages: tools/sf2_unlzo.py -> tools/out/sf2/*_dec.upk)
"""
import sys, json, re
sys.path.insert(0, 'tools')
from sf2_props import Pkg

PK = ['Desertcamp', 'Desertcamp_ob', 'tower', 'tower_tw', 'Alcatraz', 'DustCity', 'SFGame', 'Engine']
CLS = {'SFPM_Metal': 'metal', 'SFPM_Metal_penetration': 'metalthin', 'SFPM_Metal_wire': 'wire', 'SFPM_Con': 'concrete', 'SFPM_Wood': 'wood',
       'SFPM_Fabric': 'fabric', 'SFPM_Fabric_Nopenet': 'concrete', 'SFPM_Grass': 'grass', 'SFPM_Plastic': 'plastic', 'SFPM_Glass': 'glass',
       'SFPM_BreakableGlass': 'glass', 'SFPM_Sand': 'sand', 'SFPM_Soil': 'sand', 'SFPM_Paper': 'paper', 'SFPM_Stone': 'stone', 'SFPM_Translucent': 'plastic'}
GUESS = [(r'glassproof', 'glassproof'), (r'decal|bulletmark|volumelight|lensflare|smoke|dust|fire|bugs|ink', 'decal'), (r'glass|window_opacity', 'glass'),
         (r'lamp|light|pipe|metal|satellite|antenna|shelf|steel|iron|wire|tank|can_|car_|humvee', 'metal'), (r'furniture|wood|crate|pallet|plank', 'wood'),
         (r'landscape|terrain|dirt|soil|sand', 'sand'), (r'cliff|rock|stone', 'stone'), (r'grass|leaf|tree|plant|bush|palm', 'grass'), (r'fabric|cloth|curtain|tent', 'fabric')]

mats = {}  # material name -> (PhysMaterial, Parent)
for k in PK:
    try: p = Pkg(f'tools/out/sf2/{k}_dec.upk')
    except Exception as ex: print('skip', k, ex); continue
    for e in p.exports:
        if p.clsname(e) not in ('Material', 'MaterialInstanceConstant', 'MaterialInstanceTimeVarying'): continue
        try: pr = p.props(e)
        except Exception: continue
        ph = next((v for n, i, t, v in pr if n == 'PhysMaterial'), None); par = next((v for n, i, t, v in pr if n == 'Parent'), None)
        if e['name'] not in mats or (ph and not mats[e['name']][0]): mats[e['name']] = (ph, par)

def res(n, d=0):
    if d > 8 or n not in mats: return None
    ph, par = mats[n]
    return ph or (res(par, d + 1) if par else None)

names = json.load(open('tools/out/sf2_matnames.json'))
out, stat = {}, {}
for m, by in names.items():
    for nm, t in by.items():
        if not nm or nm in out: continue
        ph = next((res(c) for c in (nm, re.sub(r'_\d+$', '', nm), re.sub(r'(_Fallback|_SM2P)$', '', nm)) if res(c)), None)
        c = CLS.get(ph) if ph else next((g for rx, g in GUESS if re.search(rx, nm, re.I)), 'concrete')
        out[nm] = c or 'concrete'; stat[out[nm]] = stat.get(out[nm], 0) + t
by = {}
for nm, c in sorted(out.items()):
    if c != 'concrete': by.setdefault(c, []).append(nm)  # (concrete: the default, not listed)
body = '\n'.join(f"  {c}: '{' '.join(v)}'," for c, v in sorted(by.items()))
block = ('// <sf2-phys> tools/sf2_physmat.py: material name → penetration class (04_collision PEN); anything not listed is concrete\n'
         f'const SF2_PHYS_SRC = {{\n{body}\n}};\n// </sf2-phys>')
p = 'src/07x_sf2maps.js'; s = open(p, encoding='utf-8').read()
s = re.sub(r'// <sf2-phys>.*?// </sf2-phys>', lambda _: block, s, flags=re.S) if '// <sf2-phys>' in s else s.replace('\nfunction sf2TriMap(def) {', '\n' + block + '\n\nfunction sf2TriMap(def) {', 1)
open(p, 'w', encoding='utf-8').write(s)
print('classes by placed triangles:', {k: v for k, v in sorted(stat.items(), key=lambda x: -x[1])}, '|', len(out), 'names,', sum(map(len, by.values())), 'listed')
