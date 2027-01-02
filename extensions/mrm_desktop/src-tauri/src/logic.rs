use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

pub const DEFAULT_SOURCE: &str = "origin/develop";
pub const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const FIELD_SEP: char = '\u{001f}';
const RECORD_SEP: char = '\u{001e}';
const TERMINAL_DIFFTOOLS: &[&str] = &[
    "vimdiff", "vimdiff1", "vimdiff2", "vimdiff3", "nvimdiff", "nvimdiff1", "nvimdiff2", "nvimdiff3", "emerge",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RepoState {
    Normal,
    Detached,
    Merging,
    Rebasing,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Info,
    Ok,
    Warning,
    Error,
    Busy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AheadBehind {
    pub ahead: usize,
    pub behind: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalChanges {
    pub tracked: usize,
    pub untracked: usize,
    pub total: usize,
    pub conflicts: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowStatus {
    pub text: String,
    pub severity: Severity,
    pub can_merge: bool,
    pub can_abort: bool,
}

impl RowStatus {
    pub fn make(text: impl Into<String>, severity: Severity, can_merge: bool, can_abort: bool) -> Self {
        Self {
            text: text.into(),
            severity,
            can_merge,
            can_abort,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushTarget {
    pub remote: String,
    pub remote_branch: String,
    pub set_upstream: bool,
    pub display: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedRefs {
    pub local: Vec<String>,
    pub remote: Vec<String>,
}

pub fn parse_left_right_count(output: &str) -> Option<AheadBehind> {
    let parts: Vec<&str> = output.split_whitespace().collect();
    if parts.len() != 2 {
        return None;
    }
    let ahead = parts[0].parse::<usize>().ok()?;
    let behind = parts[1].parse::<usize>().ok()?;
    Some(AheadBehind { ahead, behind })
}

pub fn format_ahead_behind(counts: Option<&AheadBehind>) -> String {
    match counts {
        Some(c) => format!("↓{}   ↑{}", c.behind, c.ahead),
        None => "–".to_string(),
    }
}

fn is_unmerged_code(code: &str) -> bool {
    matches!(code, "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU")
}

pub fn parse_porcelain(porcelain: &str) -> LocalChanges {
    let lines: Vec<&str> = porcelain.lines().filter(|l| !l.trim().is_empty()).collect();
    let mut untracked = 0;
    let mut conflicts = 0;
    for line in &lines {
        if line.starts_with("??") {
            untracked += 1;
        } else if line.len() >= 2 && is_unmerged_code(&line[..2]) {
            conflicts += 1;
        }
    }
    LocalChanges {
        tracked: lines.len() - untracked,
        untracked,
        total: lines.len(),
        conflicts,
    }
}

pub fn parse_refs(output: &str) -> ParsedRefs {
    let mut local = Vec::new();
    let mut remote = Vec::new();
    for raw in output.lines() {
        let line = raw.trim();
        if let Some(rest) = line.strip_prefix("refs/heads/") {
            local.push(rest.to_string());
        } else if let Some(rest) = line.strip_prefix("refs/remotes/") {
            if rest.contains('/') && !rest.ends_with("/HEAD") {
                remote.push(rest.to_string());
            }
        }
    }
    ParsedRefs { local, remote }
}

pub fn order_sources(local: &[String], remote: &[String], preferred: Option<&str>) -> Vec<String> {
    let mut rem_sorted = remote.to_vec();
    rem_sorted.sort();
    let mut loc_sorted = local.to_vec();
    loc_sorted.sort();

    let mut seen = HashSet::new();
    let mut all = Vec::new();
    for item in rem_sorted.into_iter().chain(loc_sorted) {
        if !item.ends_with("/HEAD") && seen.insert(item.clone()) {
            all.push(item);
        }
    }

    if let Some(pref) = preferred {
        if let Some(pos) = all.iter().position(|s| s == pref) {
            let val = all.remove(pos);
            all.insert(0, val);
        }
    }
    all
}

pub fn resolve_source_ref(source: &str, refs: &ParsedRefs) -> Option<String> {
    if refs.local.iter().any(|s| s == source) {
        Some(format!("refs/heads/{source}"))
    } else if refs.remote.iter().any(|s| s == source) {
        Some(format!("refs/remotes/{source}"))
    } else {
        None
    }
}

fn plural(count: usize, word: &str) -> String {
    if count == 1 {
        format!("1 {word}")
    } else {
        format!("{count} {word}s")
    }
}

pub struct RepoSnapshot<'a> {
    pub state: RepoState,
    pub source: Option<&'a str>,
    pub source_exists: bool,
    pub counts: Option<&'a AheadBehind>,
    pub changed_files: usize,
    pub conflicts: usize,
}

pub fn status_for(s: RepoSnapshot<'_>) -> RowStatus {
    match s.state {
        RepoState::Detached => {
            return RowStatus::make("Detached HEAD: check out a branch first", Severity::Warning, false, false);
        }
        RepoState::Merging => {
            return if s.conflicts > 0 {
                RowStatus::make(
                    format!("Merge in progress: {} to resolve, or abort", plural(s.conflicts, "conflicted file")),
                    Severity::Warning,
                    false,
                    true,
                )
            } else {
                RowStatus::make("Merge in progress: commit it, or abort", Severity::Warning, false, true)
            };
        }
        RepoState::Rebasing => return RowStatus::make("Rebase in progress", Severity::Warning, false, false),
        RepoState::Other => {
            return RowStatus::make("Cherry-pick or revert in progress", Severity::Warning, false, false);
        }
        RepoState::Normal => {}
    }

    let source = match s.source.map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => v,
        None => return RowStatus::make("Choose a branch to merge from", Severity::Info, false, false),
    };

    if !s.source_exists {
        return RowStatus::make(
            format!("'{source}' not found: fetch, or pick another branch"),
            Severity::Error,
            false,
            false,
        );
    }

    let counts = match s.counts {
        Some(c) => c,
        None => return RowStatus::make(format!("Couldn't compare with '{source}'"), Severity::Error, false, false),
    };

    if counts.behind == 0 {
        return RowStatus::make(format!("Up to date with '{source}'"), Severity::Ok, false, false);
    }

    if s.changed_files > 0 {
        return RowStatus::make(
            format!(
                "{} to merge · {}, stashed if needed",
                plural(counts.behind, "commit"),
                plural(s.changed_files, "local change")
            ),
            Severity::Warning,
            true,
            false,
        );
    }

    RowStatus::make(format!("{} to merge", plural(counts.behind, "commit")), Severity::Info, true, false)
}

pub fn group_by_source<T>(items: Vec<T>, mut get_source: impl FnMut(&T) -> Option<String>) -> BTreeMap<String, Vec<T>> {
    let mut groups: BTreeMap<String, Vec<T>> = BTreeMap::new();
    for item in items {
        if let Some(src) = get_source(&item).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            groups.entry(src).or_default().push(item);
        }
    }
    groups
}

pub fn summarize_git_error(stdout: &str, stderr: &str, exit_code: i32) -> String {
    let lines: Vec<&str> = stderr
        .lines()
        .chain(stdout.lines())
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("hint:") && *l != "Done" && !l.starts_with("To "))
        .collect();

    for line in lines.iter().rev() {
        if line.starts_with("fatal:")
            || line.starts_with("error:")
            || line.starts_with("husky")
            || line.starts_with("CONFLICT")
        {
            return (*line).to_string();
        }
    }
    lines
        .first()
        .map(|s| (*s).to_string())
        .unwrap_or_else(|| format!("git exited with code {exit_code}"))
}

// ---------------------------------------------------------------------------
// Commit logic
// ---------------------------------------------------------------------------

pub fn can_commit(state: RepoState, changes: &LocalChanges) -> bool {
    state == RepoState::Normal && changes.total > 0
}

pub fn commit_button_text(changes: &LocalChanges) -> String {
    if changes.total > 0 {
        format!("Commit ({})", changes.total)
    } else {
        "Commit".to_string()
    }
}

pub fn null_device() -> &'static str {
    if cfg!(windows) { "NUL" } else { "/dev/null" }
}

pub struct GitCmdSpec {
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

pub struct CommitPlan {
    pub stage: GitCmdSpec,
    pub check_staged: GitCmdSpec,
    pub commit: GitCmdSpec,
}

pub fn commit_plan_with_options(
    message: &str,
    bypass_hooks: bool,
    amend: bool,
    paths: Option<&[String]>,
    dev_null: &str,
) -> CommitPlan {
    let mut commit_args = Vec::new();
    let mut env = Vec::new();
    if bypass_hooks {
        commit_args.push("-c".to_string());
        commit_args.push(format!("core.hooksPath={dev_null}"));
        env.push(("HUSKY".to_string(), "0".to_string()));
    }
    commit_args.push("commit".to_string());
    if bypass_hooks {
        commit_args.push("--no-verify".to_string());
    }
    if amend {
        commit_args.push("--amend".to_string());
    }
    commit_args.push("-m".to_string());
    commit_args.push(message.to_string());

    let mut stage_args = vec!["add".to_string()];
    match paths {
        Some(list) if !list.is_empty() => {
            stage_args.push("-A".to_string());
            stage_args.push("--".to_string());
            stage_args.extend(list.iter().cloned());
        }
        _ => stage_args.push("--all".to_string()),
    }

    CommitPlan {
        stage: GitCmdSpec {
            args: stage_args,
            env: Vec::new(),
        },
        check_staged: GitCmdSpec {
            args: vec!["diff".to_string(), "--cached".to_string(), "--quiet".to_string()],
            env: Vec::new(),
        },
        commit: GitCmdSpec { args: commit_args, env },
    }
}

pub fn commit_plan(message: &str, bypass_hooks: bool, dev_null: &str) -> CommitPlan {
    commit_plan_with_options(message, bypass_hooks, false, None, dev_null)
}

pub fn parse_commit_hash(stdout: &str) -> Option<String> {
    for raw in stdout.lines() {
        let line = raw.trim();
        if !line.starts_with('[') {
            continue;
        }
        if let Some(close) = line.find(']') {
            let inside = &line[1..close];
            if let Some(token) = inside.split_whitespace().last() {
                if (7..=40).contains(&token.len()) && token.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()) {
                    return Some(token.to_string());
                }
            }
        }
    }
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CommitOutcome {
    Committed { hash: Option<String>, summary: String },
    Nothing,
    Failed { step: String, message: String, detail: String },
}

pub fn commit_status(outcome: &CommitOutcome, bypass_hooks: bool) -> RowStatus {
    match outcome {
        CommitOutcome::Committed { hash, summary } => {
            let prefix = match hash {
                Some(h) => format!("Committed {h}"),
                None => "Committed".to_string(),
            };
            RowStatus::make(format!("{prefix}: {summary}"), Severity::Ok, false, false)
        }
        CommitOutcome::Nothing => RowStatus::make("Nothing to commit", Severity::Info, false, false),
        CommitOutcome::Failed { step, message, .. } => {
            let hint = if step == "commit" && !bypass_hooks {
                " (if a hook rejected it, enable Bypass Git hooks)"
            } else {
                ""
            };
            RowStatus::make(format!("Commit failed: {message}{hint}"), Severity::Error, false, false)
        }
    }
}

pub fn commit_report(results: &[(String, CommitOutcome)]) -> String {
    results
        .iter()
        .map(|(name, outcome)| match outcome {
            CommitOutcome::Committed { hash, .. } => match hash {
                Some(h) => format!("{name}: committed {h}"),
                None => format!("{name}: committed"),
            },
            CommitOutcome::Nothing => format!("{name}: nothing to commit"),
            CommitOutcome::Failed { message, .. } => format!("{name}: failed, {message}"),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ---------------------------------------------------------------------------
// Push logic
// ---------------------------------------------------------------------------

pub fn push_target(
    branch: Option<&str>,
    upstream_remote: Option<&str>,
    upstream_branch: Option<&str>,
    remotes: &[String],
) -> Option<PushTarget> {
    let branch = branch.map(str::trim).filter(|s| !s.is_empty())?;
    if let (Some(ur), Some(ub)) = (
        upstream_remote.map(str::trim).filter(|s| !s.is_empty()),
        upstream_branch.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        return Some(PushTarget {
            remote: ur.to_string(),
            remote_branch: ub.to_string(),
            set_upstream: false,
            display: format!("{ur}/{ub}"),
        });
    }
    let remote = if remotes.iter().any(|r| r == "origin") {
        "origin".to_string()
    } else if remotes.len() == 1 {
        remotes[0].clone()
    } else {
        return None;
    };
    Some(PushTarget {
        display: format!("{remote}/{branch}"),
        remote,
        remote_branch: branch.to_string(),
        set_upstream: true,
    })
}

pub fn can_push(state: RepoState, target: Option<&PushTarget>, ahead: usize) -> bool {
    match target {
        Some(t) => state == RepoState::Normal && (t.set_upstream || ahead > 0),
        None => false,
    }
}

pub fn push_button_text(target: Option<&PushTarget>, ahead: usize) -> String {
    match target {
        None => "Push".to_string(),
        Some(_) if ahead > 0 => format!("Push (↑{ahead})"),
        Some(t) if t.set_upstream => "Push (new)".to_string(),
        Some(_) => "Push".to_string(),
    }
}

pub fn push_invocation(target: &PushTarget, bypass_hooks: bool, dev_null: &str) -> GitCmdSpec {
    let mut args = Vec::new();
    let mut env = Vec::new();
    if bypass_hooks {
        args.push("-c".to_string());
        args.push(format!("core.hooksPath={dev_null}"));
        env.push(("HUSKY".to_string(), "0".to_string()));
    }
    args.push("push".to_string());
    args.push("--porcelain".to_string());
    if bypass_hooks {
        args.push("--no-verify".to_string());
    }
    if target.set_upstream {
        args.push("--set-upstream".to_string());
    }
    args.push(target.remote.clone());
    args.push(format!("HEAD:refs/heads/{}", target.remote_branch));
    GitCmdSpec { args, env }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PushOutcome {
    Pushed { target: String, range: Option<String> },
    UpToDate,
    Rejected { message: String, detail: String },
    Failed { message: String, detail: String },
}

fn extract_between(text: &str, open: char, close: char) -> Option<String> {
    let start = text.find(open)? + open.len_utf8();
    let end = text[start..].find(close)? + start;
    Some(text[start..end].to_string())
}

pub fn parse_push_result(exit_code: i32, stdout: &str, stderr: &str, target: &PushTarget) -> PushOutcome {
    let detail = [stdout.trim(), stderr.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");

    let ref_line = stdout
        .lines()
        .map(|l| l.split('\t').collect::<Vec<_>>())
        .find(|parts| parts.len() >= 3 && parts[0].len() == 1);

    if let Some(parts) = ref_line {
        let flag = parts[0];
        let summary = parts[2].trim();
        if flag == "=" {
            return PushOutcome::UpToDate;
        }
        if flag == "!" {
            let bracket = extract_between(summary, '[', ']')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "rejected".to_string());
            let combined = format!("{stdout}\n{stderr}");
            let reason = extract_between(&combined, '(', ')')
                .map(|r| format!(" ({r})"))
                .unwrap_or_default();
            return PushOutcome::Rejected {
                message: format!("{bracket}{reason}"),
                detail,
            };
        }
        if (flag == " " || flag == "*" || flag == "+") && exit_code == 0 {
            return PushOutcome::Pushed {
                target: target.display.clone(),
                range: if summary.contains("..") { Some(summary.to_string()) } else { None },
            };
        }
    }

    if exit_code == 0 {
        return PushOutcome::Pushed {
            target: target.display.clone(),
            range: None,
        };
    }

    PushOutcome::Failed {
        message: summarize_git_error(stdout, stderr, exit_code),
        detail,
    }
}

pub fn push_status(outcome: &PushOutcome, bypass_hooks: bool) -> RowStatus {
    match outcome {
        PushOutcome::Pushed { target, range } => {
            let suffix = range.as_ref().map(|r| format!(" ({r})")).unwrap_or_default();
            RowStatus::make(format!("Pushed to {target}{suffix}"), Severity::Ok, false, false)
        }
        PushOutcome::UpToDate => RowStatus::make("Already pushed", Severity::Info, false, false),
        PushOutcome::Rejected { message, .. } => {
            RowStatus::make(format!("Push rejected: {message}, merge or pull first"), Severity::Error, false, false)
        }
        PushOutcome::Failed { message, .. } => {
            let hint = if !bypass_hooks {
                " (if a hook rejected it, enable Bypass hooks on push)"
            } else {
                ""
            };
            RowStatus::make(format!("Push failed: {message}{hint}"), Severity::Error, false, false)
        }
    }
}

pub fn push_report(results: &[(String, PushOutcome)]) -> String {
    results
        .iter()
        .map(|(name, outcome)| match outcome {
            PushOutcome::Pushed { target, .. } => format!("{name}: pushed to {target}"),
            PushOutcome::UpToDate => format!("{name}: already pushed"),
            PushOutcome::Rejected { message, .. } => format!("{name}: rejected, {message}"),
            PushOutcome::Failed { message, .. } => format!("{name}: failed, {message}"),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ---------------------------------------------------------------------------
// Log & Patch logic
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub hash: String,
    pub short_hash: String,
    pub author_name: String,
    pub author_email: String,
    pub author_date: String,
    pub committer_name: String,
    pub refs: Vec<String>,
    pub subject: String,
    pub ref_kind: String,
}

pub fn log_arguments(scope: &str, limit: usize) -> Vec<String> {
    let revisions: &[&str] = match scope {
        "CURRENT" => &["HEAD"],
        "LOCAL" => &["--branches", "HEAD"],
        "REMOTE" => &["--remotes"],
        _ => &["--branches", "--remotes", "--tags", "HEAD"],
    };
    let mut args = vec![
        "log".to_string(),
        "--date-order".to_string(),
        "--date=iso-strict".to_string(),
        "-n".to_string(),
        limit.to_string(),
        "--decorate=short".to_string(),
        "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%cn%x1f%D%x1f%s%x1e".to_string(),
    ];
    args.extend(revisions.iter().map(|s| (*s).to_string()));
    args.push("--".to_string());
    args
}

pub fn parse_log(output: &str, remotes: &[String]) -> Vec<LogEntry> {
    let mut entries = Vec::new();
    for raw in output.split(RECORD_SEP) {
        let cleaned = raw.trim_matches(|c| c == '\r' || c == '\n');
        if cleaned.is_empty() {
            continue;
        }
        let parts: Vec<&str> = cleaned.split(FIELD_SEP).collect();
        if parts.len() < 8 || parts[0].trim().is_empty() {
            continue;
        }
        let refs: Vec<String> = parts[6]
            .split(", ")
            .map(|r| r.strip_prefix("HEAD -> ").unwrap_or(r).trim())
            .filter(|r| !r.is_empty() && *r != "HEAD")
            .map(str::to_string)
            .collect();
        let ref_kind = ref_kind_for(&refs, remotes);
        let date_clean = parts[4].replace('T', " ");
        let author_date: String = date_clean.chars().take(19).collect();
        entries.push(LogEntry {
            hash: parts[0].trim().to_string(),
            short_hash: parts[1].to_string(),
            author_name: parts[2].to_string(),
            author_email: parts[3].to_string(),
            author_date,
            committer_name: parts[5].to_string(),
            refs,
            subject: parts[7..].join(&FIELD_SEP.to_string()),
            ref_kind,
        });
    }
    entries
}

pub fn ref_kind_for(refs: &[String], remotes: &[String]) -> String {
    let branches: Vec<&String> = refs.iter().filter(|r| !r.starts_with("tag:")).collect();
    let has_remote = branches
        .iter()
        .any(|rf| remotes.iter().any(|rem| rf.starts_with(&format!("{rem}/"))));
    let has_local = branches
        .iter()
        .any(|rf| remotes.iter().all(|rem| !rf.starts_with(&format!("{rem}/"))));
    match (has_local, has_remote) {
        (true, true) => "local + remote".to_string(),
        (true, false) => "local".to_string(),
        (false, true) => "remote".to_string(),
        (false, false) => String::new(),
    }
}

pub fn patch_file_name(short_hash: &str, subject: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in subject.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let trimmed = slug.trim_matches('-');
    let capped: String = trimmed.chars().take(50).collect();
    let clean = capped.trim_end_matches('-');
    if clean.is_empty() {
        format!("{short_hash}.patch")
    } else {
        format!("{short_hash}-{clean}.patch")
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub status: String,
    pub path: String,
    pub old_path: String,
    pub label: String,
}

pub fn changed_files_arguments(hash: &str) -> Vec<String> {
    vec![
        "-c".to_string(),
        "core.quotePath=false".to_string(),
        "show".to_string(),
        "--no-color".to_string(),
        "--format=%P".to_string(),
        "--name-status".to_string(),
        "-M".to_string(),
        "--first-parent".to_string(),
        "-m".to_string(),
        hash.to_string(),
    ]
}

pub fn parse_changed_files(output: &str) -> (String, Vec<ChangedFile>) {
    let mut lines = output.lines();
    let first_line = lines.next().unwrap_or("").trim();
    let parent = first_line
        .split(' ')
        .find(|p| !p.is_empty())
        .unwrap_or(EMPTY_TREE)
        .to_string();

    let mut files = Vec::new();
    let mut seen = HashSet::new();
    for line in lines {
        if line.trim().is_empty() {
            continue;
        }
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 2 || parts[0].is_empty() {
            continue;
        }
        let status_char = parts[0].chars().next().unwrap();
        let status = status_char.to_string();
        let is_rename_or_copy = (status_char == 'R' || status_char == 'C') && parts.len() >= 3;
        let old_path = parts[1].to_string();
        let file_path = if is_rename_or_copy {
            parts[2].to_string()
        } else {
            parts[1].to_string()
        };
        let key = format!("{status}\t{old_path}\t{file_path}");
        if !seen.insert(key) {
            continue;
        }
        let label = if old_path != file_path {
            format!("{status}  {old_path} → {file_path}")
        } else {
            format!("{status}  {file_path}")
        };
        files.push(ChangedFile {
            status,
            path: file_path,
            old_path,
            label,
        });
    }
    (parent, files)
}

pub fn difftool_mode(gui_tool: Option<&str>, tool: Option<&str>) -> Option<Vec<&'static str>> {
    if let Some(g) = gui_tool.map(str::trim).filter(|s| !s.is_empty()) {
        if !TERMINAL_DIFFTOOLS.contains(&g) {
            return Some(vec!["--gui"]);
        }
    }
    if let Some(t) = tool.map(str::trim).filter(|s| !s.is_empty()) {
        if !TERMINAL_DIFFTOOLS.contains(&t) {
            return Some(Vec::new());
        }
    }
    None
}

pub fn difftool_arguments(mode: &[&str], parent: &str, hash: &str, old_path: &str, path: &str) -> Vec<String> {
    let mut args = vec![
        "difftool".to_string(),
        "--no-prompt".to_string(),
        "--no-symlinks".to_string(),
    ];
    args.extend(mode.iter().map(|s| (*s).to_string()));
    args.extend([
        "-M".to_string(),
        parent.to_string(),
        hash.to_string(),
        "--".to_string(),
        old_path.to_string(),
    ]);
    if path != old_path {
        args.push(path.to_string());
    }
    args
}
