use std::fs;
use std::path::PathBuf;
use zed_extension_api::{self as zed, settings::ContextServerSettings, ContextServerId, Project, Result};

const LOGIC_MJS: &str = include_str!("logic.mjs");
const STATE_MJS: &str = include_str!("state.mjs");
const GIT_MJS: &str = include_str!("git.mjs");
const MCP_SERVER_MJS: &str = include_str!("mcp-server.mjs");

struct MultiRepoMergeExtension;

impl MultiRepoMergeExtension {
    fn ensure_server_files(&self) -> Result<PathBuf> {
        let work_dir = std::env::current_dir().map_err(|e| format!("failed to resolve extension dir: {e}"))?;
        let server_dir = work_dir.join("server");
        fs::create_dir_all(&server_dir).map_err(|e| format!("failed to create server dir: {e}"))?;

        let files = [
            ("logic.mjs", LOGIC_MJS),
            ("state.mjs", STATE_MJS),
            ("git.mjs", GIT_MJS),
            ("mcp-server.mjs", MCP_SERVER_MJS),
        ];

        for (name, contents) in files {
            let path = server_dir.join(name);
            let unchanged = fs::read_to_string(&path).map(|existing| existing == contents).unwrap_or(false);
            if !unchanged {
                fs::write(&path, contents).map_err(|e| format!("failed to write {name}: {e}"))?;
            }
        }

        Ok(server_dir.join("mcp-server.mjs"))
    }
}

impl zed::Extension for MultiRepoMergeExtension {
    fn new() -> Self {
        Self
    }

    fn context_server_command(
        &mut self,
        context_server_id: &ContextServerId,
        project: &Project,
    ) -> Result<zed::Command> {
        if context_server_id.as_ref() != "multi-repo-merge" {
            return Err(format!("unknown context server: {}", context_server_id.as_ref()));
        }

        let node_path = zed::node_binary_path()?;
        let server_script = self.ensure_server_files()?;
        let mut env: Vec<(String, String)> = Vec::new();

        if let Ok(settings) = ContextServerSettings::for_project(context_server_id.as_ref(), project) {
            if let Some(value) = settings.settings {
                if let Some(roots) = value.get("workspace_roots").and_then(|v| v.as_array()) {
                    let joined: Vec<String> = roots
                        .iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect();
                    if !joined.is_empty() {
                        let sep = if cfg!(windows) { ";" } else { ":" };
                        env.push(("ZED_MRM_ROOTS".to_string(), joined.join(sep)));
                    }
                }
                if let Some(default_source) = value.get("default_source").and_then(|v| v.as_str()) {
                    if !default_source.trim().is_empty() {
                        env.push(("ZED_MRM_DEFAULT_SOURCE".to_string(), default_source.trim().to_string()));
                    }
                }
            }
        }

        Ok(zed::Command {
            command: node_path,
            args: vec![server_script.to_string_lossy().into_owned()],
            env,
        })
    }
}

zed::register_extension!(MultiRepoMergeExtension);
