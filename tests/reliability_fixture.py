import json
from reliability import telegram


def controlled_telegram(messages):
    class ControlledTelegram:
        status = 200

        def request(self, method, path, body, headers):
            assert path.startswith("/bot112:") and path.endswith("/sendMessage")
            payload = json.loads(body)
            assert payload["chat_id"] == 431
            messages.append(payload["text"])

        def getresponse(self):
            return self

        def read(self, limit):
            return b'{"ok":true,"result":{"chat":{"id":431},"message_id":112}}'

        def close(self):
            pass

    return telegram("112:" + "t" * 35, 431, 43, ControlledTelegram)
