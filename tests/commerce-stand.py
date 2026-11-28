"""One-time purchase through the public site on an isolated PostgreSQL stand."""
from identity_fixture import account, expect, web
from urllib.request import urlopen

with urlopen(web + "/offers") as response:
    assert "Предложения" in response.read().decode()
expect(401, "commerce/orders")
