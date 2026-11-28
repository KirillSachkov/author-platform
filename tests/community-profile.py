"""Add the synthetic Telegram targets to an isolated controlled bank environment."""
from pathlib import Path
import json
import sys

def targets():
    return [dict(id=f"00000000-0000-4000-8000-0000000000{38+i}", chat=f"-100380{i}",
                 title=name, kind=kind, scope=scope)
            for i, (name, kind, scope) in enumerate([
                ("Новости курса", "channel", "course"), ("Практикум", "group", "course"),
                ("Клубная группа", "group", "club")])]

if __name__ == "__main__":
    path=Path(sys.argv[1])
    assert "TEST_BANK_URL=http://api:9866/test" in path.read_text()
    configured = targets()
    if "--club-alias" in sys.argv[2:]:
        configured.append({**configured[-1], "scope": "course", "id": "00000000-0000-4000-8000-000000000041"})
    with path.open("a") as file:
        file.write("COMMUNITY_SETTINGS='"+json.dumps({"targets":configured,"introductions":{"club":{"text":"Добро пожаловать в клуб!"}}}, ensure_ascii=False)+"'\n")
