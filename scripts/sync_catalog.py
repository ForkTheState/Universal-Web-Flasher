#!/usr/bin/env python3
"""Sync ForkTheState ESP32 firmware releases into data/catalog.json."""

import argparse
import base64
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

SUPPORTED_CHIPS = [
    "esp32",
    "esp32s2",
    "esp32s3",
    "esp32c2",
    "esp32c3",
    "esp32c5",
    "esp32c6",
    "esp32h2",
    "esp32p4",
]

CHIP_DISPLAY_NAMES = {
    "esp32": "ESP32",
    "esp32s2": "ESP32-S2",
    "esp32s3": "ESP32-S3",
    "esp32c2": "ESP32-C2",
    "esp32c3": "ESP32-C3",
    "esp32c5": "ESP32-C5",
    "esp32c6": "ESP32-C6",
    "esp32h2": "ESP32-H2",
    "esp32p4": "ESP32-P4",
}

CHIP_RE = re.compile(
    r"(?:^|[-_.])(esp32(?:s2|s3|c2|c3|c5|c6|h2|p4)?)(?=[-_.])",
    re.IGNORECASE,
)
FACTORY_RE = re.compile(
    r"[-_](merged|factory|factory[-_]default|full|combined)\.bin$",
    re.IGNORECASE,
)
OTA_RE = re.compile(r"[-_](ota|app)\.bin$", re.IGNORECASE)
NON_FACTORY_RE = re.compile(
    r"(?:^|[-_.])(ota|app|bootloader|partition[-_]?table|partitions|nvs|otadata)(?:[-_.]|$)",
    re.IGNORECASE,
)
NEXT_LINK_RE = re.compile(r'<([^>]+)>;\s*rel="next"')
SEMVER_RE = re.compile(r"^[vV]?(\d+)\.(\d+)\.(\d+)(.*)$")


class GitHubClient:
    def __init__(self, token: str = ""):
        self.token = token.strip()

    def request_json(self, url: str):
        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "ForkTheState-Universal-Web-Flasher",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            link_header = resp.headers.get("Link", "")
            return data, link_header

    def get_paginated(self, url: str):
        results = []
        next_url = url
        while next_url:
            data, link_header = self.request_json(next_url)
            if isinstance(data, list):
                results.extend(data)
            else:
                break
            match = NEXT_LINK_RE.search(link_header or "")
            next_url = match.group(1) if match else None
        return results

    def get_optional_json_file(self, owner: str, repo: str, path: str, ref: str = ""):
        encoded_path = "/".join(urllib.parse.quote(seg, safe="") for seg in path.split("/"))
        url = f"https://api.github.com/repos/{owner}/{repo}/contents/{encoded_path}"
        if ref:
            url += f"?ref={urllib.parse.quote(ref, safe='')}"
        try:
            data, _ = self.request_json(url)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            raise
        if not isinstance(data, dict) or data.get("encoding") != "base64":
            return None
        try:
            raw = base64.b64decode(data.get("content", "")).decode("utf-8")
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else None
        except (ValueError, UnicodeDecodeError):
            return None


def semver_sort_key(tag_str: str):
    clean = (tag_str or "").lstrip("vV")
    m = SEMVER_RE.match(clean)
    if m:
        major, minor, patch, rest = (
            int(m.group(1)),
            int(m.group(2)),
            int(m.group(3)),
            m.group(4),
        )
        return (1, major, minor, patch, 1 if rest == "" else 0, rest, tag_str)
    return (0, 0, 0, 0, 0, "", tag_str or "")


def classify_release_assets(assets, owner: str, repo: str, tag: str):
    targets = {}
    fallback_candidates = {}

    for asset in assets or []:
        name = asset.get("name") or ""
        if not name.lower().endswith(".bin"):
            continue

        chip_match = CHIP_RE.search(name)
        if not chip_match:
            continue

        chip = chip_match.group(1).lower()
        if chip not in CHIP_DISPLAY_NAMES:
            continue

        digest = asset.get("digest") or ""
        if isinstance(digest, str) and digest.lower().startswith("sha256:"):
            digest = digest[7:]

        proxy_path = (
            f"/{urllib.parse.quote(owner, safe='')}"
            f"/{urllib.parse.quote(repo, safe='')}"
            f"/releases/download/{urllib.parse.quote(tag, safe='')}"
            f"/{urllib.parse.quote(name, safe='')}"
        )

        asset_entry = {
            "name": name,
            "size": asset.get("size", 0),
            "download_url": asset.get("browser_download_url", ""),
            "proxy_path": proxy_path,
            "updated_at": asset.get("updated_at") or "",
            "sha256": digest or None,
        }

        target_bucket = targets.setdefault(
            chip,
            {
                "chip": chip,
                "chip_family": CHIP_DISPLAY_NAMES[chip],
                "factory": None,
                "ota": None,
            },
        )

        if FACTORY_RE.search(name):
            if target_bucket["factory"] is None:
                target_bucket["factory"] = asset_entry
        elif OTA_RE.search(name):
            if target_bucket["ota"] is None:
                target_bucket["ota"] = asset_entry
        elif not NON_FACTORY_RE.search(name):
            fallback_candidates.setdefault(chip, []).append(asset_entry)

    for chip, candidates in fallback_candidates.items():
        if chip in targets and targets[chip]["factory"] is None and candidates:
            targets[chip]["factory"] = candidates[0]

    ordered_targets = {}
    for chip in SUPPORTED_CHIPS:
        if chip in targets and (targets[chip]["factory"] or targets[chip]["ota"]):
            ordered_targets[chip] = targets[chip]

    return ordered_targets


def format_display_name(repo_name: str) -> str:
    return repo_name.replace("-", " ").replace("_", " ").strip()


def build_project_entry(
    client: GitHubClient,
    repo_obj: dict,
    include_prereleases: bool,
    project_overrides: dict,
):
    owner = repo_obj["owner"]["login"]
    repo_name = repo_obj["name"]
    default_branch = repo_obj.get("default_branch") or "main"

    releases_url = f"https://api.github.com/repos/{owner}/{repo_name}/releases?per_page=100"
    raw_releases = client.get_paginated(releases_url)

    parsed_releases = []
    for rel in raw_releases:
        if rel.get("draft"):
            continue
        if rel.get("prerelease") and not include_prereleases:
            continue

        tag = rel.get("tag_name") or ""
        targets = classify_release_assets(rel.get("assets") or [], owner, repo_name, tag)
        if not targets:
            continue

        parsed_releases.append(
            {
                "tag": tag,
                "name": rel.get("name") or tag,
                "prerelease": bool(rel.get("prerelease")),
                "published_at": rel.get("published_at") or rel.get("created_at") or "",
                "html_url": rel.get("html_url") or "",
                "body": rel.get("body") or "",
                "targets": targets,
            }
        )

    if not parsed_releases:
        return None

    parsed_releases.sort(
        key=lambda r: (semver_sort_key(r["tag"]), r.get("published_at", "")),
        reverse=True,
    )

    stable_releases = [r for r in parsed_releases if not r["prerelease"]]
    latest_release = stable_releases[0] if stable_releases else parsed_releases[0]

    chip_set = []
    for chip in SUPPORTED_CHIPS:
        if any(chip in rel["targets"] for rel in parsed_releases):
            chip_set.append(chip)

    flasher_meta = client.get_optional_json_file(owner, repo_name, "flasher.json", default_branch) or {}
    override_meta = project_overrides.get(repo_name) or project_overrides.get(f"{owner}/{repo_name}") or {}

    merged_meta = {}
    merged_meta.update(flasher_meta)
    merged_meta.update(override_meta)

    if merged_meta.get("hidden") is True:
        return None

    display_name = merged_meta.get("name") or format_display_name(repo_name)
    description = (
        merged_meta.get("description")
        or repo_obj.get("description")
        or f"ESP32 firmware releases for {repo_name}."
    )

    return {
        "id": repo_name,
        "owner": owner,
        "repo": repo_name,
        "full_name": repo_obj.get("full_name") or f"{owner}/{repo_name}",
        "name": display_name,
        "description": description,
        "html_url": repo_obj.get("html_url") or f"https://github.com/{owner}/{repo_name}",
        "homepage": merged_meta.get("homepage") or repo_obj.get("homepage") or "",
        "dedicated_flasher_url": merged_meta.get("dedicated_flasher_url") or "",
        "dedicated_flasher_label": merged_meta.get("dedicated_flasher_label") or "",
        "topics": sorted(repo_obj.get("topics") or []),
        "supported_chips": chip_set,
        "latest_tag": latest_release["tag"],
        "latest_published_at": latest_release.get("published_at") or "",
        "release_count": len(parsed_releases),
        "releases": parsed_releases,
    }


def list_candidate_repos(client: GitHubClient, config: dict):
    owner = config["github_owner"]
    owner_type = (config.get("github_owner_type") or "user").lower()
    discovery = config.get("discovery") or {}

    mode = (discovery.get("mode") or "auto").lower()
    include_topic = (discovery.get("include_topic") or "web-flasher").lower()
    exclude_topic = (discovery.get("exclude_topic") or "no-web-flasher").lower()
    exclude_repos = {r.lower() for r in (discovery.get("exclude_repos") or [])}
    extra_repos = discovery.get("extra_repos") or []

    if owner_type == "org":
        repos_url = f"https://api.github.com/orgs/{owner}/repos?per_page=100&type=public"
    else:
        repos_url = f"https://api.github.com/users/{owner}/repos?per_page=100&type=owner"

    all_repos = client.get_paginated(repos_url)
    seen_full_names = {r["full_name"].lower() for r in all_repos if r.get("full_name")}

    for extra in extra_repos:
        full_name = extra if "/" in extra else f"{owner}/{extra}"
        if full_name.lower() in seen_full_names:
            continue
        try:
            repo_obj, _ = client.request_json(f"https://api.github.com/repos/{full_name}")
            if isinstance(repo_obj, dict) and repo_obj.get("full_name"):
                all_repos.append(repo_obj)
                seen_full_names.add(repo_obj["full_name"].lower())
        except urllib.error.HTTPError as exc:
            print(f"Warning: could not fetch extra repo {full_name}: HTTP {exc.code}", file=sys.stderr)

    extra_set = {
        (r if "/" in r else f"{owner}/{r}").lower()
        for r in extra_repos
    }

    candidates = []
    for repo in all_repos:
        if repo.get("private") or repo.get("archived"):
            continue

        name = repo.get("name", "")
        full_name = repo.get("full_name", "")
        topics = {t.lower() for t in (repo.get("topics") or [])}

        if name.lower() in exclude_repos or full_name.lower() in exclude_repos:
            continue
        if exclude_topic and exclude_topic in topics:
            continue

        is_extra = full_name.lower() in extra_set
        has_include_topic = bool(include_topic and include_topic in topics)

        if repo.get("fork") and not (is_extra or has_include_topic):
            continue

        if mode == "topic" and not (has_include_topic or is_extra):
            continue

        candidates.append(repo)

    return candidates


def main():
    parser = argparse.ArgumentParser(description="Sync ForkTheState releases into catalog.json")
    parser.add_argument("--config", default="config.json", help="Path to config.json")
    parser.add_argument("--output", default="data/catalog.json", help="Path to output catalog.json")
    parser.add_argument("--force", action="store_true", help="Rewrite catalog even if projects are unchanged")
    args = parser.parse_args()

    with open(args.config, "r", encoding="utf-8") as f:
        config = json.load(f)

    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    client = GitHubClient(token=token)

    discovery = config.get("discovery") or {}
    include_prereleases = bool(discovery.get("include_prereleases", True))
    project_overrides = config.get("project_overrides") or {}

    candidates = list_candidate_repos(client, config)
    print(f"Scanning {len(candidates)} candidate repositories under {config['github_owner']}...")

    projects = []
    for repo_obj in candidates:
        project = build_project_entry(
            client=client,
            repo_obj=repo_obj,
            include_prereleases=include_prereleases,
            project_overrides=project_overrides,
        )
        if project:
            projects.append(project)
            print(
                f"  + {project['full_name']}: {project['release_count']} release(s), "
                f"latest={project['latest_tag']}, chips={project['supported_chips']}"
            )

    projects.sort(
        key=lambda p: (p.get("latest_published_at") or "", p["name"].lower()),
        reverse=True,
    )

    if os.path.exists(args.output) and not args.force:
        try:
            with open(args.output, "r", encoding="utf-8") as f:
                existing = json.load(f)
            if existing.get("projects") == projects and existing.get("owner") == config["github_owner"]:
                print("No catalog changes detected; keeping existing data/catalog.json.")
                return 0
        except (OSError, ValueError):
            pass

    os.makedirs(os.path.dirname(args.output) or ".", exist_ok=True)
    catalog = {
        "schema_version": 1,
        "generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "owner": config["github_owner"],
        "projects": projects,
    }

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(catalog, f, indent=2)
        f.write("\n")

    total_releases = sum(p["release_count"] for p in projects)
    print(f"Wrote {args.output}: {len(projects)} project(s), {total_releases} release(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
