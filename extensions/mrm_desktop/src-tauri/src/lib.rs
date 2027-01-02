pub mod git;
pub mod logic;
pub mod state;

use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::State;

#[derive(Default)]
pub struct RuntimeState {
    pub roots: Vec<String>,
    pub row_sources: HashMap<String, String>,
}

pub type SharedState = Arc<Mutex<RuntimeState>>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub roots: Vec<String>,
    pub recent_roots: Vec<Vec<String>>,
    pub preferred_source: String,
    pub bypass_hooks: bool,
    pub bypass_push_hooks: bool,
    pub log_repo: Option<String>,
    pub log_scope: String,
    pub all_sources: Vec<String>,
    pub repositories: Vec<git::RepoInspection>,
}

fn workspace_key(roots: &[String]) -> String {
    let sep = if cfg!(windows) { ";" } else { ":" };
    roots.join(sep)
}

fn build_snapshot(rt: &RuntimeState) -> WorkspaceSnapshot {
    let key = workspace_key(&rt.roots);
    let prefs = state::load_prefs(&key);
    let repos = git::discover_repos(&rt.roots, 4);
    let inspections = git::inspect_many(&repos, &rt.row_sources, &prefs.source);

    let mut source_set = BTreeSet::new();
    for r in &inspections {
        for s in &r.sources {
            source_set.insert(s.clone());
        }
    }

    let log_repo = prefs
        .log_repo
        .filter(|lr| repos.contains(lr))
        .or_else(|| repos.first().cloned());

    WorkspaceSnapshot {
        roots: rt.roots.clone(),
        recent_roots: state::load_recent_workspaces(),
        preferred_source: prefs.source,
        bypass_hooks: prefs.bypass_hooks,
        bypass_push_hooks: prefs.bypass_push_hooks,
        log_repo,
        log_scope: prefs.log_scope,
        all_sources: source_set.into_iter().collect(),
        repositories: inspections,
    }
}

async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("task join error: {e}"))
}

#[tauri::command]
async fn get_state(state_handle: State<'_, SharedState>) -> Result<WorkspaceSnapshot, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let rt = shared.lock().expect("runtime state lock").clone_snapshot_input();
        build_snapshot(&rt)
    })
    .await
}

impl RuntimeState {
    fn clone_snapshot_input(&self) -> Self {
        Self {
            roots: self.roots.clone(),
            row_sources: self.row_sources.clone(),
        }
    }
}

#[tauri::command]
async fn set_roots(
    roots: Vec<String>,
    append: Option<bool>,
    state_handle: State<'_, SharedState>,
) -> Result<WorkspaceSnapshot, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let cleaned: Vec<String> = roots
            .into_iter()
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
            .collect();
        let snap_input = {
            let mut rt = shared.lock().expect("runtime state lock");
            if !cleaned.is_empty() {
                state::record_recent_workspace(&cleaned);
                if append.unwrap_or(false) {
                    for folder in cleaned {
                        if !rt.roots.contains(&folder) {
                            rt.roots.push(folder);
                        }
                    }
                } else {
                    rt.roots = cleaned;
                }
            }
            rt.clone_snapshot_input()
        };
        build_snapshot(&snap_input)
    })
    .await
}

#[tauri::command]
async fn set_prefs(
    patch: state::PrefsPatch,
    state_handle: State<'_, SharedState>,
) -> Result<WorkspaceSnapshot, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let next_source = patch.source.as_ref().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let snap_input = {
            let mut rt = shared.lock().expect("runtime state lock");
            let key = workspace_key(&rt.roots);
            state::save_prefs(&key, patch);
            if let Some(src) = next_source {
                let repos = git::discover_repos(&rt.roots, 4);
                for repo in repos {
                    rt.row_sources.insert(repo, src.clone());
                }
            }
            rt.clone_snapshot_input()
        };
        build_snapshot(&snap_input)
    })
    .await
}

#[tauri::command]
async fn set_row_source(
    repo: String,
    source: String,
    state_handle: State<'_, SharedState>,
) -> Result<WorkspaceSnapshot, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let snap_input = {
            let mut rt = shared.lock().expect("runtime state lock");
            rt.row_sources.insert(repo, source.trim().to_string());
            rt.clone_snapshot_input()
        };
        build_snapshot(&snap_input)
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct FetchItemResult {
    repo: String,
    root: String,
    ok: bool,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct FetchAllResponse {
    results: Vec<FetchItemResult>,
    state: WorkspaceSnapshot,
}

#[tauri::command]
async fn fetch_repos(
    repos: Option<Vec<String>>,
    state_handle: State<'_, SharedState>,
) -> Result<FetchAllResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        let targets = match repos {
            Some(list) if !list.is_empty() => list,
            _ => git::discover_repos(&snap_input.roots, 4),
        };
        let results: Vec<FetchItemResult> = std::thread::scope(|s| {
            let handles: Vec<_> = targets
                .iter()
                .map(|r| {
                    s.spawn(move || {
                        let out = git::fetch_repo(r);
                        let name = Path::new(r).file_name().and_then(|v| v.to_str()).unwrap_or(r).to_string();
                        FetchItemResult {
                            repo: name,
                            root: r.clone(),
                            ok: out.ok,
                            message: out.message,
                        }
                    })
                })
                .collect();
            handles.into_iter().filter_map(|h| h.join().ok()).collect()
        });
        let snapshot = build_snapshot(&snap_input);
        FetchAllResponse { results, state: snapshot }
    })
    .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeItemInput {
    repo: String,
    source: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MergeItemResult {
    repo: String,
    root: String,
    source: String,
    outcome: String,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MergeResponse {
    results: Vec<MergeItemResult>,
    state: WorkspaceSnapshot,
}

#[tauri::command]
async fn merge_repos(
    items: Vec<MergeItemInput>,
    state_handle: State<'_, SharedState>,
) -> Result<MergeResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        let prefs = state::load_prefs(&workspace_key(&snap_input.roots));
        let groups = logic::group_by_source(items, |it| {
            it.source
                .clone()
                .or_else(|| snap_input.row_sources.get(&it.repo).cloned())
                .or_else(|| Some(prefs.source.clone()))
        });
        let mut results = Vec::new();
        for (src, group) in groups {
            let batch: Vec<MergeItemResult> = std::thread::scope(|s| {
                let handles: Vec<_> = group
                    .iter()
                    .map(|it| {
                        let src_ref = &src;
                        s.spawn(move || {
                            let (outcome, message) = git::merge_repo(&it.repo, src_ref);
                            let name = Path::new(&it.repo)
                                .file_name()
                                .and_then(|v| v.to_str())
                                .unwrap_or(&it.repo)
                                .to_string();
                            MergeItemResult {
                                repo: name,
                                root: it.repo.clone(),
                                source: src_ref.clone(),
                                outcome: outcome.to_string(),
                                message,
                            }
                        })
                    })
                    .collect();
                handles.into_iter().filter_map(|h| h.join().ok()).collect()
            });
            results.extend(batch);
        }
        let snapshot = build_snapshot(&snap_input);
        MergeResponse { results, state: snapshot }
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AbortResponse {
    outcome: git::SimpleOutcome,
    state: WorkspaceSnapshot,
}

#[tauri::command]
async fn abort_merge(repo: String, state_handle: State<'_, SharedState>) -> Result<AbortResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let outcome = git::abort_merge(&repo);
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        AbortResponse {
            outcome,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CommitItemResult {
    name: String,
    root: String,
    outcome: logic::CommitOutcome,
    status_text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CommitResponse {
    report: String,
    results: Vec<CommitItemResult>,
    state: WorkspaceSnapshot,
}

#[tauri::command]
async fn commit_repos(
    repos: Vec<String>,
    message: String,
    bypass_hooks: bool,
    amend: Option<bool>,
    files: Option<Vec<String>>,
    state_handle: State<'_, SharedState>,
) -> Result<CommitResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        state::save_prefs(
            &workspace_key(&snap_input.roots),
            state::PrefsPatch {
                bypass_hooks: Some(bypass_hooks),
                ..Default::default()
            },
        );
        let amend_flag = amend.unwrap_or(false) && repos.len() == 1;
        let selected_files = files.filter(|f| !f.is_empty() && repos.len() == 1);
        let mut results = Vec::new();
        let mut pairs = Vec::new();
        for repo in repos {
            let outcome = git::commit_repo_with_options(
                &repo,
                &message,
                bypass_hooks,
                amend_flag,
                selected_files.as_deref(),
            );
            let status_text = logic::commit_status(&outcome, bypass_hooks).text;
            let name = Path::new(&repo).file_name().and_then(|v| v.to_str()).unwrap_or(&repo).to_string();
            pairs.push((name.clone(), outcome.clone()));
            results.push(CommitItemResult {
                name,
                root: repo,
                outcome,
                status_text,
            });
        }
        let report = logic::commit_report(&pairs);
        CommitResponse {
            report,
            results,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PushItemResult {
    name: String,
    root: String,
    outcome: logic::PushOutcome,
    status_text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PushResponse {
    report: String,
    results: Vec<PushItemResult>,
    state: WorkspaceSnapshot,
}

#[tauri::command]
async fn push_repos(
    repos: Vec<String>,
    bypass_hooks: bool,
    state_handle: State<'_, SharedState>,
) -> Result<PushResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        let key = workspace_key(&snap_input.roots);
        let prefs = state::save_prefs(
            &key,
            state::PrefsPatch {
                bypass_push_hooks: Some(bypass_hooks),
                ..Default::default()
            },
        );
        let inspections = git::inspect_many(&repos, &snap_input.row_sources, &prefs.source);
        let mut results = Vec::new();
        let mut pairs = Vec::new();
        for insp in inspections {
            let Some(target) = insp.push_target else { continue };
            let outcome = git::push_repo(&insp.root, &target, bypass_hooks);
            let status_text = logic::push_status(&outcome, bypass_hooks).text;
            pairs.push((insp.name.clone(), outcome.clone()));
            results.push(PushItemResult {
                name: insp.name,
                root: insp.root,
                outcome,
                status_text,
            });
        }
        let report = logic::push_report(&pairs);
        PushResponse {
            report,
            results,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[tauri::command]
async fn get_log(
    repo: String,
    scope: Option<String>,
    limit: Option<usize>,
    state_handle: State<'_, SharedState>,
) -> Result<git::LogResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let sc = scope.unwrap_or_else(|| "ALL".to_string());
        let lim = limit.unwrap_or(2000).clamp(1, 2000);
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        state::save_prefs(
            &workspace_key(&snap_input.roots),
            state::PrefsPatch {
                log_repo: Some(repo.clone()),
                log_scope: Some(sc.clone()),
                ..Default::default()
            },
        );
        git::read_log(&repo, &sc, lim)
    })
    .await?
}

#[tauri::command]
async fn get_commit_detail(repo: String, hash: String) -> Result<git::CommitDetailResponse, String> {
    run_blocking(move || git::read_commit_detail(&repo, &hash)).await
}

#[tauri::command]
async fn get_file_diff(
    repo: String,
    parent: String,
    hash: String,
    status: Option<String>,
    old_path: String,
    path: String,
) -> Result<git::FileDiffDetailResponse, String> {
    run_blocking(move || {
        git::read_file_diff_detail(
            &repo,
            &parent,
            &hash,
            status.as_deref().unwrap_or("M"),
            &old_path,
            &path,
        )
    })
    .await?
}

#[tauri::command]
async fn open_difftool(
    repo: String,
    parent: String,
    hash: String,
    old_path: String,
    path: String,
) -> Result<git::DifftoolResponse, String> {
    run_blocking(move || git::launch_difftool(&repo, &parent, &hash, &old_path, &path)).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PatchResponse {
    patch: String,
    filename: String,
}

#[tauri::command]
async fn build_patch(
    repo: String,
    hashes: Vec<String>,
    subject: Option<String>,
) -> Result<PatchResponse, String> {
    run_blocking(move || {
        let patch = git::build_patch(&repo, &hashes)?;
        let filename = if hashes.len() == 1 {
            if let Some(subj) = subject {
                let short: String = hashes[0].chars().take(7).collect();
                logic::patch_file_name(&short, &subj)
            } else {
                let name = Path::new(&repo).file_name().and_then(|v| v.to_str()).unwrap_or("repo");
                format!("{name}-1-commits.patch")
            }
        } else {
            let name = Path::new(&repo).file_name().and_then(|v| v.to_str()).unwrap_or("repo");
            format!("{name}-{}-commits.patch", hashes.len())
        };
        Ok(PatchResponse { patch, filename })
    })
    .await?
}

#[tauri::command]
async fn save_patch_file(path: String, content: String) -> Result<(), String> {
    run_blocking(move || std::fs::write(&path, content).map_err(|e| e.to_string())).await?
}

#[tauri::command]
async fn get_repo_files(repo: String, include_unchanged: Option<bool>) -> Result<git::RepoFilesResponse, String> {
    run_blocking(move || git::read_repo_files(&repo, include_unchanged.unwrap_or(true))).await
}

#[tauri::command]
async fn get_working_diff(repo: String, path: String, untracked: bool) -> Result<git::FileDiffDetailResponse, String> {
    run_blocking(move || git::read_working_diff(&repo, &path, untracked)).await?
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpWithStateResponse {
    outcome: git::SimpleOutcome,
    state: WorkspaceSnapshot,
}

#[tauri::command]
async fn stage_files(
    repo: String,
    paths: Vec<String>,
    stage: bool,
    state_handle: State<'_, SharedState>,
) -> Result<OpWithStateResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let outcome = git::stage_files(&repo, &paths, stage);
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        OpWithStateResponse {
            outcome,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[tauri::command]
async fn discard_files(
    repo: String,
    tracked_paths: Vec<String>,
    untracked_paths: Vec<String>,
    state_handle: State<'_, SharedState>,
) -> Result<OpWithStateResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let outcome = git::discard_files(&repo, &tracked_paths, &untracked_paths);
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        OpWithStateResponse {
            outcome,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[tauri::command]
async fn pull_repos(
    repos: Option<Vec<String>>,
    state_handle: State<'_, SharedState>,
) -> Result<FetchAllResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        let targets = match repos {
            Some(list) if !list.is_empty() => list,
            _ => git::discover_repos(&snap_input.roots, 4),
        };
        let results: Vec<FetchItemResult> = std::thread::scope(|s| {
            let handles: Vec<_> = targets
                .iter()
                .map(|r| {
                    s.spawn(move || {
                        let out = git::pull_repo(r);
                        let name = Path::new(r).file_name().and_then(|v| v.to_str()).unwrap_or(r).to_string();
                        FetchItemResult {
                            repo: name,
                            root: r.clone(),
                            ok: out.ok,
                            message: out.message,
                        }
                    })
                })
                .collect();
            handles.into_iter().filter_map(|h| h.join().ok()).collect()
        });
        FetchAllResponse {
            results,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[tauri::command]
async fn checkout_branch(
    repo: String,
    branch: String,
    create: bool,
    state_handle: State<'_, SharedState>,
) -> Result<OpWithStateResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let outcome = git::checkout_branch(&repo, &branch, create);
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        OpWithStateResponse {
            outcome,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[tauri::command]
async fn stash_op(
    repo: String,
    action: String,
    message: Option<String>,
    state_handle: State<'_, SharedState>,
) -> Result<OpWithStateResponse, String> {
    let shared = Arc::clone(&state_handle);
    run_blocking(move || {
        let outcome = git::stash_op(&repo, &action, message.as_deref());
        let snap_input = shared.lock().expect("runtime state lock").clone_snapshot_input();
        OpWithStateResponse {
            outcome,
            state: build_snapshot(&snap_input),
        }
    })
    .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_roots = git::default_workspace_roots();
    if !initial_roots.is_empty() {
        state::record_recent_workspace(&initial_roots);
    }
    let shared: SharedState = Arc::new(Mutex::new(RuntimeState {
        roots: initial_roots,
        row_sources: HashMap::new(),
    }));

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(shared)
        .invoke_handler(tauri::generate_handler![
            get_state,
            set_roots,
            set_prefs,
            set_row_source,
            fetch_repos,
            merge_repos,
            abort_merge,
            commit_repos,
            push_repos,
            get_log,
            get_commit_detail,
            get_file_diff,
            open_difftool,
            build_patch,
            save_patch_file,
            get_repo_files,
            get_working_diff,
            stage_files,
            discard_files,
            pull_repos,
            checkout_branch,
            stash_op,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Multi-Repo Merge desktop app");
}
