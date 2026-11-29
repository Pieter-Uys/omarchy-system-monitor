#!/bin/bash
# Asks the Omarchy plugin marketplace to publish the current main, after showing the request
# and getting a yes. Run it after a release: bash scripts/publish-update.sh [--dry-run]
# Edits your open update request if there is one, so there is never a duplicate. A maintainer
# still reviews and approves every update.

set -euo pipefail

market=omacom/omarchy-plugin-marketplace
action="Verify and publish a newer upstream commit"

fail() {
  echo "Not sent: $*" >&2
  exit 1
}

case "${1:-}" in
  "" | --dry-run) ;;
  *) fail "unknown option $1 (the only one is --dry-run)" ;;
esac

cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")/.."
for tool in gh git node; do
  command -v "$tool" > /dev/null || fail "$tool isn't installed"
done

manifest() {
  local field=$1
  node -p 'JSON.parse(require("fs").readFileSync(0, "utf8"))[process.argv[1]]' "$field"
}
id=$(manifest id < manifest.json)
version=$(manifest version < manifest.json)
repo=$(manifest homepage < manifest.json)

# The marketplace only accepts the repository's current HEAD, so main must be pushed as it is.
[[ $(git branch --show-current) == main ]] || fail "switch to main first"
[[ -z $(git status --porcelain) ]] || fail "there are uncommitted changes"
# Only the commit IDs are read from GitHub; no code is downloaded.
commit=$(git rev-parse HEAD)
remote=$(git ls-remote origin refs/heads/main "refs/tags/v$version" "refs/tags/v$version^{}") || fail "couldn't read origin"
remote_id() {
  local ref=$1
  awk -v ref="$ref" '$2 == ref { print $1 }' <<< "$remote"
}
[[ $commit == "$(remote_id refs/heads/main)" ]] || fail "main and GitHub's main differ; push or pull first"

# A new commit under an already released version would list two different things as one.
# An annotated tag's commit is listed under ^{}.
tagged=$(remote_id "refs/tags/v$version^{}")
tagged=${tagged:-$(remote_id "refs/tags/v$version")}
[[ -z $tagged || $tagged == "$commit" ]] || fail "v$version is already tagged on another commit; bump the version"

listed=$(gh api "repos/$market/contents/registry.json" -H "Accept: application/vnd.github.raw" | node -e '
  // The plugin sources can sit at any depth, so look for ours by its repository.
  const find = v => v && typeof v === "object" &&
    (v.repo === process.argv[1] && v.listingValidatedCommit ||
      Object.values(v).reduce((found, child) => found || find(child), ""))
  console.log(find(JSON.parse(require("fs").readFileSync(0, "utf8"))) || "")
' "$repo") || fail "couldn't read the marketplace registry"
[[ $listed =~ ^[0-9a-f]{40}$ ]] || fail "$repo isn't in the marketplace registry"
[[ $listed != "$commit" ]] || fail "$version is already listed at this commit"
git cat-file -e "$listed:manifest.json" 2> /dev/null || fail "the listed commit $listed isn't in this clone; fetch it first"
listed_version=$(git show "$listed:manifest.json" | manifest version)
[[ $listed_version != "$version" ]] || fail "$version is already the listed version; bump it"

echo "Running the tests..."
node --test tests/*.test.js > /dev/null || fail "the tests fail"

title="[Verify]: $id $version"
body="### Verification action

$action

### Plugin ID

$id

### Repository URL

$repo

### Target commit

$commit

### Verification acknowledgment

- [x] I understand that only the exact target commit can become a verified marketplace snapshot and that verification is not a security audit.

### Standard installation acknowledgment

- [ ] I confirm that this listed root plugin supports the standard Omarchy installation path and does not require manual setup."

# Prints "<number> <target commit>" for each of your open update requests for this plugin.
requests=$(gh issue list --repo "$market" --author "@me" --state open --limit 200 --json number,title,body | node -e '
  const [id, action] = process.argv.slice(1)
  const field = (body, name) => (body.replace(/\r/g, "").split("### " + name + "\n\n")[1] || "").split("\n")[0].trim()
  for (const i of JSON.parse(require("fs").readFileSync(0, "utf8")))
    if (i.title.startsWith("[Verify]:") && field(i.body, "Plugin ID") === id && field(i.body, "Verification action") === action)
      console.log(i.number, field(i.body, "Target commit"))
' "$id" "$action") || fail "couldn't read your open requests"
[[ $requests != *$'\n'* ]] || fail "you have more than one open request for $id; close the extra ones"
read -r number requested <<< "$requests"
[[ $requested != "$commit" ]] || fail "#$number already asks for this commit"

printf '\nListed now: %s (%s)\n\n%s\n\n%s\n\n' "$listed_version" "${listed:0:7}" "$title" "$body"
if [[ -n $number ]]; then
  echo "This edits https://github.com/$market/issues/$number, which now asks for ${requested:0:7}."
  echo "Editing it restarts the checks, and a review of the old commit won't cover the new one."
else
  echo "This opens a new issue in $market."
fi
if [[ ${1:-} == --dry-run ]]; then
  echo "Dry run: nothing was sent."
  exit 0
fi

read -rp "Send it from your GitHub account, including the ticked acknowledgment? [y/N] " answer || answer=""
[[ $answer == y || $answer == Y ]] || fail "you didn't say yes"
if [[ -n $number ]]; then
  gh issue edit "$number" --repo "$market" --title "$title" --body "$body"
else
  gh issue create --repo "$market" --title "$title" --body "$body"
fi
