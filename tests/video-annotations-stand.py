"""Chapters and captions from the author's editor to a learner's player, in a real browser."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

from cabinet_fixture import account, expect, output, revision, sql, status, web
from materials_fixture import READY_VIDEO

_, author = account("author@example.test")
output("docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js",
       "grant", data="author@example.test")


def material(action, **fields):
    return expect(200, "materials", dict(action=action, **fields), author)[1]


lesson = material("create", title="Разметка двух учебных записей")["id"]
for title in ("Первое наблюдение", "Второе наблюдение"):
    material("append", materialId=lesson, body=dict(kind="video", text=title))
# The provider's answer: both blocks hold the same ready recording as the author's local file.
sql(READY_VIDEO, id=lesson, project="00000000-0000-4000-8000-000000000034", seconds=5)
movie = Path("tests/fixtures/chapters.webm").read_bytes()
sql("UPDATE materials_video_uploads SET fingerprint=:'hash',bytes=:'size' WHERE material=:'id'", id=lesson,
    hash=hashlib.sha256(hashlib.sha256(movie).digest()).hexdigest(), size=str(len(movie)))
with tempfile.NamedTemporaryFile("w", suffix=".json") as fixture:
    json.dump(dict(author=author, lesson=lesson), fixture)
    fixture.flush()
    subprocess.run(["node", "tests/video-annotations.browser.mjs", "--app", web, "--fixture", fixture.name,
                    "--out", os.path.join(".evidence", "stand-" + revision, "video-annotations")], check=True)
print("PASS: chapters and captions are edited, published, sought and switched off")
