"""Make a PDF of every signed cued-test consent form.

    python signed_forms.py        -> study/signed_forms/cued_C01_consent.pdf ...

The form text is read from web/cued.html, so it matches what people saw.
The PDFs hold names: they stay under study/, which is not committed.
"""
import csv
import html
import io
import re
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

import fetch_study_data as study

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "study" / "signed_forms"
URL = "https://focus-guard-study.vercel.app/api/cued?people=1"
CHROME = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")


def terms() -> str:
    page = (ROOT / "web" / "cued.html").read_text(encoding="utf-8")
    return re.search(r'<div class="terms">(.*?)</div>', page, re.S).group(1)


def form(person: dict, body: str) -> str:
    e = {k: html.escape((v or "").lstrip("'")) for k, v in person.items()}
    minor = e["adult"] == "false"
    lines = [
        f"<p><b>Participant</b> ({'under 18, assent' if minor else '18 or older, consent'}): "
        "I read this and agree to take part.</p>",
        f"<p>Signed by typing: <b>{e['name']}</b></p>",
    ]
    if minor:
        lines += [
            "<p><b>Parent or guardian:</b> I am the parent or guardian and I give permission.</p>",
            f"<p>Signed by typing: <b>{e['parent_name']}</b></p>",
        ]
    return (
        "<!doctype html><meta charset='utf-8'><style>body{font:12pt/1.5 Georgia,serif;margin:40px}</style>"
        f"<h2>Consent form: FocusGuard cued test</h2>{body}<hr>{''.join(lines)}"
        f"<p>Participant code: {e['code']}<br>Signed on screen: {e['signed_at']} (UTC)<br>"
        f"Form version: {e['version']}</p>"
    )


def main() -> int:
    request = urllib.request.Request(
        URL, headers={"Authorization": f"Bearer {study.read_token(study.ENV_FILE)}"})
    with urllib.request.urlopen(request, timeout=60) as response:
        people = list(csv.DictReader(io.StringIO(response.read().decode("utf-8"))))
    # Only the current wording can be reproduced from the page.
    current = re.search(r'const FORM = "([^"]+)"',
                        (ROOT / "web" / "api" / "cued.js").read_text(encoding="utf-8")).group(1)
    signed = [p for p in people if p.get("consent") == "screen" and p["version"] == current]
    for p in people:
        if p.get("consent") == "screen" and p["version"] != current:
            print(f"{p['code']} signed older wording ({p['version']}); no PDF made. It is in git history.")
    if not signed:
        print("No signed forms yet.")
        return 0

    OUT.mkdir(parents=True, exist_ok=True)
    body = terms()
    with tempfile.TemporaryDirectory() as tmp:
        for person in signed:
            page = Path(tmp) / f"{person['code']}.html"
            page.write_text(form(person, body), encoding="utf-8")
            pdf = OUT / f"cued_{person['code']}_consent.pdf"
            subprocess.run(
                [str(CHROME), "--headless", "--disable-gpu", f"--user-data-dir={Path(tmp) / 'profile'}",
                 "--no-pdf-header-footer", f"--print-to-pdf={pdf}", page.as_uri()],
                check=True, capture_output=True, timeout=120)
            print(pdf)
    return 0


if __name__ == "__main__":
    sys.exit(main())
