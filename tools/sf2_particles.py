"""SF2 (UE3) particle systems: what an effect is made of — emitters, LOD levels, peak particle counts, materials, spawn
bursts, lifetimes, sizes. For comparing SF2's grenade / smoke / flash / muzzle effects with ours (v68j, user 12-03).
  python -I tools/sf2_particles.py [--pkg weapon_effect] Grenade_Explosion Grenade_Smoke_01 …   (no names: list the systems)
"""
import sys, os, struct
sys.path.insert(0, os.path.dirname(__file__))
from sf2_props import Pkg, PKG_DIR

KEEP = {'Material', 'ScreenAlignment', 'SubImages_Horizontal', 'SubImages_Vertical', 'bUseMaxDrawCount', 'MaxDrawCount', 'EmitterDuration',
        'EmitterLoops', 'bUseLocalSpace', 'SortMode', 'InterpolationMethod', 'bKillOnDeactivate', 'bKillOnCompleted', 'EmitterDelay'}


def dist(v):
    """A cooked RawDistributionFloat / Vector: its LookupTable [min, max, …] or the struct as read."""
    if isinstance(v, dict) and 'LookupTable' in v:
        t = v['LookupTable']; f = t.get('f') if isinstance(t, dict) else None
        if f: return [round(x, 3) for x in f[:10]] + (['…'] if len(f) > 10 else [])
    return v


def main():
    args = sys.argv[1:]; pkg = 'weapon_effect'; brief = '--brief' in args
    if brief: args.remove('--brief')
    if '--pkg' in args: i = args.index('--pkg'); pkg = args[i + 1]; del args[i:i + 2]
    p = Pkg(pkg if pkg.endswith('.upk') else PKG_DIR + pkg + '.upk')
    ex = p.exports
    if not args:
        print(' '.join(e['name'] for e in ex if p.clsname(e) == 'ParticleSystem')); return
    def props(idx): e = ex[idx - 1]; return e, {(n if not i else f'{n}[{i}]'): v for n, i, t, v in p.props(e)}
    def within(k, top):  # export k (1-based) sits somewhere under export top
        seen = 0
        while k > 0 and seen < 16:
            if k == top: return True
            k = ex[k - 1]['outer']; seen += 1
        return False
    def inside(name, top): return next((k + 1 for k, x in enumerate(ex) if x['name'] == name and within(k + 1, top)), None)
    for e0 in ex:
        if p.clsname(e0) != 'ParticleSystem' or e0['name'] not in args: continue
        psi = ex.index(e0) + 1; _, ps = props(psi)
        print(f"== {e0['name']}  " + '  '.join(f'{k}={v}' for k, v in ps.items() if k not in ('Emitters', 'ThumbnailImage', 'CurveEdSetup')))
        ems = ps.get('Emitters'); ems = ems.get('i', []) if isinstance(ems, dict) else []
        for ei in ems:
            if ei <= 0: continue
            ee, em = props(ei)
            lods = em.get('LODLevels'); lods = lods.get('i', []) if isinstance(lods, dict) else []
            print(f"  -- emitter {em.get('EmitterName', ee['name'])} ({p.clsname(ee)}) LODs {len(lods)}" + (f" InitialAllocationCount={em['InitialAllocationCount']}" if 'InitialAllocationCount' in em else ''))
            if brief:
                row = []
                for li, lo in enumerate(lods[:3]):
                    if lo <= 0: continue
                    _, lv = props(lo); info = {'peak': lv.get('PeakActiveParticles', '?'), 'on': lv.get('bEnabled', True)}
                    for key in ('RequiredModule', 'SpawnModule'):
                        k = inside(lv.get(key), psi) if isinstance(lv.get(key), str) else None
                        if not k: continue
                        _, mp = props(k)
                        if key == 'RequiredModule' and li == 0:
                            info0 = {k2: mp[k2] for k2 in ('Material', 'SubImages_Horizontal', 'SubImages_Vertical', 'MaxDrawCount', 'EmitterDuration', 'EmitterLoops', 'ScreenAlignment') if k2 in mp}
                            row.append(info0)
                        if key == 'SpawnModule':
                            r = dist(mp.get('Rate')); b = mp.get('BurstList')
                            info['rate'] = r[1] if isinstance(r, list) and len(r) > 1 else r
                            info['burst'] = sum(x.get('Count', 0) for x in b) if isinstance(b, list) else 0
                    ml = lv.get('Modules'); ml = ml.get('i', []) if isinstance(ml, dict) else []
                    if li == 0:
                        for m in ml:
                            if m <= 0: continue
                            me, mp = props(m); cls = p.clsname(me).replace('ParticleModule', '')
                            if cls == 'Lifetime': info['life'] = dist(mp.get('Lifetime'))[:2] if isinstance(dist(mp.get('Lifetime')), list) else '?'
                            if cls == 'Size': v = dist(mp.get('StartSize')); info['size'] = [x for x in v if isinstance(x, float)][:2] if isinstance(v, list) else '?'
                            if cls.startswith('TypeData'): info['type'] = cls
                    row.append(info)
                print('     ' + ' | '.join(str(x) for x in row))
                continue
            for li, lo in enumerate(lods[:3]):
                if lo <= 0: continue
                _, lv = props(lo)
                head = f"     LOD{li} enabled={lv.get('bEnabled', '?')} peak={lv.get('PeakActiveParticles', '?')}"
                mods = []
                for key in ('RequiredModule', 'SpawnModule'):
                    idx = inside(lv.get(key), psi) if isinstance(lv.get(key), str) else None
                    if idx: mods.append((key, idx))
                ml = lv.get('Modules'); ml = ml.get('i', []) if isinstance(ml, dict) else []
                mods += [(None, m) for m in ml if m > 0]
                print(head)
                for key, mi in mods:
                    me, mp = props(mi); cls = p.clsname(me).replace('ParticleModule', '')
                    if cls == 'Required': s = {k: v for k, v in mp.items() if k in KEEP}
                    elif cls == 'Spawn': s = {k: dist(v) for k, v in mp.items() if k in ('Rate', 'RateScale', 'BurstList', 'BurstScale')}
                    elif cls in ('Lifetime', 'Size', 'SizeMultiplyLife', 'SubUV', 'Velocity', 'ColorOverLife', 'TypeDataMesh', 'Collision'):
                        s = {k: dist(v) for k, v in mp.items() if k not in ('LODValidity', 'bSpawnModule', 'bUpdateModule', 'bCurvesAsColor', 'ModuleEditorColor', 'bSupported3DDrawMode', 'bEnabled')}
                    else: s = '…'
                    print(f"       {cls}: {s}")


if __name__ == '__main__':
    main()
