"""Create a dedicated local bank profile for the controlled PostgreSQL check."""
from pathlib import Path
import os
import secrets
import sys

with os.fdopen(os.open(Path(sys.argv[1]), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
    f.write("CLUB_SALES_AUTHORIZED=1\nTBANK_TERMINAL=synthetic36\nTBANK_URL=http://api:9866/v2\nTEST_BANK_URL=http://api:9866/test\n"
            "TBANK_RECEIPT_TAXATION=usn_income\nTBANK_RECEIPT_TAX=none\n")
    if "--prodamus-review" in sys.argv[2:]:
        f.write("PRODAMUS_DOMAIN=synthetic.payform.ru\nPRODAMUS_SYS=stand\nBANK_DISABLED_METHODS=prodamus\n"
                "PRODAMUS_SECRET=" + secrets.token_hex(32) + "\n")
    for key in ("TBANK_PASSWORD", "TEST_BANK_SECRET"):
        f.write(key + "=" + secrets.token_hex(32) + "\n")
