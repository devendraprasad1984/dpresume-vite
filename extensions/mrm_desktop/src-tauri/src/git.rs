use crate::logic::{
    self, AheadBehind, ChangedFile, CommitOutcome, LocalChanges, LogEntry, PushOutcome, PushTarget, RepoSnapshot,
    RepoState, RowStatus,
};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "build",
    "dist",
    ".next",
    ".nuxt",
    ".gradle",
    ".venv",
    "venv",
    "__pycache__",
    ".cache",
    ".idea",
    ".vscode",
];

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

fn augmented_path() -> String {
    let existing = std::env::var("PATH").unwrap_or_default();
    #[cfg(target_os = "macos")]
    {
        let extras = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
        let mut parts: Vec<String> = extras.iter().map(|s| (*s).to_string()).collect();
        if !existing.is_empty() {
            parts.push(existing);
        }
        return parts.join(":");
    }
    #[cfg(not(target_os = "macos"))]
    existing
}

pub fn run_git(cwd: &Path, args: &[String], extra_env: &[(String, String)], read_only: bool) -> GitOutput {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .args(args)
        .env("PATH", augmented_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_MERGE_AUTOEDIT", "no")
        .env("LC_ALL", "C");

    if read_only {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }
    for (k, v) in extra_env {
        cmd.env(k, v);
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    match cmd.output() {
        Ok(out) => GitOutput {
            code: out.status.code().unwrap_or(1),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        },
        Err(err) => GitOutput {
            code: 1,
            stdout: String::new(),
            stderr: err.to_string(),
        },
    }
}

fn run_git_strs(cwd: &Path, args: &[&str], read_only: bool) -> GitOutput {
    let owned: Vec<String> = args.iter().map(|s| (*s).to_string()).collect();
    run_git(cwd, &owned, &[], read_only)
}

pub fn discover_repos(roots: &[String], max_depth: usize) -> Vec<String> {
    let mut found = BTreeSet::new();

    fn walk(dir: &Path, depth: usize, max_depth: usize, found: &mut BTreeSet<String>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut subdirs = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name == ".git" {
                let resolved = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
                found.insert(resolved.to_string_lossy().into_owned());
                return;
            }
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() && !ft.is_symlink() {
                let name_str = name.to_string_lossy();
                if !name_str.starts_with('.') && !SKIP_DIRS.contains(&name_str.as_ref()) {
                    subdirs.push(entry.path());
                }
            }
        }
        if depth >= max_depth {
            return;
        }
        for sub in subdirs {
            walk(&sub, depth + 1, max_depth, found);
        }
    }

    for r in roots {
        if r.trim().is_empty() {
            continue;
        }
        let p = Path::new(r);
        if p.exists() {
            walk(p, 0, max_depth, &mut found);
        }
    }

    let mut result: Vec<String> = found.into_iter().collect();
    result.sort_by(|a, b| {
        let na = Path::new(a).file_name().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        let nb = Path::new(b).file_name().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        na.cmp(&nb).then_with(|| a.cmp(b))
    });
    result
}

pub fn read_repo_state(repo_root: &Path) -> RepoState {
    let markers = ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD"];
    let mut args = vec!["rev-parse"];
    for m in &markers {
        args.push("--git-path");
        args.push(m);
    }
    let out = run_git_strs(repo_root, &args, true);
    let paths: Vec<&str> = out.stdout.lines().filter(|l| !l.trim().is_empty()).collect();
    let exists = |idx: usize| paths.get(idx).is_some_and(|p| repo_root.join(p.trim()).exists());
    if exists(0) {
        RepoState::Merging
    } else if exists(1) || exists(2) {
        RepoState::Rebasing
    } else if exists(3) || exists(4) {
        RepoState::Other
    } else {
        RepoState::Normal
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInspection {
    pub id: String,
    pub name: String,
    pub root: String,
    pub branch: Option<String>,
    pub branch_display: String,
    pub state: RepoState,
    pub source: String,
    pub sources: Vec<String>,
    pub counts: Option<AheadBehind>,
    pub counts_text: String,
    pub changes: LocalChanges,
    pub status: RowStatus,
    pub can_commit: bool,
    pub commit_text: String,
    pub push_target: Option<PushTarget>,
    pub push_ahead: usize,
    pub can_push: bool,
    pub push_text: String,
    pub remotes: Vec<String>,
}

pub fn inspect_repo(repo_root: &str, source: Option<&str>, preferred: Option<&str>) -> RepoInspection {
    let root = Path::new(repo_root);
    let head_res = run_git_strs(root, &["symbolic-ref", "-q", "--short", "HEAD"], true);
    let rev_res = run_git_strs(root, &["rev-parse", "--short=8", "HEAD"], true);
    let state = read_repo_state(root);
    let refs_res = run_git_strs(root, &["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"], true);
    let status_res = run_git_strs(root, &["status", "--porcelain", "--untracked-files=normal"], true);
    let upstream_res = run_git_strs(root, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], true);
    let remotes_res = run_git_strs(root, &["remote"], true);

    let branch = if head_res.code == 0 {
        let b = head_res.stdout.trim();
        if b.is_empty() { None } else { Some(b.to_string()) }
    } else {
        None
    };
    let detached_rev = if rev_res.code == 0 { rev_res.stdout.trim() } else { "?" };
    let branch_display = branch.clone().unwrap_or_else(|| format!("detached at {detached_rev}"));
    let effective_state = if branch.is_some() || state != RepoState::Normal {
        state
    } else {
        RepoState::Detached
    };

    let refs = logic::parse_refs(&refs_res.stdout);
    let changes = logic::parse_porcelain(&status_res.stdout);
    let trimmed_source = source.map(str::trim).unwrap_or("").to_string();
    let source_ref = if trimmed_source.is_empty() {
        None
    } else {
        logic::resolve_source_ref(&trimmed_source, &refs)
    };

    let counts = if branch.is_some() && effective_state == RepoState::Normal {
        source_ref.as_ref().and_then(|sref| {
            let range = format!("HEAD...{sref}");
            let res = run_git_strs(root, &["rev-list", "--left-right", "--count", &range], true);
            if res.code == 0 {
                logic::parse_left_right_count(&res.stdout)
            } else {
                None
            }
        })
    } else {
        None
    };

    let remotes: Vec<String> = if remotes_res.code == 0 {
        remotes_res
            .stdout
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    } else {
        Vec::new()
    };

    let mut upstream_remote = None;
    let mut upstream_branch = None;
    if upstream_res.code == 0 {
        let full = upstream_res.stdout.trim();
        let mut sorted_remotes = remotes.clone();
        sorted_remotes.sort_by_key(|r| std::cmp::Reverse(r.len()));
        if let Some(matched) = sorted_remotes.into_iter().find(|r| full.starts_with(&format!("{r}/"))) {
            upstream_branch = Some(full[matched.len() + 1..].to_string());
            upstream_remote = Some(matched);
        }
    }

    let push_target = logic::push_target(
        branch.as_deref(),
        upstream_remote.as_deref(),
        upstream_branch.as_deref(),
        &remotes,
    );

    let mut push_ahead = 0;
    if let Some(ref t) = push_target {
        if !t.set_upstream {
            let rev_range = format!("refs/remotes/{}/{}..HEAD", t.remote, t.remote_branch);
            let ahead_res = run_git_strs(root, &["rev-list", "--count", &rev_range], true);
            if ahead_res.code == 0 {
                if let Ok(n) = ahead_res.stdout.trim().parse::<usize>() {
                    push_ahead = n;
                }
            }
        }
    }

    let status = logic::status_for(RepoSnapshot {
        state: effective_state,
        source: if trimmed_source.is_empty() { None } else { Some(&trimmed_source) },
        source_exists: source_ref.is_some(),
        counts: counts.as_ref(),
        changed_files: changes.tracked,
        conflicts: changes.conflicts,
    });

    let can_commit_flag = logic::can_commit(effective_state, &changes);
    let can_push_flag = logic::can_push(effective_state, push_target.as_ref(), push_ahead);
    let counts_text = logic::format_ahead_behind(counts.as_ref());
    let commit_text = logic::commit_button_text(&changes);
    let push_text = logic::push_button_text(push_target.as_ref(), push_ahead);

    RepoInspection {
        id: repo_root.to_string(),
        name: root.file_name().and_then(|s| s.to_str()).unwrap_or(repo_root).to_string(),
        root: repo_root.to_string(),
        branch,
        branch_display,
        state: effective_state,
        source: trimmed_source,
        sources: logic::order_sources(&refs.local, &refs.remote, preferred),
        counts,
        counts_text,
        changes,
        status,
        can_commit: can_commit_flag,
        commit_text,
        push_target,
        push_ahead,
        can_push: can_push_flag,
        push_text,
        remotes,
    }
}

pub fn inspect_many(
    repo_roots: &[String],
    row_sources: &HashMap<String, String>,
    default_source: &str,
) -> Vec<RepoInspection> {
    std::thread::scope(|s| {
        let handles: Vec<_> = repo_roots
            .iter()
            .map(|r| {
                let src = row_sources.get(r).map(String::as_str).unwrap_or(default_source);
                s.spawn(move || inspect_repo(r, Some(src), Some(default_source)))
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SimpleOutcome {
    pub ok: bool,
    pub message: String,
}

pub fn fetch_repo(repo_root: &str) -> SimpleOutcome {
    let res = run_git_strs(Path::new(repo_root), &["fetch", "--all", "--prune"], false);
    if res.code == 0 {
        SimpleOutcome {
            ok: true,
            message: "Fetched".to_string(),
        }
    } else {
        SimpleOutcome {
            ok: false,
            message: logic::summarize_git_error(&res.stdout, &res.stderr, res.code),
        }
    }
}

pub fn merge_repo(repo_root: &str, source: &str) -> (&'static str, String) {
    let trimmed = source.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return ("failed", format!("Invalid branch name '{source}'"));
    }
    let root = Path::new(repo_root);
    let res = run_git_strs(root, &["merge", "--autostash", "--no-edit", trimmed], false);
    if res.code == 0 {
        let msg = res.stdout.trim().lines().last().unwrap_or("Merged").to_string();
        return ("merged", msg);
    }
    let porcelain = run_git_strs(root, &["status", "--porcelain", "--untracked-files=no"], true);
    let summary = logic::summarize_git_error(&res.stdout, &res.stderr, res.code);
    if logic::parse_porcelain(&porcelain.stdout).conflicts > 0 {
        ("conflicts", summary)
    } else {
        ("failed", summary)
    }
}

pub fn abort_merge(repo_root: &str) -> SimpleOutcome {
    let res = run_git_strs(Path::new(repo_root), &["merge", "--abort"], false);
    if res.code == 0 {
        SimpleOutcome {
            ok: true,
            message: "Merge aborted".to_string(),
        }
    } else {
        SimpleOutcome {
            ok: false,
            message: logic::summarize_git_error(&res.stdout, &res.stderr, res.code),
        }
    }
}

pub fn commit_repo(repo_root: &str, message: &str, bypass_hooks: bool) -> CommitOutcome {
    commit_repo_with_options(repo_root, message, bypass_hooks, false, None)
}

pub fn commit_repo_with_options(
    repo_root: &str,
    message: &str,
    bypass_hooks: bool,
    amend: bool,
    paths: Option<&[String]>,
) -> CommitOutcome {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return CommitOutcome::Failed {
            step: "message".to_string(),
            message: "Commit message is empty".to_string(),
            detail: String::new(),
        };
    }
    let root = Path::new(repo_root);
    let plan = logic::commit_plan_with_options(trimmed, bypass_hooks, amend, paths, logic::null_device());

    let staged = run_git(root, &plan.stage.args, &plan.stage.env, false);
    if staged.code != 0 {
        return CommitOutcome::Failed {
            step: "add".to_string(),
            message: logic::summarize_git_error(&staged.stdout, &staged.stderr, staged.code),
            detail: [staged.stdout.trim(), staged.stderr.trim()]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n"),
        };
    }

    if !amend {
        let check = run_git(root, &plan.check_staged.args, &plan.check_staged.env, false);
        if check.code == 0 {
            return CommitOutcome::Nothing;
        }
        if check.code != 1 {
            return CommitOutcome::Failed {
                step: "diff".to_string(),
                message: logic::summarize_git_error(&check.stdout, &check.stderr, check.code),
                detail: [check.stdout.trim(), check.stderr.trim()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n"),
            };
        }
    }

    let commit_res = run_git(root, &plan.commit.args, &plan.commit.env, false);
    if commit_res.code != 0 {
        return CommitOutcome::Failed {
            step: "commit".to_string(),
            message: logic::summarize_git_error(&commit_res.stdout, &commit_res.stderr, commit_res.code),
            detail: [commit_res.stdout.trim(), commit_res.stderr.trim()]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n"),
        };
    }

    let first_line = trimmed.lines().next().unwrap_or(trimmed).to_string();
    CommitOutcome::Committed {
        hash: logic::parse_commit_hash(&commit_res.stdout),
        summary: first_line,
    }
}

pub fn push_repo(repo_root: &str, target: &PushTarget, bypass_hooks: bool) -> PushOutcome {
    let spec = logic::push_invocation(target, bypass_hooks, logic::null_device());
    let res = run_git(Path::new(repo_root), &spec.args, &spec.env, false);
    logic::parse_push_result(res.code, &res.stdout, &res.stderr, target)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogResponse {
    pub entries: Vec<LogEntry>,
    pub remotes: Vec<String>,
}

pub fn read_log(repo_root: &str, scope: &str, limit: usize) -> Result<LogResponse, String> {
    let root = Path::new(repo_root);
    let args = logic::log_arguments(scope, limit);
    let log_res = run_git(root, &args, &[], true);
    if log_res.code != 0 {
        return Err(logic::summarize_git_error(&log_res.stdout, &log_res.stderr, log_res.code));
    }
    let remotes_res = run_git_strs(root, &["remote"], true);
    let remotes: Vec<String> = if remotes_res.code == 0 {
        remotes_res
            .stdout
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect()
    } else {
        Vec::new()
    };
    let entries = logic::parse_log(&log_res.stdout, &remotes);
    Ok(LogResponse { entries, remotes })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetailResponse {
    pub details: String,
    pub parent: String,
    pub files: Vec<ChangedFile>,
}

pub fn read_commit_detail(repo_root: &str, hash: &str) -> CommitDetailResponse {
    let root = Path::new(repo_root);
    let show_res = run_git_strs(
        root,
        &[
            "-c",
            "core.quotePath=false",
            "show",
            "--stat",
            "--no-color",
            "--format=commit %H%nRefs:      %D%nAuthor:    %an <%ae>%nDate:      %ad%nCommitter: %cn <%ce>%nDate:      %cd%n%n%B",
            "--date=iso",
            hash,
        ],
        true,
    );
    let files_args = logic::changed_files_arguments(hash);
    let files_res = run_git(root, &files_args, &[], true);
    let details = if show_res.code == 0 { show_res.stdout } else { show_res.stderr };
    let (parent, files) = if files_res.code == 0 {
        logic::parse_changed_files(&files_res.stdout)
    } else {
        (logic::EMPTY_TREE.to_string(), Vec::new())
    };
    CommitDetailResponse { details, parent, files }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiffDetailResponse {
    pub diff: String,
    pub before: String,
    pub after: String,
    pub binary: bool,
}

pub fn read_file_diff_detail(
    repo_root: &str,
    parent: &str,
    hash: &str,
    status: &str,
    old_path: &str,
    path: &str,
) -> Result<FileDiffDetailResponse, String> {
    let root = Path::new(repo_root);
    let rev_parent = if parent.trim().is_empty() { logic::EMPTY_TREE } else { parent.trim() };
    let mut diff_args = vec![
        "-c".to_string(),
        "core.quotePath=false".to_string(),
        "diff".to_string(),
        "--no-color".to_string(),
        "-M".to_string(),
        rev_parent.to_string(),
        hash.to_string(),
        "--".to_string(),
    ];
    if !old_path.is_empty() {
        diff_args.push(old_path.to_string());
    }
    if !path.is_empty() && path != old_path {
        diff_args.push(path.to_string());
    }

    let diff_res = run_git(root, &diff_args, &[], true);
    if diff_res.code != 0 {
        return Err(logic::summarize_git_error(&diff_res.stdout, &diff_res.stderr, diff_res.code));
    }

    let read_blob = |rev: &str, file_path: &str, should_read: bool| -> String {
        if !should_read || file_path.is_empty() {
            return String::new();
        }
        let spec = format!("{rev}:{file_path}");
        let res = run_git_strs(root, &["cat-file", "-p", &spec], true);
        if res.code == 0 { res.stdout } else { String::new() }
    };

    let before = read_blob(rev_parent, old_path, status != "A" && rev_parent != logic::EMPTY_TREE);
    let after = read_blob(hash, path, status != "D");
    let binary = before.contains('\0')
        || after.contains('\0')
        || diff_res.stdout.lines().any(|l| l.starts_with("Binary files "));

    Ok(FileDiffDetailResponse {
        diff: diff_res.stdout,
        before: if binary { String::new() } else { before },
        after: if binary { String::new() } else { after },
        binary,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DifftoolResponse {
    pub launched: bool,
    pub reason: Option<String>,
}

pub fn launch_difftool(repo_root: &str, parent: &str, hash: &str, old_path: &str, path: &str) -> DifftoolResponse {
    let root = Path::new(repo_root);
    let gui_res = run_git_strs(root, &["config", "--get", "diff.guitool"], true);
    let tool_res = run_git_strs(root, &["config", "--get", "diff.tool"], true);
    let gui_opt = if gui_res.code == 0 { Some(gui_res.stdout.trim()) } else { None };
    let tool_opt = if tool_res.code == 0 { Some(tool_res.stdout.trim()) } else { None };

    let Some(mode) = logic::difftool_mode(gui_opt, tool_opt) else {
        return DifftoolResponse {
            launched: false,
            reason: Some("No GUI difftool configured".to_string()),
        };
    };

    let args = logic::difftool_arguments(&mode, parent, hash, old_path, path);
    let mut cmd = Command::new("git");
    cmd.current_dir(root)
        .args(&args)
        .env("PATH", augmented_path())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let Ok(mut child) = cmd.spawn() else {
        return DifftoolResponse {
            launched: false,
            reason: Some("Failed to spawn git difftool".to_string()),
        };
    };

    let start = Instant::now();
    while start.elapsed() < Duration::from_millis(1200) {
        match child.try_wait() {
            Ok(Some(status)) => {
                if status.success() {
                    return DifftoolResponse {
                        launched: true,
                        reason: None,
                    };
                }
                let mut err_buf = String::new();
                if let Some(mut se) = child.stderr.take() {
                    use std::io::Read;
                    let _ = se.read_to_string(&mut err_buf);
                }
                let msg = err_buf.trim().to_string();
                return DifftoolResponse {
                    launched: false,
                    reason: Some(if msg.is_empty() {
                        format!("difftool exited {}", status.code().unwrap_or(1))
                    } else {
                        msg
                    }),
                };
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(60)),
            Err(e) => {
                return DifftoolResponse {
                    launched: false,
                    reason: Some(e.to_string()),
                };
            }
        }
    }

    DifftoolResponse {
        launched: true,
        reason: None,
    }
}

pub fn build_patch(repo_root: &str, hashes: &[String]) -> Result<String, String> {
    let root = Path::new(repo_root);
    let mut parts = Vec::new();
    for hash in hashes {
        let res = run_git_strs(root, &["show", "--no-color", "--format=email", "--binary", "--patch", hash], true);
        if res.code != 0 {
            let short: String = hash.chars().take(7).collect();
            return Err(format!(
                "Patch failed for {short}: {}",
                logic::summarize_git_error(&res.stdout, &res.stderr, res.code)
            ));
        }
        parts.push(res.stdout);
    }
    Ok(parts.join("\n"))
}

pub fn default_workspace_roots() -> Vec<String> {
    if let Ok(cwd) = std::env::current_dir() {
        let s = cwd.to_string_lossy().into_owned();
        if s != "/" && !discover_repos(std::slice::from_ref(&s), 4).is_empty() {
            return vec![s];
        }
    }
    let recent = crate::state::load_recent_workspaces();
    if let Some(first) = recent.into_iter().next() {
        let existing: Vec<String> = first.into_iter().filter(|p| Path::new(p).exists()).collect();
        if !existing.is_empty() {
            return existing;
        }
    }
    Vec::new()
}

// ---------------------------------------------------------------------------
// Working-tree files, staging, discard, diff, pull, checkout, stash
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingFileEntry {
    pub path: String,
    pub index_status: String,
    pub worktree_status: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
    pub conflicted: bool,
    pub status_label: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFilesResponse {
    pub changed: Vec<WorkingFileEntry>,
    pub unchanged: Vec<String>,
    pub unchanged_total: usize,
    pub local_branches: Vec<String>,
    pub current_branch: Option<String>,
    pub stash_count: usize,
}

pub fn read_repo_files(repo_root: &str, include_unchanged: bool) -> RepoFilesResponse {
    let root = Path::new(repo_root);
    let status_res = run_git_strs(
        root,
        &["-c", "core.quotePath=false", "status", "--porcelain=v1", "-uall"],
        true,
    );
    let mut changed = Vec::new();
    let mut changed_paths = std::collections::HashSet::new();

    for line in status_res.stdout.lines() {
        if line.len() < 4 {
            continue;
        }
        let code = &line[..2];
        let mut raw_path = line[3..].trim();
        if let Some((_, dest)) = raw_path.split_once(" -> ") {
            raw_path = dest;
        }
        let idx = code.chars().next().unwrap_or(' ');
        let wt = code.chars().nth(1).unwrap_or(' ');
        let untracked = code == "??";
        let conflicted = matches!(code, "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU");
        let staged = !untracked && idx != ' ' && idx != '?';
        let unstaged = untracked || (wt != ' ' && wt != '?');
        let status_label = if untracked {
            "??".to_string()
        } else {
            code.to_string()
        };
        changed_paths.insert(raw_path.to_string());
        changed.push(WorkingFileEntry {
            path: raw_path.to_string(),
            index_status: idx.to_string(),
            worktree_status: wt.to_string(),
            staged,
            unstaged,
            untracked,
            conflicted,
            status_label,
        });
    }

    let mut unchanged = Vec::new();
    let mut unchanged_total = 0usize;
    if include_unchanged {
        let ls_res = run_git_strs(root, &["-c", "core.quotePath=false", "ls-files"], true);
        if ls_res.code == 0 {
            for p in ls_res.stdout.lines().map(str::trim).filter(|s| !s.is_empty()) {
                if !changed_paths.contains(p) {
                    unchanged_total += 1;
                    if unchanged.len() < 4000 {
                        unchanged.push(p.to_string());
                    }
                }
            }
        }
    }

    let refs_res = run_git_strs(root, &["for-each-ref", "--format=%(refname:short)", "refs/heads"], true);
    let mut local_branches: Vec<String> = refs_res
        .stdout
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    local_branches.sort();

    let head_res = run_git_strs(root, &["symbolic-ref", "-q", "--short", "HEAD"], true);
    let current_branch = if head_res.code == 0 {
        let s = head_res.stdout.trim();
        if s.is_empty() { None } else { Some(s.to_string()) }
    } else {
        None
    };

    let stash_res = run_git_strs(root, &["stash", "list"], true);
    let stash_count = if stash_res.code == 0 {
        stash_res.stdout.lines().filter(|l| !l.trim().is_empty()).count()
    } else {
        0
    };

    RepoFilesResponse {
        changed,
        unchanged,
        unchanged_total,
        local_branches,
        current_branch,
        stash_count,
    }
}

pub fn read_working_diff(repo_root: &str, file_path: &str, untracked: bool) -> Result<FileDiffDetailResponse, String> {
    let root = Path::new(repo_root);
    if untracked {
        let target = root.join(file_path);
        let bytes = fs::read(&target).map_err(|e| e.to_string())?;
        if bytes.contains(&0) {
            return Ok(FileDiffDetailResponse {
                diff: String::new(),
                before: String::new(),
                after: String::new(),
                binary: true,
            });
        }
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let line_count = text.lines().count();
        let mut synthetic = format!(
            "diff --git a/{file_path} b/{file_path}\nnew file mode 100644\n--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{line_count} @@\n"
        );
        for line in text.lines() {
            synthetic.push('+');
            synthetic.push_str(line);
            synthetic.push('\n');
        }
        return Ok(FileDiffDetailResponse {
            diff: synthetic,
            before: String::new(),
            after: text,
            binary: false,
        });
    }

    // Diff working tree against HEAD (falls back to index/worktree diff on unborn HEAD).
    let has_head = run_git_strs(root, &["rev-parse", "--verify", "HEAD"], true).code == 0;
    let mut args = vec!["-c".to_string(), "core.quotePath=false".to_string(), "diff".to_string(), "--no-color".to_string()];
    if has_head {
        args.push("HEAD".to_string());
    }
    args.push("--".to_string());
    args.push(file_path.to_string());
    let diff_res = run_git(root, &args, &[], true);
    if diff_res.code != 0 {
        return Err(logic::summarize_git_error(&diff_res.stdout, &diff_res.stderr, diff_res.code));
    }

    let binary = diff_res.stdout.lines().any(|l| l.starts_with("Binary files "));
    Ok(FileDiffDetailResponse {
        diff: diff_res.stdout,
        before: String::new(),
        after: String::new(),
        binary,
    })
}

pub fn stage_files(repo_root: &str, paths: &[String], stage: bool) -> SimpleOutcome {
    if paths.is_empty() {
        return SimpleOutcome {
            ok: true,
            message: "No files specified".to_string(),
        };
    }
    let root = Path::new(repo_root);
    let mut args = if stage {
        vec!["add".to_string(), "-A".to_string(), "--".to_string()]
    } else {
        vec!["reset".to_string(), "-q".to_string(), "HEAD".to_string(), "--".to_string()]
    };
    args.extend(paths.iter().cloned());
    let res = run_git(root, &args, &[], false);
    if res.code == 0 {
        SimpleOutcome {
            ok: true,
            message: if stage { "Staged" } else { "Unstaged" }.to_string(),
        }
    } else {
        SimpleOutcome {
            ok: false,
            message: logic::summarize_git_error(&res.stdout, &res.stderr, res.code),
        }
    }
}

pub fn discard_files(repo_root: &str, tracked_paths: &[String], untracked_paths: &[String]) -> SimpleOutcome {
    let root = Path::new(repo_root);
    if !tracked_paths.is_empty() {
        let has_head = run_git_strs(root, &["rev-parse", "--verify", "HEAD"], true).code == 0;
        let mut args = if has_head {
            vec![
                "restore".to_string(),
                "--source=HEAD".to_string(),
                "--staged".to_string(),
                "--worktree".to_string(),
                "--".to_string(),
            ]
        } else {
            vec!["checkout".to_string(), "--".to_string()]
        };
        args.extend(tracked_paths.iter().cloned());
        let res = run_git(root, &args, &[], false);
        if res.code != 0 {
            return SimpleOutcome {
                ok: false,
                message: logic::summarize_git_error(&res.stdout, &res.stderr, res.code),
            };
        }
    }
    let Ok(canon_root) = fs::canonicalize(root) else {
        return SimpleOutcome {
            ok: false,
            message: "Invalid repository root".to_string(),
        };
    };
    for rel in untracked_paths {
        let candidate = root.join(rel);
        if let Ok(canon_target) = fs::canonicalize(&candidate) {
            if canon_target.starts_with(&canon_root) && canon_target != canon_root {
                let res = if canon_target.is_dir() {
                    fs::remove_dir_all(&canon_target)
                } else {
                    fs::remove_file(&canon_target)
                };
                if let Err(e) = res {
                    return SimpleOutcome {
                        ok: false,
                        message: format!("Failed to remove {rel}: {e}"),
                    };
                }
            }
        }
    }
    SimpleOutcome {
        ok: true,
        message: "Changes discarded".to_string(),
    }
}

pub fn pull_repo(repo_root: &str) -> SimpleOutcome {
    let res = run_git_strs(Path::new(repo_root), &["pull", "--autostash"], false);
    if res.code == 0 {
        let msg = res.stdout.trim().lines().last().unwrap_or("Pulled").to_string();
        SimpleOutcome { ok: true, message: msg }
    } else {
        SimpleOutcome {
            ok: false,
            message: logic::summarize_git_error(&res.stdout, &res.stderr, res.code),
        }
    }
}

pub fn checkout_branch(repo_root: &str, branch: &str, create: bool) -> SimpleOutcome {
    let trimmed = branch.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return SimpleOutcome {
            ok: false,
            message: format!("Invalid branch name '{branch}'"),
        };
    }
    let args: Vec<&str> = if create {
        vec!["checkout", "-b", trimmed]
    } else {
        vec!["checkout", trimmed]
    };
    let res = run_git_strs(Path::new(repo_root), &args, false);
    if res.code == 0 {
        SimpleOutcome {
            ok: true,
            message: format!("Switched to {trimmed}"),
        }
    } else {
        SimpleOutcome {
            ok: false,
            message: logic::summarize_git_error(&res.stdout, &res.stderr, res.code),
        }
    }
}

pub fn stash_op(repo_root: &str, action: &str, message: Option<&str>) -> SimpleOutcome {
    let root = Path::new(repo_root);
    let res = match action {
        "pop" => run_git_strs(root, &["stash", "pop"], false),
        _ => {
            let mut args = vec!["stash".to_string(), "push".to_string(), "-u".to_string()];
            if let Some(m) = message.map(str::trim).filter(|s| !s.is_empty()) {
                args.push("-m".to_string());
                args.push(m.to_string());
            }
            run_git(root, &args, &[], false)
        }
    };
    if res.code == 0 {
        let msg = res.stdout.trim().lines().last().unwrap_or("Stash updated").to_string();
        SimpleOutcome { ok: true, message: msg }
    } else {
        SimpleOutcome {
            ok: false,
            message: logic::summarize_git_error(&res.stdout, &res.stderr, res.code),
        }
    }
}
