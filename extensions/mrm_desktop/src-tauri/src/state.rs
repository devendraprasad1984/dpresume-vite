use crate::logic::DEFAULT_SOURCE;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePrefs {
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub bypass_hooks: bool,
    #[serde(default)]
    pub bypass_push_hooks: bool,
    #[serde(default)]
    pub log_repo: Option<String>,
    #[serde(default = "default_log_scope")]
    pub log_scope: String,
}

fn default_source() -> String {
    DEFAULT_SOURCE.to_string()
}

fn default_log_scope() -> String {
    "ALL".to_string()
}

impl Default for WorkspacePrefs {
    fn default() -> Self {
        Self {
            source: default_source(),
            bypass_hooks: false,
            bypass_push_hooks: false,
            log_repo: None,
            log_scope: default_log_scope(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StateFile {
    #[serde(flatten)]
    workspaces: BTreeMap<String, serde_json::Value>,
}

const RECENT_KEY: &str = "__recent_workspaces__";

pub fn state_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("MRM_STATE_DIR").or_else(|_| std::env::var("ZED_MRM_STATE_DIR")) {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            return PathBuf::from(appdata).join("mrm_dev");
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            return PathBuf::from(xdg).join("mrm_dev");
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".config").join("mrm_dev")
}

pub fn state_file_path() -> PathBuf {
    state_dir().join("state.json")
}

fn legacy_state_file_paths() -> Vec<PathBuf> {
    if std::env::var("MRM_STATE_DIR").is_ok() || std::env::var("ZED_MRM_STATE_DIR").is_ok() {
        return Vec::new();
    }
    #[cfg(windows)]
    if let Ok(appdata) = std::env::var("APPDATA") {
        return vec![
            PathBuf::from(&appdata).join("dev_mrm").join("state.json"),
            PathBuf::from(appdata).join("zed_mrm").join("state.json"),
        ];
    }
    let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) else {
        return Vec::new();
    };
    let cfg = PathBuf::from(home).join(".config");
    vec![
        cfg.join("dev_mrm").join("state.json"),
        cfg.join("zed_mrm").join("state.json"),
    ]
}

fn read_raw() -> BTreeMap<String, serde_json::Value> {
    let path = state_file_path();
    let text = fs::read_to_string(&path).ok().or_else(|| {
        legacy_state_file_paths()
            .into_iter()
            .find_map(|legacy| fs::read_to_string(legacy).ok())
    });
    let Some(text) = text else {
        return BTreeMap::new();
    };
    serde_json::from_str::<StateFile>(&text)
        .map(|s| s.workspaces)
        .unwrap_or_default()
}

fn write_raw(map: &BTreeMap<String, serde_json::Value>) {
    let path = state_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(map) {
        let _ = fs::write(path, format!("{json}\n"));
    }
}

pub fn load_prefs(workspace_key: &str) -> WorkspacePrefs {
    let map = read_raw();
    let Some(val) = map.get(workspace_key) else {
        return WorkspacePrefs::default();
    };
    let mut prefs = serde_json::from_value::<WorkspacePrefs>(val.clone()).unwrap_or_default();
    if prefs.source.trim().is_empty() {
        prefs.source = DEFAULT_SOURCE.to_string();
    }
    if !matches!(prefs.log_scope.as_str(), "CURRENT" | "LOCAL" | "REMOTE" | "ALL") {
        prefs.log_scope = "ALL".to_string();
    }
    prefs
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrefsPatch {
    pub source: Option<String>,
    pub bypass_hooks: Option<bool>,
    pub bypass_push_hooks: Option<bool>,
    pub log_repo: Option<String>,
    pub log_scope: Option<String>,
}

pub fn save_prefs(workspace_key: &str, patch: PrefsPatch) -> WorkspacePrefs {
    let mut map = read_raw();
    let mut current = load_prefs(workspace_key);
    if let Some(s) = patch.source {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            current.source = trimmed.to_string();
        }
    }
    if let Some(v) = patch.bypass_hooks {
        current.bypass_hooks = v;
    }
    if let Some(v) = patch.bypass_push_hooks {
        current.bypass_push_hooks = v;
    }
    if let Some(r) = patch.log_repo {
        current.log_repo = Some(r);
    }
    if let Some(sc) = patch.log_scope {
        if matches!(sc.as_str(), "CURRENT" | "LOCAL" | "REMOTE" | "ALL") {
            current.log_scope = sc;
        }
    }
    if let Ok(val) = serde_json::to_value(&current) {
        map.insert(workspace_key.to_string(), val);
        write_raw(&map);
    }
    current
}

pub fn load_recent_workspaces() -> Vec<Vec<String>> {
    let map = read_raw();
    let Some(val) = map.get(RECENT_KEY) else {
        return Vec::new();
    };
    serde_json::from_value::<Vec<Vec<String>>>(val.clone()).unwrap_or_default()
}

pub fn record_recent_workspace(roots: &[String]) -> Vec<Vec<String>> {
    if roots.is_empty() {
        return load_recent_workspaces();
    }
    let mut map = read_raw();
    let mut list = map
        .get(RECENT_KEY)
        .and_then(|v| serde_json::from_value::<Vec<Vec<String>>>(v.clone()).ok())
        .unwrap_or_default();
    for folder in roots {
        let single = vec![folder.clone()];
        list.retain(|entry| entry != &single);
        list.insert(0, single);
    }
    if roots.len() > 1 {
        list.retain(|entry| entry != roots);
        list.insert(0, roots.to_vec());
    }
    list.truncate(20);
    if let Ok(val) = serde_json::to_value(&list) {
        map.insert(RECENT_KEY.to_string(), val);
        write_raw(&map);
    }
    list
}

pub fn all_known_folders() -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for group in load_recent_workspaces() {
        for folder in group {
            if std::path::Path::new(&folder).exists() && seen.insert(folder.clone()) {
                out.push(folder);
            }
        }
    }
    out
}
