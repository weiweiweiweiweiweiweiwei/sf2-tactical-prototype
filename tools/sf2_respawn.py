"""v68p SF2's random respawn points per map (SFGamePlayerStart_TDM: bOnlyUseToRespawn, EnemyRadiusForRespawn), in the order
tools/sf2_map_build.mjs writes the map's meta.starts (the TDM starts, export order). One digit per start: 0 a team base start
(first spawn only), 1 a respawn point (EnemyRadiusForRespawn 600 uu = 15.2 m, SF2's default), 2 a respawn point with its own radius
(Desert Camp: 1000 uu = 25.4 m). A map without respawn points respawns at its bases (SF2: Cannon).
  python tools/sf2_respawn.py Desertcamp tower   → prints   id: 'digits'  and the positions of the first starts (to check the order)"""
import sys
sys.path.insert(0, 'tools')
from sf2_props import Pkg
for name in sys.argv[1:]:
    p = Pkg(f'tools/out/sf2/{name}_dec.upk'); rows = []
    for e in p.exports:
        c = p.clsname(e)
        if not ('PlayerStart' in c and c.endswith('PlayerStart_TDM')): continue
        pr = {n: v for n, i, t, v in p.props(e)}
        if pr.get('Location') is None: continue
        only, er = bool(pr.get('bOnlyUseToRespawn', False)), pr.get('EnemyRadiusForRespawn')
        rows.append(('0' if not only else '2' if er else '1', er, pr.get('Location')))
    radii = sorted({r[1] for r in rows if r[1]})
    print(f"sf2_{name.lower()}: '{''.join(r[0] for r in rows)}'  n={len(rows)} own radii (uu)={radii}")
    for r in rows[:3]: print('   ', r[0], [round(v / 100, 2) for v in r[2]])
