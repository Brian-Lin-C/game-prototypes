"""一键同步《净毯事务所》原型到 Brian-Lin-C/game-prototypes 的 rug-ritual/ 目录。

用法：python scripts/sync_github.py "提交说明"
- 凭据来自本机 git credential manager，不读取或保存任何明文密钥文件。
- 通过 GitHub Git Data API 做 CAS（非强制）提交，远端 main 有并发更新时自动基于最新提交重试。
- 不上传 .playtest、chrome-profile 或本地测试截图。
"""
import base64
import json
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OWNER = "Brian-Lin-C"
REPO = "game-prototypes"
REMOTE_DIR = "rug-ritual"
API = f"https://api.github.com/repos/{OWNER}/{REPO}"
MESSAGE = sys.argv[1] if len(sys.argv) > 1 else "chore: 更新净毯事务所原型"
DELETE_PATHS = [f"{REMOTE_DIR}/assets/rugs/{n}.png" for n in ("panda_1","panda_2","panda_3","nailong_1","nailong_2","nailong_3")]

FILES = ["index.html", "style.css", "game.js", "package.json", "server.mjs", "BRIEF.md", "README.md", ".gitignore", "scripts/sync_github.py"]


def get_token():
    p = subprocess.run(["git", "credential", "fill"], input="protocol=https\nhost=github.com\n\n", text=True, capture_output=True, timeout=20)
    creds = dict(line.split("=", 1) for line in p.stdout.splitlines() if "=" in line)
    if not creds.get("password"):
        raise RuntimeError("git credential manager 中未找到 GitHub 凭据")
    return creds["password"]


def main():
    token = get_token()
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "rug-ritual-sync"}

    def api(method, url, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read()
            return json.loads(raw.decode("utf-8")) if raw else {}

    blob_shas = {}
    rel_files = list(FILES)
    assets_dir = ROOT / "assets"
    if assets_dir.exists():
        for f in sorted(assets_dir.rglob("*")):
            if f.is_file():
                rel_files.append(f.relative_to(ROOT).as_posix())
    for rel in rel_files:
        content = (ROOT / rel).read_bytes()
        res = api("POST", f"{API}/git/blobs", {"content": base64.b64encode(content).decode("ascii"), "encoding": "base64"})
        blob_shas[f"{REMOTE_DIR}/{rel}"] = res["sha"]

    # 如本地 docs 存在，也一并同步
    for doc in ("GDD_净毯事务所_MVP.md", "净毯事务所_MVP数值表.xlsx"):
        local_doc = ROOT / "docs" / doc
        workspace_doc = ROOT.parent / doc
        src = local_doc if local_doc.exists() else (workspace_doc if workspace_doc.exists() else None)
        if src:
            res = api("POST", f"{API}/git/blobs", {"content": base64.b64encode(src.read_bytes()).decode("ascii"), "encoding": "base64"})
            blob_shas[f"{REMOTE_DIR}/docs/{doc}"] = res["sha"]

    new_sha = None
    for attempt in range(2):
        ref = api("GET", f"{API}/git/ref/heads/main")
        parent_sha = ref["object"]["sha"]
        parent = api("GET", f"{API}/git/commits/{parent_sha}")
        base_tree_sha = parent["tree"]["sha"]
        full_base = api("GET", f"{API}/git/trees/{base_tree_sha}?recursive=1")
        existing_paths = {item["path"] for item in full_base.get("tree", [])}
        dels = [p for p in DELETE_PATHS if p in existing_paths]
        tree = api("POST", f"{API}/git/trees", {
            "base_tree": base_tree_sha,
            "tree": ([{"path": p, "mode": "100644", "type": "blob", "sha": s} for p, s in blob_shas.items()]
                     + [{"path": p, "mode": "100644", "type": "blob", "sha": None} for p in dels])
        })
        commit = api("POST", f"{API}/git/commits", {"message": MESSAGE, "tree": tree["sha"], "parents": [parent_sha]})
        try:
            api("PATCH", f"{API}/git/refs/heads/main", {"sha": commit["sha"], "force": False})
            new_sha = commit["sha"]
            break
        except urllib.error.HTTPError as e:
            if e.code in (409, 422) and attempt == 0:
                continue
            raise
    print(json.dumps({"ok": True, "commit": new_sha, "url": f"https://github.com/{OWNER}/{REPO}/commit/{new_sha}"}, ensure_ascii=False))


if __name__ == "__main__":
    main()
