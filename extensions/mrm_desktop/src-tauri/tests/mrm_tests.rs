use mrm_desktop_lib::git;
use mrm_desktop_lib::logic::{self, CommitOutcome, PushOutcome, RepoSnapshot, RepoState, Severity};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[test]
fn pure_logic_unit_tests() {
    assert_eq!(
        logic::parse_left_right_count("3\t12\n"),
        Some(logic::AheadBehind { ahead: 3, behind: 12 })
    );
    assert_eq!(logic::parse_left_right_count("bad"), None);

    let porcelain = " M src/a.rs\nUU src/conflict.rs\n?? new.txt\n";
    let ch = logic::parse_porcelain(porcelain);
    assert_eq!(ch.tracked, 2);
    assert_eq!(ch.untracked, 1);
    assert_eq!(ch.total, 3);
    assert_eq!(ch.conflicts, 1);

    let refs = logic::parse_refs("refs/heads/main\nrefs/remotes/origin/HEAD\nrefs/remotes/origin/develop\n");
    assert_eq!(refs.local, vec!["main"]);
    assert_eq!(refs.remote, vec!["origin/develop"]);

    let ordered = logic::order_sources(&["z".into(), "a".into()], &["origin/main".into(), "origin/develop".into()], Some("origin/develop"));
    assert_eq!(ordered, vec!["origin/develop", "origin/main", "a", "z"]);

    let merging = logic::status_for(RepoSnapshot {
        state: RepoState::Merging,
        source: Some("origin/develop"),
        source_exists: true,
        counts: None,
        changed_files: 1,
        conflicts: 2,
    });
    assert!(!merging.can_merge);
    assert!(merging.can_abort);
    assert_eq!(merging.severity, Severity::Warning);

    let plan = logic::commit_plan("fix: bug", true, "/dev/null");
    assert_eq!(
        plan.commit.args,
        vec!["-c", "core.hooksPath=/dev/null", "commit", "--no-verify", "-m", "fix: bug"]
    );
    assert_eq!(plan.commit.env, vec![("HUSKY".to_string(), "0".to_string())]);

    assert_eq!(logic::parse_commit_hash("[main abc1234] feat: test"), Some("abc1234".into()));
    assert_eq!(
        logic::patch_file_name("0123456", "Fix: weird spaces & symbols!"),
        "0123456-fix-weird-spaces-symbols.patch"
    );

    let (parent, files) = logic::parse_changed_files("1111111 2222222\nM\tsrc/a.rs\nR100\told.rs\tnew.rs\n");
    assert_eq!(parent, "1111111");
    assert_eq!(files.len(), 2);
    assert_eq!(files[1].label, "R  old.rs → new.rs");
}

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn run_git_ok(cwd: &Path, args: &[&str]) {
    let owned: Vec<String> = args.iter().map(|s| (*s).to_string()).collect();
    let res = git::run_git(cwd, &owned, &[], false);
    assert_eq!(res.code, 0, "git {:?} failed: {}\n{}", args, res.stdout, res.stderr);
}

fn init_repo_with_origin(base: &Path, name: &str) -> (PathBuf, PathBuf) {
    let bare = base.join(format!("{name}-origin.git"));
    let repo = base.join(name);
    fs::create_dir_all(&bare).unwrap();
    fs::create_dir_all(&repo).unwrap();

    run_git_ok(&bare, &["init", "--bare", "-b", "main"]);
    run_git_ok(&repo, &["init", "-b", "main"]);
    run_git_ok(&repo, &["config", "user.email", "test@example.com"]);
    run_git_ok(&repo, &["config", "user.name", "Test User"]);
    run_git_ok(&repo, &["remote", "add", "origin", bare.to_str().unwrap()]);

    fs::write(repo.join("README.md"), "init\n").unwrap();
    run_git_ok(&repo, &["add", "."]);
    run_git_ok(&repo, &["commit", "-m", "Initial commit"]);
    run_git_ok(&repo, &["push", "-u", "origin", "main"]);
    (bare, repo)
}

#[cfg(unix)]
fn write_hook(repo: &Path, hook_name: &str, script: &str) {
    use std::os::unix::fs::PermissionsExt;
    let path = repo.join(".git").join("hooks").join(hook_name);
    fs::write(&path, script).unwrap();
    let mut perms = fs::metadata(&path).unwrap().permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&path, perms).unwrap();
}

#[test]
fn git_integration_end_to_end() {
    let tmp = TempDir::new("mrm-desktop-it");
    let workspace = tmp.0.join("workspace");
    fs::create_dir_all(&workspace).unwrap();

    let (bare_a, repo_a) = init_repo_with_origin(&workspace, "repo-a");
    let (_bare_b, repo_b) = init_repo_with_origin(&workspace, "repo-b");

    let other = tmp.0.join("other-clone");
    run_git_ok(&tmp.0, &["clone", bare_a.to_str().unwrap(), other.to_str().unwrap()]);
    run_git_ok(&other, &["config", "user.email", "other@example.com"]);
    run_git_ok(&other, &["config", "user.name", "Other User"]);
    run_git_ok(&other, &["checkout", "-b", "develop"]);
    fs::write(other.join("from-develop.txt"), "hello from develop\n").unwrap();
    run_git_ok(&other, &["add", "."]);
    run_git_ok(&other, &["commit", "-m", "Add from-develop.txt"]);
    run_git_ok(&other, &["push", "-u", "origin", "develop"]);

    let discovered = git::discover_repos(&[workspace.to_string_lossy().into_owned()], 4);
    assert_eq!(discovered.len(), 2);

    let repo_a_str = discovered.iter().find(|p| p.ends_with("repo-a")).unwrap().clone();
    let repo_b_str = discovered.iter().find(|p| p.ends_with("repo-b")).unwrap().clone();

    assert!(git::fetch_repo(&repo_a_str).ok);
    let insp = git::inspect_repo(&repo_a_str, Some("origin/develop"), Some("origin/develop"));
    assert_eq!(insp.counts, Some(logic::AheadBehind { ahead: 0, behind: 1 }));
    assert!(insp.status.can_merge);

    // Autostash merge
    fs::write(repo_a.join("README.md"), "init\nlocal edit\n").unwrap();
    let (outcome, _) = git::merge_repo(&repo_a_str, "origin/develop");
    assert_eq!(outcome, "merged");
    assert_eq!(fs::read_to_string(repo_a.join("from-develop.txt")).unwrap(), "hello from develop\n");
    assert_eq!(fs::read_to_string(repo_a.join("README.md")).unwrap(), "init\nlocal edit\n");

    // Hook bypass commit & push (Unix hooks)
    #[cfg(unix)]
    {
        write_hook(&repo_a, "pre-commit", "#!/bin/sh\necho 'lint failed' >&2\nexit 1\n");
        fs::write(repo_a.join("untracked.txt"), "new file\n").unwrap();
        let failed = git::commit_repo(&repo_a_str, "feat: rust test", false);
        assert!(matches!(failed, CommitOutcome::Failed { .. }));

        let ok = git::commit_repo(&repo_a_str, "feat: rust test", true);
        assert!(matches!(ok, CommitOutcome::Committed { .. }));

        write_hook(&repo_a, "pre-push", "#!/bin/sh\necho 'pre-push rejected' >&2\nexit 1\n");
        let insp_push = git::inspect_repo(&repo_a_str, Some("origin/develop"), Some("origin/develop"));
        let target = insp_push.push_target.unwrap();
        assert!(matches!(git::push_repo(&repo_a_str, &target, false), PushOutcome::Failed { .. }));
        assert!(matches!(git::push_repo(&repo_a_str, &target, true), PushOutcome::Pushed { .. }));
    }

    // Conflict + abort on repoB
    run_git_ok(&repo_b, &["checkout", "-b", "branch-conflict"]);
    fs::write(repo_b.join("README.md"), "conflict branch\n").unwrap();
    run_git_ok(&repo_b, &["commit", "-am", "conflict branch"]);
    run_git_ok(&repo_b, &["checkout", "main"]);
    fs::write(repo_b.join("README.md"), "main branch\n").unwrap();
    run_git_ok(&repo_b, &["commit", "-am", "main change"]);

    let (merge_out, _) = git::merge_repo(&repo_b_str, "branch-conflict");
    assert_eq!(merge_out, "conflicts");
    let conflict_insp = git::inspect_repo(&repo_b_str, Some("branch-conflict"), None);
    assert!(conflict_insp.status.can_abort);
    assert!(git::abort_merge(&repo_b_str).ok);

    // Log, detail, diff (including root commit), patch
    let log = git::read_log(&repo_a_str, "ALL", 20).unwrap();
    assert!(!log.entries.is_empty());
    let root_entry = log.entries.last().unwrap();
    let root_detail = git::read_commit_detail(&repo_a_str, &root_entry.hash);
    assert!(!root_detail.files.is_empty());
    let diff = git::read_file_diff_detail(
        &repo_a_str,
        &root_detail.parent,
        &root_entry.hash,
        &root_detail.files[0].status,
        &root_detail.files[0].old_path,
        &root_detail.files[0].path,
    )
    .unwrap();
    assert!(!diff.binary);
    assert!(diff.diff.contains("@@ -0,0 +1"));
    assert_eq!(diff.before, "");
    assert!(diff.after.contains("init"));

    let patch = git::build_patch(&repo_a_str, &[log.entries[0].hash.clone()]).unwrap();
    assert!(patch.contains("From "));

    // Changed & unchanged files, working diff, selective commit, stash, discard, checkout
    fs::write(repo_b.join("extra-untracked.txt"), "hello rust\n").unwrap();
    fs::write(repo_b.join("README.md"), "modified in rust\n").unwrap();
    let files = git::read_repo_files(&repo_b_str, true);
    assert_eq!(files.changed.len(), 2);

    let w_diff = git::read_working_diff(&repo_b_str, "extra-untracked.txt", true).unwrap();
    assert!(w_diff.diff.contains("+hello rust"));

    let sel = git::commit_repo_with_options(
        &repo_b_str,
        "feat: selective rust commit",
        true,
        false,
        Some(&["extra-untracked.txt".to_string()]),
    );
    assert!(matches!(sel, CommitOutcome::Committed { .. }));
    let after_sel = git::read_repo_files(&repo_b_str, true);
    assert_eq!(after_sel.changed.len(), 1);
    assert_eq!(after_sel.changed[0].path, "README.md");
    assert!(after_sel.unchanged.iter().any(|p| p == "extra-untracked.txt"));

    assert!(git::stash_op(&repo_b_str, "push", Some("wip")).ok);
    assert_eq!(git::read_repo_files(&repo_b_str, false).stash_count, 1);
    assert!(git::stash_op(&repo_b_str, "pop", None).ok);

    assert!(git::discard_files(&repo_b_str, &["README.md".to_string()], &[]).ok);
    assert_eq!(git::read_repo_files(&repo_b_str, false).changed.len(), 0);

    assert!(git::checkout_branch(&repo_b_str, "feat/rust-branch", true).ok);
    assert_eq!(
        git::read_repo_files(&repo_b_str, false).current_branch.as_deref(),
        Some("feat/rust-branch")
    );

    // Recent workspaces union test (isolated via MRM_STATE_DIR)
    let state_dir = tmp.0.join("mrm-state");
    std::env::set_var("MRM_STATE_DIR", &state_dir);
    mrm_desktop_lib::state::record_recent_workspace(&[repo_a_str.clone()]);
    mrm_desktop_lib::state::record_recent_workspace(&[repo_b_str.clone()]);
    let all_folders = mrm_desktop_lib::state::all_known_folders();
    assert!(all_folders.contains(&repo_a_str));
    assert!(all_folders.contains(&repo_b_str));
    std::env::remove_var("MRM_STATE_DIR");
}
