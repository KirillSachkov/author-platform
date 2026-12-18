"""Rehearse a backup on three sequential disposable full stands, using controlled providers."""
import argparse
from datetime import date, datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import shutil
import time
import tempfile

from stand_browser import browser_command

root = Path(__file__).resolve().parents[1]
revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
parser = argparse.ArgumentParser()
parser.add_argument("--browser", action="store_true", help="снять экран отдельной headless-сессией agent-browser")
parser.add_argument("--upgrade-from", help="перед снимком обновить исходный стенд с указанной ревизии")
args = parser.parse_args()
proof = root / ".evidence" / ("stand-" + revision)
proof.mkdir(parents=True, exist_ok=True)
env = {k:v for k,v in os.environ.items() if not k.startswith("STAND_")}

def run(*cmd, cwd=root):
    return subprocess.check_output(cmd, cwd=cwd, env=env, text=True).strip()

def clean(checkout):
    for _ in range(60):
        result = subprocess.run(["./stand", "clean"], cwd=checkout, env=env, text=True, capture_output=True)
        if result.returncode == 0:
            return
        if "Слот занят операцией стенда" not in result.stderr:
            raise RuntimeError(result.stderr)
        time.sleep(1)
    raise RuntimeError(f"Сохранился checkout для ./stand clean: {checkout}")


def rehearse(private):
    bundle = private / "point"
    exchange = private / "fixture.json"
    env["STAND_KINESCOPE_CONFIG_FILE"] = str(private / "video.env")
    env["PLAYBACK_TEST_IDS"] = run("python3", "tests/video-playback-stand.py", "--prepare-profile", private / "video.env")
    env["STAND_BANK_CONFIG_FILE"] = str(private / "bank.env")
    run("python3", "tests/commerce-profile.py", private / "bank.env")
    run("python3", "tests/community-profile.py", private / "bank.env")
    if args.browser:
        env["RECOVERY_BROWSER_PROOF"] = str(proof)
    else:
        env.pop("RECOVERY_BROWSER_PROOF", None)
    source = None
    for phase in ("seed", "restore", "rollback"):
        checkout = private / phase
        run("git", "clone", "-q", "--no-local", root, checkout)
        run("git", "checkout", "-q", "--detach", revision, cwd=checkout)
        if phase == "restore":
            del env["STAND_BANK_CONFIG_FILE"]
        action = ["up"] if phase == "seed" else ["restore", "--bundle", bundle]
        try:
            if phase == "seed" and args.upgrade_from:
                run("git", "checkout", "-q", "--detach", args.upgrade_from, cwd=checkout)
                before = json.loads(run("./stand", "up", cwd=checkout))
                assert before["revision"] == run("git", "rev-parse", args.upgrade_from)
                psql = ["docker", "exec", before["project"] + "-postgres-1", "psql", "-XAtq",
                        "-v", "ON_ERROR_STOP=1", "-U", "platform", "-c"]
                old_id = "00000000-0000-4000-8000-000000000043"
                run(*psql, """INSERT INTO identity.telegram_receipt(bot,update_id,reply)
                           VALUES ('controlled',43,'{"kind":"material"}')""")
                run(*psql, f"""INSERT INTO identity.contact_notification VALUES
                           ('{old_id}','upgrade@example.test',now()+interval '1 day')""")
                old = json.loads(run("./stand", "reconcile", cwd=checkout))
                assert any(r["id"] == old_id for r in old)
                run("git", "checkout", "-q", "--detach", revision, cwd=checkout)
            if phase == "restore":
                # Interrupt the object import after the real transactional pg_restore.
                shim = private / "bin"
                shim.mkdir()
                docker = shutil.which("docker")
                wrapper = shim / "docker"
                wrapper.write_text("#!/bin/sh\n" +
                    'case " $* " in *" tar -C /var/lib/material-objects -xf - "*) touch "$RECOVERY_INTERRUPTED"; exit 43;; esac\n' +
                    'exec "$RECOVERY_REAL_DOCKER" "$@"\n')
                wrapper.chmod(0o700)
                interrupted = subprocess.run(["./stand", *action], cwd=checkout, capture_output=True,
                    env=dict(env, PATH=str(shim) + os.pathsep + env["PATH"], RECOVERY_REAL_DOCKER=docker,
                             RECOVERY_INTERRUPTED=str(private / "import-interrupted")))
                assert interrupted.returncode != 0, "Восстановление прошло без объектов"
                assert (private / "import-interrupted").exists(), interrupted.stderr.decode()[-1500:]
                interrupted_state = json.loads(run("./stand", "status", cwd=checkout))
                assert interrupted_state["owned"] and interrupted_state["health"] != "ready"
                action = ["up"]
            status = json.loads(run("./stand", *action, cwd=checkout))
            assert status["owned"] and status["revision"] == revision
            if phase == "rollback":
                assert status["health"] == "ready"
                run("python3", "tests/backup-journey.py", phase, exchange, cwd=checkout)
                continue
            if phase == "restore":
                redelivery = json.loads(run("./stand", "restore", "--bundle", bundle, cwd=checkout))
                assert redelivery["project"] == status["project"] and redelivery["health"] == "ready"
                assert source and source != status["project"]
                internal = run("docker", "network", "inspect", status["project"]+"_default", "--format", "{{.Internal}}")
                assert internal == "true"
                run("./stand", "stop", cwd=checkout)
                status = json.loads(run("./stand", "up", cwd=checkout))
            if phase == "seed" and args.upgrade_from:
                assert before["project"] == status["project"]
                after = json.loads(run("./stand", "reconcile", cwd=checkout))
                assert any(r["id"] == old_id for r in after)
                assert any(r["id"] == "controlled:43" and r["kind"] == "telegram-reply" for r in after)
                (proof / "upgrade.json").write_text(json.dumps(dict(previous=before["revision"], revision=revision,
                    sameProject=True, before=old, after=after), indent=2))
            run("python3", "tests/backup-journey.py", phase, exchange, cwd=checkout)
            if phase == "seed":
                source = status["project"]
                manifest = json.loads(run("./stand", "backup", "--bundle", bundle, cwd=checkout))
                assert datetime.fromisoformat(manifest["created"]) < datetime.fromisoformat(json.loads(exchange.read_text())["commerceQueue"]["due_at"])
                assert manifest == json.loads(run("python3", "tools/backup.py", bundle, cwd=checkout))
            else:
                # Return from a fresh snapshot so post-switch writes survive.
                bundle = private / "return-point"
                run("./stand", "backup", "--bundle", bundle, cwd=checkout)
                backlog = json.loads((private / "restored-queue.json").read_text())
                assert backlog
                run("python3", "tests/stand-smoke.py", "--evidence", proof, cwd=checkout)
                if args.browser:
                    browser = browser_command("issue43", worktree=root)
                    try:
                        run(*browser, "open", status["url"])
                        snapshot = run(*browser, "snapshot")
                        assert "Получить код" in snapshot and "Войти через Telegram" in snapshot
                        run(*browser, "screenshot", proof / "restored-home.png")
                    finally:
                        run(*browser, "close")
        finally:
            clean(checkout)
    return manifest, backlog, json.loads((private / "bank-replay.json").read_text())

scratch = Path(tempfile.mkdtemp())
try:
    manifest, backlog, bank = rehearse(scratch)
    cutover = json.loads((scratch / "cutover.json").read_text())
    if args.browser:
        observations = cutover["browser"]
        assert [row["phase"] for row in observations] == ["seed", "restore", "rollback"]
        assert [row["draftVersion"] for row in observations] == [2, 3, 4]
        assert [row["buyerCompleted"] for row in observations] == [False, True, True]
        assert all(row["publicationUnchanged"] and
                   row["authorWidths"] == row["buyerWidths"] == [390, 1440] for row in observations)
        assert (proof / "cutover-completion.webm").stat().st_size > 1000
        for row in observations:
            for role in ("author", "buyer"):
                for width in row[role + "Widths"]:
                    image = proof / f"cutover-{row['phase']}-{role}-{width}.png"
                    header = image.read_bytes()[:24]
                    assert header.startswith(b"\x89PNG") and int.from_bytes(header[16:20], "big") == width
except BaseException:
    print(f"Закрытый каталог репетиции сохранён: {scratch}", file=sys.stderr)
    raise
else:
    shutil.rmtree(scratch)

actual = ("В новом проекте после рестарта покупатель вошёл по почте, увидел выданный заказ и открыл урок. "
          "Байты тетради совпали. Управляемый провайдер подтвердил привязку, callback разрешил получить видеофайл. "
          "Сверка показала срок продления до резервирования, чек, операции приватности видео, заявки сообщества, проверку членства и неподтверждённые доставки. При активном автопродлении напоминания подавлены, после отмены видно одно для последней покупки. Бот в ожидании, почтовых отправок нет. "
          "Управляемый банк зарегистрировал одно списание за период. Два повтора обработчика "
          "того же периода после восстановления сохранили один платёж, без новых Init и Charge.")
report = proof / ("recovery.json" if args.browser else "recovery-api.json")
reference = report.relative_to(root / ".evidence")
report.write_text(json.dumps(dict(revision=revision, provider="controlled", actual=actual,
    backup=manifest, reconciliation=backlog, bank=bank, cutover=cutover), ensure_ascii=False, indent=2))


def register(issue, actual, *, channel="automatic"):
    registry = root / f".evidence/feature-checks/{issue}.json"
    registry.parent.mkdir(parents=True, exist_ok=True)
    record = json.loads(registry.read_text()) if registry.exists() else {"evidence":[], "ownerAcceptance":[]}

    record.setdefault("evidence", []).append(dict(revision=revision, result="passed", date=date.today().isoformat(),
                                   provider="controlled", channel=channel, reference=str(reference), actual=actual))
    with tempfile.NamedTemporaryFile(mode="w", dir=registry.parent, delete=False) as temp:
        json.dump(record,temp,ensure_ascii=False,indent=2)
    Path(temp.name).chmod(0o644)
    Path(temp.name).replace(registry)


register(120, "При закрытой продаже курса на трёх синтетических установках сохранились покупка и публикация. "
              "После возврата автор сохранил версию 4. Отметка ученика и все блоки публикации сохранены. Отозванные подключения получили 401. "
              "Проверены API и сеансы кабинета. Рабочая синхронизация, домен и бот не проверялись.")
if not args.browser:
    print(actual + " Для записи результата #43 в реестр проверь воспроизведение с --browser.")
    sys.exit(0)
frame = json.loads((proof / "decoded-frame.json").read_text())
actual += f" Браузер декодировал кадр {frame['width']}×{frame['height']} на {frame['seconds']:.2f} с."
register(43, actual, channel="browser")
register(120, "В браузере на ширинах 390 и 1440 автор увидел версии 2, 3 и 4. "
              "Покупатель видел прежнюю публикацию без черновика. Отметка с новой установки "
              "сохранилась после перезагрузки и возврата.", channel="browser")
print(actual)
