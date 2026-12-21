#!/usr/bin/env bash
# Read-only worktree prune audit. Classifies every git worktree by size, merge
# state, uncommitted work, remote/PR state, and the most recent chat that
# operated in it. Emits a table sorted by size with a suggested bucket. Never
# deletes anything; deletion stays a human-gated step in the playbook.
#
# Usage: worktree-audit.sh [-b|--base <ref>] [repo-path]
#   repo-path defaults to the current repo.
#   -b sets the ref the MERGED column checks against (e.g. origin/integration).
#   Without it the base is origin/HEAD, then origin/main, then origin/master.
#   origin/HEAD is the remote's default branch, not necessarily the branch PRs
#   merge into; pass -b when they differ.
set -u

if command -v node >/dev/null 2>&1; then
	js_runtime=node
elif command -v bun >/dev/null 2>&1; then
	js_runtime=bun
else
	echo "node or bun is required for worktree-audit JSON parsing" >&2
	exit 1
fi

base=""
while [ $# -gt 0 ]; do
	case "$1" in
	-b|--base) [ $# -ge 2 ] || { echo "error: $1 needs a ref" >&2; exit 2; }; base="$2"; shift 2 ;;
	-h|--help) sed -n '2,/^set -u/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
	-*) echo "error: unknown option: $1" >&2; exit 2 ;;
	*) break ;;
	esac
done

repo="${1:-$(git rev-parse --show-toplevel 2>/dev/null)}"
[ -z "$repo" ] && { echo "not in a git repo; pass a repo path" >&2; exit 1; }
cd "$repo" || exit 1
git rev-parse --git-dir >/dev/null 2>&1 || { echo "error: not a git repo: $repo" >&2; exit 1; }

# Main worktree is the first entry; collect all repo worktree roots up front for
# strict per-repo transcript filtering.
main_wt=$(git worktree list --porcelain | awk '/^worktree /{print substr($0, 10); exit}')
repo_roots=()
while IFS= read -r r; do
	[ -n "$r" ] && repo_roots+=("${r%/}")
done < <(git worktree list --porcelain | awk '/^worktree /{print substr($0, 10)}')

if [ -z "$base" ]; then
	for cand in "$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)" origin/main origin/master; do
		[ -n "$cand" ] && git rev-parse --verify --quiet "$cand^{commit}" >/dev/null && { base="$cand"; break; }
	done
	[ -z "$base" ] && { echo "error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>" >&2; exit 1; }
	echo "warn: no -b given; MERGED checks against $base" >&2
fi

# The base drives the merge check. The fetch is best-effort (stale is fine for
# a first pass) and runs before the check, since -b may name a branch not
# fetched yet. The explicit refspec creates it even in a single-branch clone.
case "$base" in
origin/*) git fetch origin "+refs/heads/${base#origin/}:refs/remotes/$base" --quiet 2>/dev/null \
	|| echo "warn: could not fetch $base; merged column may be stale" >&2 ;;
esac
git rev-parse --verify --quiet "$base^{commit}" >/dev/null 2>&1 || { echo "error: base ref not found: $base" >&2; exit 1; }

# GNU coreutils (Linux, Homebrew gnubin) reads `stat -f` as file system status
# and `date -r` as a file, so pick the stat and date flags once.
if stat -c %Y / >/dev/null 2>&1; then
	stat_fmt=(-c '%Y %n'); fmt_day() { date -d "@$1" '+%Y-%m-%d'; }
else
	stat_fmt=(-f '%m %N'); fmt_day() { date -r "$1" '+%Y-%m-%d'; }
fi

# PR state by branch, normalized once to TSV (<head>\t#<number>/<state>).
# Origin when its CLI can read this repo's PRs, otherwise gh. Empty when
# neither can.
normalize_prs_tsv() {
	local source_kind="$1"
	"$js_runtime" -e '
		const fs = require("node:fs");
		const kind = process.argv[1];
		try {
			const items = JSON.parse(fs.readFileSync(0, "utf8"));
			if (!Array.isArray(items)) process.exit(0);
			for (const item of items) {
				if (!item || typeof item !== "object") continue;
				const head = kind === "origin" ? item.headRef : item.headRefName;
				const st = kind === "origin" ? item.status : item.state;
				if (typeof head === "string" && head && item.number != null && typeof st === "string" && st) {
					console.log(`${head}\t#${item.number}/${st.toLowerCase()}`);
				}
			}
		} catch {}
	' "$source_kind" 2>/dev/null
}

prs=$(mktemp)
if command -v origin >/dev/null 2>&1 \
	&& raw=$(origin pr list --author "@me" --state all --limit 1000 \
		--json number,status,headRef 2>/dev/null); then
	printf '%s' "$raw" | normalize_prs_tsv origin > "$prs" 2>/dev/null
elif raw=$(gh pr list --author "@me" --state all --limit 1000 \
	--json number,state,headRefName 2>/dev/null); then
	printf '%s' "$raw" | normalize_prs_tsv gh > "$prs" 2>/dev/null
fi
[ -f "$prs" ] || : > "$prs"

# OMP exposes PI_SESSION_FILE, whose directory may be a per-project bucket or a
# shared --session-dir. Scan every bucket under the sessions root and keep only
# transcripts whose cwd or additionalDirectories is inside a repo worktree,
# matching upstream Cursor's per-repo isolation. Foreign sibling projects and
# shared parent directories (such as $HOME or workspace folders) stay excluded
# for privacy unless explicitly listed in additionalDirectories.
collect_repo_transcripts() {
	local session_file="${PI_SESSION_FILE:-}"
	local profile="${OMP_PROFILE:-${PI_PROFILE:-}}"
	local agent_dir="${PI_CODING_AGENT_DIR:-}"
	if [ -z "$agent_dir" ]; then
		if [ -n "$profile" ]; then
			agent_dir="$HOME/.omp/profiles/$profile/agent"
		else
			agent_dir="$HOME/.omp/agent"
		fi
	fi
	local default_sessions_root="${agent_dir%/}/sessions"
	"$js_runtime" -e '
		const fs = require("node:fs");
		const path = require("node:path");

		const sessionFile = process.argv[1] || "";
		const defaultSessionsRoot = process.argv[2] || "";
		const rawRoots = process.argv.slice(3).filter(Boolean);

		const stripSlash = (p) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
		const safeRealpath = (p) => {
			try {
				return stripSlash(fs.realpathSync(p));
			} catch {
				return stripSlash(path.resolve(p));
			}
		};

		const repoRoots = [];
		const seenRoot = new Set();
		for (const raw of rawRoots) {
			for (const cand of [stripSlash(path.resolve(raw)), safeRealpath(raw)]) {
				if (cand && !seenRoot.has(cand)) {
					seenRoot.add(cand);
					repoRoots.push(cand);
				}
			}
		}

		const candidateDirs = new Set();
		const addIfDir = (dir) => {
			try {
				if (dir && fs.statSync(dir).isDirectory()) candidateDirs.add(dir);
			} catch {}
		};

		let hasSessionFile = false;
		if (sessionFile) {
			try {
				hasSessionFile = fs.statSync(sessionFile).isFile();
			} catch {}
		}

		if (hasSessionFile) {
			const dir = path.dirname(sessionFile);
			addIfDir(dir);
			const parent = path.dirname(dir);
			if (path.basename(parent) === "sessions") addIfDir(parent);
		} else {
			addIfDir(defaultSessionsRoot);
		}

		const walkJsonl = (dir, out) => {
			let entries;
			try {
				entries = fs.readdirSync(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walkJsonl(full, out);
				else if (entry.isFile() && entry.name.endsWith(".jsonl")) out.push(full);
			}
		};

		const readSessionDirs = (tf) => {
			let fd;
			try {
				fd = fs.openSync(tf, "r");
				for (const limit of [16384, 1048576]) {
					const buf = Buffer.alloc(limit);
					const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
					if (bytes <= 0) return [];
					for (const line of buf.toString("utf8", 0, bytes).split(/\r?\n/)) {
						if (!line) continue;
						let obj;
						try {
							obj = JSON.parse(line);
						} catch {
							continue;
						}
						if (obj && typeof obj === "object" && obj.type === "session") {
							const dirs = [];
							if (typeof obj.cwd === "string" && obj.cwd) dirs.push(obj.cwd);
							if (Array.isArray(obj.additionalDirectories)) {
								for (const d of obj.additionalDirectories) {
									if (typeof d === "string" && d) dirs.push(d);
								}
							}
							return dirs;
						}
					}
				}
			} catch {
				return [];
			} finally {
				if (fd !== undefined) {
					try {
						fs.closeSync(fd);
					} catch {}
				}
			}
			return [];
		};

		const matchesRepo = (dir) => {
			const candidates = [stripSlash(path.resolve(dir))];
			try {
				if (fs.statSync(dir).isDirectory()) candidates.push(safeRealpath(dir));
			} catch {}
			for (const d of candidates) {
				for (const r of repoRoots) {
					if (d === r || d.startsWith(`${r}/`) || d.startsWith(`${r}\\`)) return true;
				}
			}
			return false;
		};

		const files = [];
		for (const dir of candidateDirs) walkJsonl(dir, files);
		const seenFiles = new Set();
		for (const tf of files) {
			const canonicalFile = safeRealpath(tf);
			if (seenFiles.has(canonicalFile)) continue;
			seenFiles.add(canonicalFile);
			if (hasSessionFile && tf === sessionFile) {
				console.log(tf);
				continue;
			}
			const dirs = readSessionDirs(tf);
			if (dirs.some(matchesRepo)) console.log(tf);
		}
	' "$session_file" "$default_sessions_root" "${repo_roots[@]}" 2>/dev/null
}

repo_transcripts=()
while IFS= read -r tf; do
	[ -n "$tf" ] && repo_transcripts+=("$tf")
done < <(collect_repo_transcripts)
now=$(date +%s)

find_matching_transcripts() {
	local wt="$1"
	[ "${#repo_transcripts[@]}" -gt 0 ] || return 0
	if command -v rg >/dev/null 2>&1; then
		printf '%s\0' "${repo_transcripts[@]}" | xargs -0 rg -l -F -e "${wt}/" -e "${wt}\"" -- 2>/dev/null
	else
		printf '%s\0' "${repo_transcripts[@]}" | xargs -0 grep -l -F -e "${wt}/" -e "${wt}\"" -- 2>/dev/null
	fi
}

echo "# base: $base"
printf "SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE\n"

git worktree list --porcelain | awk '/^worktree /{print substr($0, 10)}' | while IFS= read -r wt; do
	[ "$wt" = "$main_wt" ] && continue

	size=$(du -sh "$wt" 2>/dev/null | awk '{print $1}')
	head=$(git -C "$wt" rev-parse HEAD 2>/dev/null)
	head_ts=$(git -C "$wt" log -1 --format='%ct' HEAD 2>/dev/null || echo 0)
	age=$([ "$head_ts" -gt 0 ] 2>/dev/null && echo "$(( (now - head_ts) / 86400 ))d" || echo "?")

	# Squash-merged branches are not ancestors of the base, so PR state is the
	# real signal; merge-base only catches fast-forward/rebase merges.
	git merge-base --is-ancestor "$head" "$base" 2>/dev/null && merged=YES || merged=no

	# Distinguish real WIP (tracked edits) from disposable untracked scratch.
	porcelain=$(git -C "$wt" status --porcelain 2>/dev/null)
	if [ -z "$porcelain" ]; then dirty=clean
	elif printf '%s\n' "$porcelain" | grep -qv '^??'; then
		dirty="wip:$(printf '%s\n' "$porcelain" | grep -cv '^??')"
	else dirty="scratch:$(printf '%s\n' "$porcelain" | grep -c '^??')"; fi

	branch=$(git -C "$wt" symbolic-ref --quiet --short HEAD 2>/dev/null || echo "")
	if [ -z "$branch" ]; then remote=detached
	elif git -C "$wt" show-ref --verify --quiet "refs/remotes/origin/$branch"; then
		[ "$(git -C "$wt" rev-parse "origin/$branch" 2>/dev/null)" = "$head" ] \
			&& remote=pushed \
			|| remote="ahead$(git -C "$wt" rev-list --count "origin/$branch..HEAD" 2>/dev/null)"
	else remote=no-remote; fi

	pr=$([ -n "$branch" ] && [ -s "$prs" ] && awk -F'\t' -v b="$branch" '$1 == b { print $2; exit }' "$prs" 2>/dev/null)
	[ -z "$pr" ] && pr="-"

	# Most recent chat whose transcript operated in this worktree. Match path
	# followed by "/" or a quote so glint-482 does not match glint-482-r37.
	last="-"; last_ts=0
	if [ "${#repo_transcripts[@]}" -gt 0 ]; then
		while IFS= read -r tf; do
			[ -n "$tf" ] || continue
			ts=$(stat "${stat_fmt[@]}" "$tf" 2>/dev/null | awk '{print $1}')
			if [ -n "$ts" ] && [ "$ts" -gt "$last_ts" ] 2>/dev/null; then
				last_ts="$ts"
			fi
		done < <(find_matching_transcripts "$wt")
		if [ "$last_ts" -gt 0 ] 2>/dev/null; then
			last=$(fmt_day "$last_ts" 2>/dev/null)
		fi
	fi
	recent=$([ "$last_ts" -gt 0 ] 2>/dev/null && [ $(( (now - last_ts) / 86400 )) -le 4 ] && echo yes || echo no)

	case "$dirty" in wip:*) bucket=hold-wip ;; *)
		case "$pr" in */open|*/draft) bucket=hold-open-pr ;; *)
			if [ "$recent" = yes ]; then bucket=verify-recent-chat
			elif [ "$merged" = YES ] || [ "$pr" != "-" ]; then bucket=safe
			else bucket=review; fi ;;
		esac ;;
	esac

	printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" \
		"$size" "$age" "$merged" "$dirty" "$remote" "$pr" "$last" "$bucket" "$wt"
done | sort -t$'\t' -k1,1 -rh

rm -f "$prs"
