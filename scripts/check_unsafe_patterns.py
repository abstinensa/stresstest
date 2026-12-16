"""Fail the build when unsafe patterns or unpinned dependencies come back.

This file names the patterns it searches for, so its own source is not scanned.
"""

import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SELF = Path(__file__).resolve()
VENDOR_DIR = ROOT / "static" / "vendor"

CONTENT_RULES = [
    (
        "inner" "HTML",
        "assigns HTML from a string. Text from Brønnøysund or from an error can run as a script. Use textContent or document.createElement.",
    ),
    (
        "outer" "HTML",
        "assigns HTML from a string. Use textContent or document.createElement.",
    ),
    (
        "insertAdjacent" "HTML",
        "parses a string as HTML. Use textContent or document.createElement.",
    ),
    (
        "document" ".write",
        "injects markup into the page. Use textContent or document.createElement.",
    ),
    (
        "eval" "(",
        "executes a string as code. Call a function directly.",
    ),
    (
        "new " "Function",
        "executes a string as code. Call a function directly.",
    ),
    (
        "javascript" ":",
        "is a URL that runs a script. Use a normal path or a function.",
    ),
]

PYTHON_RULES = [
    (
        "eval" "(",
        "executes a string as code. Call a function directly.",
    ),
    (
        "exec" "(",
        "executes a string as code. Call a function directly.",
    ),
    (
        "shell" "=True",
        "passes a command through the shell. Pass an argument list and leave the shell off.",
    ),
    (
        "os" ".system" "(",
        "runs a shell command. Pass an argument list to a process API and leave the shell off.",
    ),
    (
        "pickle" ".loads" "(",
        "can execute the data it reads. Read JSON instead.",
    ),
    (
        "yaml" ".load" "(",
        "can construct arbitrary objects. Use yaml.safe_load.",
    ),
]

SECRET_RULES = [
    (
        "private key",
        re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----"),
    ),
    ("cloud access key", re.compile(r"AKIA[0-9A-Z]{16}")),
    ("GitHub token", re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}")),
    ("GitHub fine-grained token", re.compile(r"github_pat_[A-Za-z0-9_]{20,}")),
    ("Slack token", re.compile(r"xox[baprs]-[A-Za-z0-9-]{10,}")),
    ("Stripe secret key", re.compile(r"(?:sk|rk)_live_[A-Za-z0-9]{16,}")),
    ("Google API key", re.compile(r"AIza[0-9A-Za-z\-_]{35}")),
    (
        "database connection string",
        re.compile(r"(?i)(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp)://[^\s'\"]+:[^\s'\"]+@"),
    ),
    (
        "hard-coded credential",
        re.compile(
            r"(?i)\b(?:password|passwd|api[_-]?key|secret|access[_-]?token)\b\s*[=:]\s*['\"][^'\"]{8,}['\"]"
        ),
    ),
]

CDN_HOSTS = (
    "cdn.jsdelivr" + ".net",
    "unpkg" + ".com",
    "cdnjs.cloudflare" + ".com",
)

REQUIREMENT_LINE = re.compile(
    r"[A-Za-z0-9_.-]+(\[[A-Za-z0-9_,.-]+\])?==[A-Za-z0-9.*!+_=-]+"
)
ACTION_USE = re.compile(r"^\s*-?\s*uses:\s+(\S+)", re.MULTILINE)
PINNED_ACTION = re.compile(r"^[\w.-]+/[\w.-]+(?:/[\w.-]+)?@[0-9a-f]{40}$")
INLINE_EVENT = re.compile(r"\son[a-z]+\s*=", re.IGNORECASE)
INLINE_STYLE = re.compile(r"\sstyle\s*=", re.IGNORECASE)
SCRIPT_TAG = re.compile(r"<script\b([^>]*)>", re.IGNORECASE)
WRITE_PERMISSION = re.compile(r"^\s*[A-Za-z0-9_-]+:\s*write\s*$", re.MULTILINE)


def tracked_files() -> list[Path]:
    output = subprocess.check_output(
        ["git", "ls-files", "-co", "--exclude-standard", "-z"],
        cwd=ROOT,
    )
    files = []
    for raw in output.split(b"\0"):
        if not raw:
            continue
        path = ROOT / raw.decode()
        if path.is_file():
            files.append(path)
    return files


def read_text(path: Path) -> str | None:
    data = path.read_bytes()
    if b"\0" in data:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def check_text_patterns(path: Path, text: str, findings: list[str]) -> None:
    suffix = path.suffix.lower()
    rules = []
    if suffix in {".py", ".html", ".js", ".css", ".yml", ".yaml"}:
        rules.extend(CONTENT_RULES)
    if suffix == ".py":
        rules.extend(PYTHON_RULES)
    for needle, reason in rules:
        start = 0
        while True:
            index = text.find(needle, start)
            if index == -1:
                break
            line = text.count("\n", 0, index) + 1
            findings.append(f"{path.relative_to(ROOT)}:{line}: found {needle}. {reason}")
            start = index + len(needle)
    for kind, pattern in SECRET_RULES:
        for lineno, line in enumerate(text.splitlines(), 1):
            if pattern.search(line):
                findings.append(
                    f"{path.relative_to(ROOT)}:{lineno}: tracked file matches a {kind}. "
                    "Remove it from the tree and rotate that credential. The value is not shown here."
                )


def check_html(path: Path, text: str, findings: list[str]) -> None:
    relative = path.relative_to(ROOT)
    for lineno, line in enumerate(text.splitlines(), 1):
        if INLINE_EVENT.search(line):
            findings.append(
                f"{relative}:{lineno}: inline event handler. Bind the event from static/app.js "
                "so Content-Security-Policy can keep script-src 'self'."
            )
        if INLINE_STYLE.search(line):
            findings.append(
                f"{relative}:{lineno}: inline style attribute. Put the rule in static/app.css "
                "so style-src can stay 'self'."
            )
        for host in CDN_HOSTS:
            if host in line:
                findings.append(
                    f"{relative}:{lineno}: script or style is loaded from {host}. "
                    "A CDN can change the bytes the browser runs. Vendor the file under "
                    "static/vendor and record its hash in static/vendor/SHA256SUMS."
                )
    for match in SCRIPT_TAG.finditer(text):
        attrs = match.group(1)
        line = text.count("\n", 0, match.start()) + 1
        if not re.search(r"\bsrc\s*=", attrs, re.IGNORECASE):
            findings.append(
                f"{relative}:{line}: inline script. Move it to static/app.js so "
                "Content-Security-Policy can use script-src 'self'."
            )


def check_requirements(path: Path, findings: list[str]) -> None:
    for lineno, line in enumerate(path.read_text().splitlines(), 1):
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or stripped.startswith("-r "):
            continue
        if not REQUIREMENT_LINE.fullmatch(stripped):
            findings.append(
                f"{path.relative_to(ROOT)}:{lineno}: dependency is not pinned with ==. "
                "An unpinned install can pull a vulnerable release. Pin the exact version."
            )


def check_workflow(path: Path, text: str, findings: list[str]) -> None:
    relative = path.relative_to(ROOT)
    if "pull_request_target" in text:
        findings.append(
            f"{relative}: pull_request_target runs untrusted pull-request code with this "
            "repository's credentials. Use pull_request."
        )
    if "write-all" in text:
        findings.append(
            f"{relative}: write-all grants the workflow token every permission. "
            "Set permissions: contents: read."
        )
    if not re.search(r"^permissions:\s*$", text, re.MULTILINE):
        findings.append(
            f"{relative}: no top-level permissions block. The default token can write to "
            "the repository. Set permissions: contents: read."
        )
    write = WRITE_PERMISSION.search(text)
    if write:
        line = text.count("\n", 0, write.start()) + 1
        findings.append(
            f"{relative}:{line}: workflow permission grants write. This CI job only needs "
            "contents: read."
        )
    for match in ACTION_USE.finditer(text):
        token = match.group(1)
        line = text.count("\n", 0, match.start()) + 1
        if token.startswith("./"):
            continue
        if not PINNED_ACTION.fullmatch(token):
            findings.append(
                f"{relative}:{line}: GitHub Action {token} is not pinned to a commit SHA. "
                "A tag can be moved to malicious code. Pin uses: owner/action@<40-character sha>."
            )


def check_vendor(findings: list[str]) -> None:
    sums_path = VENDOR_DIR / "SHA256SUMS"
    if not sums_path.is_file():
        findings.append(
            "static/vendor/SHA256SUMS: missing hash list for vendored browser libraries. "
            "Record sha256 sums so a swapped file fails this check."
        )
        return
    listed: dict[str, str] = {}
    for lineno, line in enumerate(sums_path.read_text().splitlines(), 1):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = stripped.split()
        if len(parts) != 2 or not re.fullmatch(r"[0-9a-f]{64}", parts[0]):
            findings.append(
                f"static/vendor/SHA256SUMS:{lineno}: expected '<64-hex-sha256> <filename>'."
            )
            continue
        digest, name = parts
        if "/" in name or name.startswith("."):
            findings.append(
                f"static/vendor/SHA256SUMS:{lineno}: filename must stay inside static/vendor."
            )
            continue
        listed[name] = digest
        file_path = VENDOR_DIR / name
        if not file_path.is_file():
            findings.append(
                f"static/vendor/SHA256SUMS:{lineno}: {name} is listed but the file is missing."
            )
            continue
        actual = hashlib.sha256(file_path.read_bytes()).hexdigest()
        if actual != digest:
            findings.append(
                f"static/vendor/{name}: hash does not match SHA256SUMS. The browser library "
                "changed without a recorded hash. Review the upstream release, then update "
                "the file and SHA256SUMS in the same change."
            )
    if not VENDOR_DIR.is_dir():
        return
    for file_path in sorted(VENDOR_DIR.iterdir()):
        if not file_path.is_file() or file_path.name == "SHA256SUMS":
            continue
        if file_path.name not in listed:
            findings.append(
                f"static/vendor/{file_path.name}: vendored file is not in SHA256SUMS. "
                "Add its sha256 after reviewing the upstream release."
            )


def check_pages_use_hashed_scripts(findings: list[str]) -> None:
    sums_path = VENDOR_DIR / "SHA256SUMS"
    listed = set()
    if sums_path.is_file():
        for line in sums_path.read_text().splitlines():
            parts = line.split()
            if len(parts) == 2 and re.fullmatch(r"[0-9a-f]{64}", parts[0]):
                listed.add(parts[1])
    html_path = ROOT / "static" / "index.html"
    if not html_path.is_file():
        return
    text = html_path.read_text()
    for match in SCRIPT_TAG.finditer(text):
        src = re.search(r"\bsrc\s*=\s*['\"]([^'\"]+)['\"]", match.group(1), re.IGNORECASE)
        if not src:
            continue
        source = src.group(1)
        line = text.count("\n", 0, match.start()) + 1
        allowed_first_party = {"/static/app.js"}
        if source in allowed_first_party:
            continue
        prefix = "/static/vendor/"
        if source.startswith(prefix):
            name = source[len(prefix):]
            if name not in listed:
                findings.append(
                    f"static/index.html:{line}: {source} has no entry in static/vendor/SHA256SUMS."
                )
            continue
        findings.append(
            f"static/index.html:{line}: script {source} is not a local file. "
            "Load /static/app.js or a hashed file under /static/vendor/."
        )


def main() -> int:
    findings: list[str] = []
    check_vendor(findings)
    check_pages_use_hashed_scripts(findings)
    for path in tracked_files():
        if path == SELF or path.name == "SHA256SUMS":
            continue
        if VENDOR_DIR in path.parents:
            continue
        if path.name == ".env" or path.name.startswith(".env."):
            findings.append(
                f"{path.relative_to(ROOT)}: environment file is tracked. Remove it from the "
                "tree and rotate any credentials that were in it."
            )
            continue
        if path.name in {"requirements.txt", "requirements-dev.txt"}:
            check_requirements(path, findings)
        text = read_text(path)
        if text is None:
            continue
        check_text_patterns(path, text, findings)
        if path.suffix.lower() in {".html", ".js", ".css"}:
            for host in CDN_HOSTS:
                if host in text:
                    findings.append(
                        f"{path.relative_to(ROOT)}: loads code from {host}. Vendor the file "
                        "under static/vendor and record its hash in static/vendor/SHA256SUMS."
                    )
        if path.suffix.lower() == ".html":
            check_html(path, text, findings)
        if path.parent == ROOT / ".github" / "workflows" and path.suffix.lower() in {".yml", ".yaml"}:
            check_workflow(path, text, findings)
    if findings:
        print("Security check failed.")
        print("Fix the lines below. Each message names the risky pattern and the safe replacement.")
        for item in findings:
            print(item)
        return 1
    print("Security check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
