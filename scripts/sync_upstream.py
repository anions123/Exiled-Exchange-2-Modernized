#!/usr/bin/env python3
"""Prepare a review-only merge of the latest stable upstream release.

Run only from the Modernized default branch in GitHub Actions. Never push
the default branch, publish a release or execute code from the candidate here.
"""

import json
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

UPSTREAM = "Kvan7/Exiled-Exchange-2"
FORK = "anions123/Exiled-Exchange-2-Modernized"
BASE = "modernized"
PROTECTED = (
    ".github/workflows",
    "main/electron-builder.yml",
    "main/src/AppUpdater.ts",
    "versionCheck.py",
    "scripts/sync_upstream.py",
    "scripts/test_sync_upstream.py",
)
MANIFESTS = (
    "main/package.json",
    "main/package-lock.json",
    "renderer/package.json",
    "renderer/package-lock.json",
)
IDENTITY_KEYS = ("name", "version", "repository", "productName", "description")


def run(*args, check=True, **kwargs):
    return subprocess.run(
        args, check=check, text=True, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, **kwargs,
    )


def git(*args):
    return run("git", *args).stdout.strip()


def gh(*args):
    return run("gh", *args).stdout.strip()


def summary(message):
    print(message)
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(path, "a", encoding="utf-8") as file:
            file.write(message + "\n\n")


def output(name, value):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as file:
        file.write(f"{name}={value}\n")


def identity_fields(data, path):
    keys = ("name", "version") if path.endswith("package-lock.json") else IDENTITY_KEYS
    fields = {key: data.get(key) for key in keys}
    if path.endswith("package-lock.json"):
        root = data.get("packages", {}).get("", {})
        fields["root"] = {key: root.get(key) for key in keys}
    return fields


def without_identity(data, path):
    data = json.loads(json.dumps(data))
    keys = ("name", "version") if path.endswith("package-lock.json") else IDENTITY_KEYS
    for key in keys:
        data.pop(key, None)
    if path.endswith("package-lock.json"):
        for key in keys:
            data.get("packages", {}).get("", {}).pop(key, None)
    return data


def ref_json(ref, path):
    return json.loads(git("show", f"{ref}:{path}"))


def version_only_conflict(path):
    """Only keep ours if upstream's change is limited to fork-owned metadata."""
    try:
        ancestor = json.loads(git("show", f":1:{path}"))
        theirs = json.loads(git("show", f":3:{path}"))
        return without_identity(ancestor, path) == without_identity(theirs, path)
    except (subprocess.CalledProcessError, ValueError):
        return False


@dataclass
class MergeResult:
    status: str
    details: list[str]
    sha: str = ""


def prepare_merge(upstream_sha):
    """Called in a disposable, clean checkout. Return clean/blocked/current."""
    if run("git", "merge-base", "--is-ancestor", upstream_sha, "HEAD", check=False).returncode == 0:
        return MergeResult("current", [])

    merge = run("git", "merge", "--no-ff", "--no-commit", upstream_sha, check=False)
    conflicts = git("diff", "--name-only", "--diff-filter=U").splitlines()
    kept = []
    if merge.returncode and not conflicts:
        raise RuntimeError(f"Git merge failed: {merge.stderr or merge.stdout}")

    # The fork owns its README and its independent version/identity. Do not
    # discard upstream dependency or script changes under the guise of version
    # resolution: resolve only identity-only changes in package files.
    for path in conflicts:
        if path == "README.md" or (path in MANIFESTS and version_only_conflict(path)):
            git("checkout", "--ours", "--", path)
            git("add", "--", path)
            kept.append(path)

    unresolved = git("diff", "--name-only", "--diff-filter=U").splitlines()
    if unresolved:
        git("merge", "--abort")
        return MergeResult("blocked", ["Merge conflicts:"] + unresolved)

    # Keep our README even if upstream edits it without a textual conflict.
    if git("diff", "--cached", "--name-only", "--", "README.md"):
        git("restore", "--source=HEAD", "--staged", "--worktree", "--", "README.md")
        kept.append("README.md")

    protected = git("diff", "--cached", "--name-only", "--", *PROTECTED).splitlines()
    identity_changes = []
    for path in MANIFESTS:
        try:
            before = ref_json("HEAD", path)
            after = json.loads(Path(path).read_text(encoding="utf-8"))
            if identity_fields(before, path) != identity_fields(after, path):
                identity_changes.append(path)
        except (subprocess.CalledProcessError, ValueError, OSError):
            identity_changes.append(path)
    if protected or identity_changes:
        git("merge", "--abort")
        return MergeResult("blocked", ["Fork-owned configuration needs manual review:"] + protected + identity_changes)

    git("commit", "--no-edit")
    return MergeResult("clean", sorted(set(kept)), git("rev-parse", "HEAD"))


def report_issue(title, body):
    """Deduplicate by exact title, including closed issues."""
    # The fork is small; use search plus exact matching so similar titles do
    # not suppress notices. A failed issue API call is not silently ignored.
    items = json.loads(gh("issue", "list", "--repo", FORK, "--state", "all",
                          "--search", f'in:title "{title}"', "--limit", "100",
                          "--json", "title,url"))
    for item in items:
        if item["title"] == title:
            summary(f"Existing review issue: {item['url']}")
            return
    url = gh("issue", "create", "--repo", FORK, "--title", title, "--body", body)
    summary(f"Review issue created: {url}")


def main():
    if os.environ.get("GITHUB_REPOSITORY") != FORK or os.environ.get("GITHUB_REF") != f"refs/heads/{BASE}":
        raise RuntimeError("Run synchronization only on the Modernized default branch")

    tag = gh("api", f"repos/{UPSTREAM}/releases/latest", "--jq", ".tag_name")
    if not tag or tag == "null":
        raise RuntimeError("Upstream has no published stable release")
    git("check-ref-format", f"refs/tags/{tag}")
    git("fetch", "--no-tags", f"https://github.com/{UPSTREAM}.git", f"refs/tags/{tag}")
    sha = git("rev-parse", "FETCH_HEAD^{commit}")
    short = sha[:12]
    summary(f"Upstream stable release: {tag} ({short})")
    if run("git", "merge-base", "--is-ancestor", sha, "HEAD", check=False).returncode == 0:
        summary("Already incorporated. No build needed.")
        return

    branch = f"upstream-sync/{short}"
    issue_title = f"Upstream sync {short} needs review"
    link = f"https://github.com/{UPSTREAM}/commit/{sha}"
    workflow_link = f"https://github.com/{FORK}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    existing = git("ls-remote", "--heads", "origin", f"refs/heads/{branch}")
    new_branch = not existing
    rebuild = os.environ.get("REBUILD_EXISTING") == "true"

    if existing:
        git("fetch", "--no-tags", "origin", f"refs/heads/{branch}")
        candidate = git("rev-parse", "FETCH_HEAD^{commit}")
        if run("git", "merge-base", "--is-ancestor", sha, candidate, check=False).returncode:
            raise RuntimeError(f"Existing branch {branch} does not contain upstream commit {sha}")
        summary(f"Review branch already exists: {branch}")
    else:
        git("config", "user.name", "github-actions[bot]")
        git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
        git("config", "core.hooksPath", "/dev/null")
        git("switch", "-c", branch)
        result = prepare_merge(sha)
        if result.status == "blocked":
            details = "\n".join(result.details)
            summary(f"Synchronization blocked. No branch or release was changed.\n\n{details}")
            report_issue(issue_title, f"Stable upstream release: {tag}\n\n{link}\n\n"
                         f"The automatic merge was aborted; resolve these manually on a review branch:\n\n"
                         f"```text\n{details}\n```\n\n"
                         f"Workflow: {workflow_link}\n\n"
                         "Keep Modernized's update feed, independent version, and release workflow. "
                         "Run tests and a non-publishing build before merging.")
            return
        if result.status == "current":
            return
        candidate = result.sha
        if result.details:
            summary("Retained fork-owned README/version fields: " + ", ".join(result.details))
        git("push", "origin", f"HEAD:refs/heads/{branch}")

    prs = json.loads(gh("pr", "list", "--repo", FORK, "--base", BASE, "--head", branch,
                        "--state", "all", "--json", "url,state", "--limit", "10"))
    if prs:
        summary(f"Existing pull request: {prs[0]['url']} ({prs[0]['state']})")
    else:
        body = (f"Review merge of stable upstream release {tag}: {link}\n\n"
                "Automatic synchronization only; do not merge until the preview builds have passed "
                "and the overlay has been tested in-game. Review all source and dependency changes.\n\n"
                f"Preview workflow: {workflow_link}\n\n"
                "No release has been published and the independent Modernized version is unchanged.")
        try:
            url = gh("pr", "create", "--repo", FORK, "--base", BASE, "--head", branch,
                     "--title", f"Sync upstream {tag} ({short})", "--body", body, "--draft")
            summary(f"Draft pull request created: {url}")
        except subprocess.CalledProcessError as error:
            summary(f"Could not create draft PR: {error.stderr.strip()}")
            report_issue(issue_title, f"Review branch `{branch}` is ready for {tag}.\n\n"
                         f"Open a pull request manually: https://github.com/{FORK}/compare/{BASE}...{branch}\n\n"
                         "If desired, allow GitHub Actions to create pull requests in Settings → Actions → General.\n\n"
                         f"Workflow: {workflow_link}")

    if new_branch or rebuild:
        output("candidate", candidate)
        output("branch", branch)
    else:
        summary("No repeat build. Use Run workflow with rebuild enabled if needed.")


if __name__ == "__main__":
    main()
