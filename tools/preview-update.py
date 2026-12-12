"""One reconciliation of the protected preview. The private adapter owns credentials and transport."""
import fcntl
import json
from pathlib import Path
import re
import subprocess
import sys


FINGERPRINTS = ('drafts', 'objects', 'volumes')


def revision_id(value):
    return isinstance(value, str) and re.fullmatch('[a-f0-9]{40}', value)


def require(condition, reason):
    if not condition:
        raise SystemExit(reason)


def update(adapter):
    def call(action, *args):
        reply = subprocess.check_output([adapter, action, *args], text=True)
        return json.loads(reply)

    def validate(status, expected):
        require(status['worker'] == 'healthy', 'Недоступен worker')
        require(revision_id(expected) and status['revision'] == status['origin'] == expected and status['health'] == 'ready'
                and status['isolated'] is True and re.fullmatch('ap-[a-f0-9]{16}', status['project']),
                'Проверь изоляцию, HTTPS и версию стенда')
        for field in FINGERPRINTS:
            require(re.fullmatch('[a-f0-9]{64}', status[field]), 'Нет отпечатка ' + field)

    pending = adapter.with_name(adapter.name + '.pending')
    if pending.exists():
        record = json.loads(pending.read_text())
        before, revision = record['before'], record['revision']
        validate(before, before['revision'])
        require(revision_id(revision), 'Неверная версия в журнале')
    else:
        candidate = call('candidate')
        revision, bundle = candidate['revision'], candidate['bundleId']
        require(revision_id(revision) and re.fullmatch('[a-f0-9]{64}', bundle)
                and candidate['checked'] == revision and candidate['accepted'] is True,
                'Нет принятой сборки с успешными проверками')
        before = call('inspect')
        validate(before, before['revision'])
        if before['revision'] == revision:
            print(json.dumps(dict(revision=revision, result='current')))
            return
        point = call('prepare', before['revision'], revision, bundle)
        require(point['revision'] == before['revision'] and point['verified'] is True,
                'Нет проверенной копии текущего выпуска')

        require(point['snapshot'] == before == call('inspect'), 'Данные изменились во время копирования')
        require(candidate == call('candidate'), 'Принятая сборка изменилась')
        # The target holds the write barrier until it receives permission over this pipe.
        with subprocess.Popen([adapter, 'freeze', before['revision'], revision, bundle],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as target:
            frozen = json.loads(target.stdout.readline())
            if any(frozen[key] != before[key] for key in ('revision', 'project', *FINGERPRINTS)):
                target.communicate('resume\n')
                raise SystemExit('Данные изменились перед установкой')
            with pending.open('x') as journal:
                json.dump(dict(before=before, revision=revision), journal)
            response, _ = target.communicate('activate\n')
            require(target.returncode == 0, 'Установка прервана')
            receipt = json.loads(response)
        require(receipt['revision'] == revision, 'Установлена другая сборка')

    after = call('verify')
    validate(after, revision)
    for field in ("project", *FINGERPRINTS):
        require(after[field] == before[field], "Изменилось значение " + field)
    pending.unlink()
    print(json.dumps(dict(revision=revision, result='updated')))


if __name__ == '__main__':
    target = Path(sys.argv[1]).resolve(strict=True)
    with target.open() as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        update(target)
