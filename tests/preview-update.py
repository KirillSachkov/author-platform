"""Exercise the preview operator command with a controlled deployment target."""
import json
from pathlib import Path
import subprocess
import tempfile

old, new = '1' * 40, '2' * 40
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    adapter = root / 'target'
    adapter.write_text("""#!/usr/bin/env python3
import json,sys,pathlib
root=pathlib.Path(__file__).parent
action=sys.argv[1]
with (root/'calls').open('a') as log: print(action,file=log)
print((root/action).read_text())
""")
    adapter.chmod(0o700)
    def respond(action, **value):
        (root/action).write_text(json.dumps(value))
    def update():
        (root/'calls').write_text('')
        result = subprocess.run(['python3','tools/preview-update.py',str(adapter)], capture_output=True,text=True)
        return result, (root/'calls').read_text().splitlines()
    respond('candidate', revision=new, checked=new, accepted=True, bundleId='a'*64)
    respond('inspect', revision=old, project='ap-'+'3'*16, health='ready', worker='healthy',
            isolated=True, drafts='b'*64, objects='c'*64, volumes='d'*64, origin=old)
    respond('prepare', revision=old, verified=False)
    result, calls=update()
    assert result.returncode and 'копи' in result.stderr and 'activate' not in calls, (result.stderr,calls)
    before=json.loads((root/'inspect').read_text())
    respond('prepare', revision=old, verified=True, snapshot=before)
    after=dict(before, revision=new, origin=new)
    respond('activate', revision=new)
    respond('verify', **dict(after, worker='unhealthy'))
    result,calls=update()
    assert result.returncode and 'worker' in result.stderr and calls[-1]=='verify', (result.stderr,calls)
    respond('inspect', **after)
    for field in ('drafts','objects','volumes'):
        respond('verify', **dict(after, **{field:'0'*64}))
        result,calls=update()
        assert result.returncode and field in result.stderr, result
    respond('verify', **after)
    result,calls=update()
    assert result.returncode==0 and calls==['verify'], result
    respond('inspect', **after)
    result,calls=update()
    assert result.returncode==0 and calls==['candidate','inspect'], result
    respond('candidate', revision=new, checked=old, accepted=True, bundleId='a'*64)
    result,calls=update()
    assert result.returncode and calls==['candidate']
