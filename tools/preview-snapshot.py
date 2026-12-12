"""Read-only inventory of one owned HTTPS release. Never emit private content."""
import hashlib
import json
import subprocess
import sys


def read(*args):
    return subprocess.check_output(args, text=True).strip()


def fingerprint(value):
    return hashlib.sha256(value.encode()).hexdigest()


def snapshot(project, mail):
    status = json.loads(read('./stand', 'status'))
    if (not status.get('owned') or status.get('project') != project or status.get('health') != 'ready'
            or status.get('telegramMode') != 'controlled' or status.get('mailMode') != mail
            or status.get('revision') != read('git', 'rev-parse', 'HEAD') or not status.get('manifest')):
        raise SystemExit('Проверь владельца, версию, профили и здоровье выпуска')

    def container(service):
        return project + '-' + service + '-1'

    network = project + '_default'
    if read('docker', 'network', 'inspect', '--format', '{{.Internal}}', network) != 'true':
        raise SystemExit('Нет изоляции сети')
    for service in status['services']:
        if service == 'ingress':
            continue
        nets, ports = json.loads(read('docker', 'inspect', '--format',
            '[{{json .NetworkSettings.Networks}},{{json .HostConfig.PortBindings}}]', container(service)))
        expected = {network}
        if mail == 'external' and service in ('api', 'worker'):
            expected.add(project + '_providers')
        if set(nets) != expected or ports:
            raise SystemExit('Изменилась изоляция ' + service)
    return dict(project=project, revision=status['revision'], health=status['health'],
                worker=status['services']['worker'], isolated=True, **inventory(project))


def inventory(project, stopped=False):
    def container(service):
        return project + '-' + service + '-1'

    volumes = []
    for service, paths in [('postgres', ['/var/lib/postgresql']),
                           ('api', ['/var/lib/material-objects', '/var/lib/scenarios'])]:
        mounts = json.loads(read('docker', 'inspect', '--format', '{{json .Mounts}}', container(service)))
        for path in paths:
            mount, = [m for m in mounts if m['Destination'] == path and m['Type'] == 'volume']
            name = mount['Name']
            if not name.startswith(project + '_'):
                raise SystemExit('Чужой том')
            volumes.append((name, read('docker', 'volume', 'inspect', '--format', '{{.CreatedAt}}', name)))
    drafts = read('docker', 'exec', container('postgres'), 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1',
                  '-U', 'platform', '-c', 'SELECT encode(sha256(convert_to(to_jsonb(d)::text,\'UTF8\')),\'hex\') '
                  'FROM materials_drafts d ORDER BY id')
    api = container('api')
    source = ['docker', 'exec', api]
    if stopped:
        image = read('docker', 'inspect', '--format', '{{.Image}}', api)
        source = ['docker', 'run', '--rm', '--network', 'none', '--read-only',
                  '--volumes-from', api + ':ro', image]
    objects = read(*source, 'bash', '-euo', 'pipefail', '-c',
                   'cd /var/lib/material-objects && find . -type f -print0 | sort -z | xargs -0 -r sha256sum')
    return dict(volumes=fingerprint(json.dumps(volumes)), drafts=fingerprint(drafts), objects=fingerprint(objects))


if __name__ == '__main__':
    print(json.dumps(snapshot(*sys.argv[1:])))
