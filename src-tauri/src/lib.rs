use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Component, Path};
use std::process::Command;
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

struct WatcherState(Mutex<Option<RecommendedWatcher>>);

#[derive(Serialize)]
pub struct FileEntry {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Serialize)]
pub struct CommitEntry {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub date: String,
    pub message: String,
    pub refs: String,
}

#[derive(Serialize)]
pub struct ReflogEntry {
    pub hash: String,
    pub short_hash: String,
    pub selector: String,
    pub action: String,
    pub date: String,
}

#[derive(Serialize)]
pub struct RepoInfo {
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub has_remote: bool,
}

/// Tira de uma lista separada por `:` o que vem de dentro do AppImage.
fn without_appdir(value: &str, appdir: &str) -> String {
    value
        .split(':')
        .filter(|part| !part.is_empty() && !part.starts_with(appdir))
        .collect::<Vec<_>>()
        .join(":")
}

/// Programa do sistema sem o ambiente do AppImage: com as bibliotecas do pacote,
/// o git e outros programas instalados quebram.
fn system_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    if let Ok(appdir) = std::env::var("APPDIR") {
        if appdir.is_empty() {
            return cmd;
        }
        for (key, value) in std::env::vars_os() {
            let Some(value) = value.to_str() else { continue };
            if !value.contains(&appdir) {
                continue;
            }
            let clean = without_appdir(value, &appdir);
            if clean.is_empty() {
                cmd.env_remove(key);
            } else {
                cmd.env(key, clean);
            }
        }
    }
    cmd
}

fn run_git(repo_path: &str, args: &[&str]) -> Result<String, String> {
    let output = system_command("git")
        .arg("-C")
        .arg(repo_path)
        .args(args)
        .output()
        .map_err(|e| format!("Falha ao executar git: {e}"))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Err(if !stderr.is_empty() { stderr } else { stdout })
    }
}

fn has_head(repo_path: &str) -> bool {
    run_git(repo_path, &["rev-parse", "--verify", "HEAD"]).is_ok()
}

fn is_tracked(repo_path: &str, file_path: &str) -> bool {
    run_git(repo_path, &["ls-files", "--error-unmatch", "--", file_path]).is_ok()
}

#[tauri::command]
fn get_repo_info(repo_path: String) -> Result<RepoInfo, String> {
    let branch = run_git(&repo_path, &["symbolic-ref", "--short", "HEAD"])
        .or_else(|_| run_git(&repo_path, &["rev-parse", "--short", "HEAD"]))
        .unwrap_or_else(|_| "HEAD".into())
        .trim()
        .to_string();

    let (mut ahead, mut behind, mut has_remote) = (0u32, 0u32, false);
    if let Ok(counts) = run_git(
        &repo_path,
        &["rev-list", "--left-right", "--count", "HEAD...@{u}"],
    ) {
        has_remote = true;
        let parts: Vec<&str> = counts.trim().split_whitespace().collect();
        if parts.len() == 2 {
            ahead = parts[0].parse().unwrap_or(0);
            behind = parts[1].parse().unwrap_or(0);
        }
    }

    Ok(RepoInfo {
        branch,
        ahead,
        behind,
        has_remote,
    })
}

#[tauri::command]
fn get_status(repo_path: String) -> Result<Vec<FileEntry>, String> {
    let out = run_git(&repo_path, &["status", "--porcelain=v1", "-uall"])?;
    let mut entries = Vec::new();

    for line in out.lines() {
        let mut chars = line.chars();
        let index_code = match chars.next() {
            Some(c) => c,
            None => continue,
        };
        let work_code = match chars.next() {
            Some(c) => c,
            None => continue,
        };
        if line.len() < 4 {
            continue;
        }
        let path = line[3..].trim();

        let clean_path = path
            .split(" -> ")
            .last()
            .unwrap_or(path)
            .trim_matches('"')
            .to_string();

        if index_code == '?' && work_code == '?' {
            entries.push(FileEntry {
                path: clean_path,
                status: "U".into(),
                staged: false,
            });
            continue;
        }

        if index_code != ' ' {
            entries.push(FileEntry {
                path: clean_path.clone(),
                status: index_code.to_string(),
                staged: true,
            });
        }

        if work_code != ' ' {
            entries.push(FileEntry {
                path: clean_path,
                status: work_code.to_string(),
                staged: false,
            });
        }
    }

    Ok(entries)
}

#[tauri::command]
fn get_repo_tree(repo_path: String) -> Result<Vec<FileEntry>, String> {
    let status_entries = get_status(repo_path.clone())?;
    let mut status_map: HashMap<String, (String, bool)> = HashMap::new();

    for entry in status_entries {
        match status_map.get_mut(&entry.path) {
            None => {
                status_map.insert(entry.path, (entry.status, entry.staged));
            }
            Some(existing) => {
                if !entry.staged {
                    *existing = (entry.status, false);
                }
            }
        }
    }

    let output = system_command("git")
        .arg("-C")
        .arg(&repo_path)
        .args(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        .output()
        .map_err(|e| format!("Falha ao executar git: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(stderr);
    }

    let mut seen: HashMap<String, bool> = HashMap::new();
    let mut entries = Vec::new();

    for raw in output.stdout.split(|b| *b == 0) {
        if raw.is_empty() {
            continue;
        }
        let path = String::from_utf8_lossy(raw).to_string();
        if seen.contains_key(&path) {
            continue;
        }
        seen.insert(path.clone(), true);

        if let Some((status, staged)) = status_map.remove(&path) {
            entries.push(FileEntry {
                path,
                status,
                staged,
            });
        } else {
            entries.push(FileEntry {
                path,
                status: String::new(),
                staged: false,
            });
        }
    }

    // Inclui arquivos restantes do status (ex.: removidos / deletados)
    for (path, (status, staged)) in status_map {
        entries.push(FileEntry {
            path,
            status,
            staged,
        });
    }

    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

#[tauri::command]
fn get_commits(repo_path: String, limit: usize) -> Result<Vec<CommitEntry>, String> {
    if !has_head(&repo_path) {
        return Ok(Vec::new());
    }

    let max_arg = format!("-n{limit}");
    let out = run_git(
        &repo_path,
        &[
            "log",
            "--all",
            "--topo-order",
            &max_arg,
            "--pretty=format:%H%x1f%h%x1f%P%x1f%an%x1f%cr%x1f%s%x1f%D",
        ],
    )?;

    let mut commits = Vec::new();
    for line in out.lines() {
        let cols: Vec<&str> = line.split('\x1f').collect();
        if cols.len() < 7 {
            continue;
        }
        let parents = if cols[2].trim().is_empty() {
            Vec::new()
        } else {
            cols[2].split_whitespace().map(|s| s.to_string()).collect()
        };
        commits.push(CommitEntry {
            hash: cols[0].to_string(),
            short_hash: cols[1].to_string(),
            parents,
            author: cols[3].to_string(),
            date: cols[4].to_string(),
            message: cols[5].to_string(),
            refs: cols[6].to_string(),
        });
    }

    Ok(commits)
}

#[tauri::command]
fn get_reflog(repo_path: String, limit: usize) -> Result<Vec<ReflogEntry>, String> {
    if !has_head(&repo_path) {
        return Ok(Vec::new());
    }

    let max_arg = format!("-n{limit}");
    let out = run_git(
        &repo_path,
        &[
            "reflog",
            &max_arg,
            "--pretty=format:%H%x1f%h%x1f%gd%x1f%gs%x1f%cr",
        ],
    )?;

    let mut entries = Vec::new();
    for line in out.lines() {
        let cols: Vec<&str> = line.split('\x1f').collect();
        if cols.len() < 5 {
            continue;
        }
        entries.push(ReflogEntry {
            hash: cols[0].to_string(),
            short_hash: cols[1].to_string(),
            selector: cols[2].to_string(),
            action: cols[3].to_string(),
            date: cols[4].to_string(),
        });
    }

    Ok(entries)
}

#[tauri::command]
fn get_commit_files(repo_path: String, hash: String) -> Result<Vec<FileEntry>, String> {
    let out = run_git(
        &repo_path,
        &[
            "diff-tree",
            "--diff-merges=first-parent",
            "--root",
            "--no-commit-id",
            "--name-status",
            "-r",
            &hash,
        ],
    )?;
    let mut entries = Vec::new();
    for line in out.lines() {
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() >= 2 {
            let status = cols[0].chars().next().unwrap_or('M').to_string();
            let path = cols.last().copied().unwrap_or("").trim().to_string();
            if !path.is_empty() {
                entries.push(FileEntry {
                    path,
                    status,
                    staged: true,
                });
            }
        }
    }
    Ok(entries)
}

#[tauri::command]
fn get_diff(
    repo_path: String,
    file_path: String,
    staged: bool,
    commit_hash: Option<String>,
) -> Result<String, String> {
    if let Some(hash) = commit_hash {
        return run_git(
            &repo_path,
            &["show", "--pretty=format:", "--diff-merges=first-parent", &hash, "--", &file_path],
        );
    }

    if staged {
        return run_git(&repo_path, &["diff", "--cached", "--", &file_path]);
    }

    if is_tracked(&repo_path, &file_path) {
        return run_git(&repo_path, &["diff", "--", &file_path]);
    }

    let full_path = std::path::Path::new(&repo_path).join(&file_path);
    let content = std::fs::read_to_string(full_path)
        .map_err(|_| "Arquivo binário ou inacessível para diff.".to_string())?;
    let line_count = content.lines().count();
    let mut fake_diff = format!("--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{line_count} @@\n");
    for line in content.lines() {
        fake_diff.push('+');
        fake_diff.push_str(line);
        fake_diff.push('\n');
    }
    Ok(fake_diff)
}

#[tauri::command]
fn stage_file(repo_path: String, file_path: String) -> Result<(), String> {
    run_git(&repo_path, &["add", "--", &file_path])?;
    Ok(())
}

#[tauri::command]
fn unstage_file(repo_path: String, file_path: String) -> Result<(), String> {
    if has_head(&repo_path) {
        run_git(&repo_path, &["restore", "--staged", "--", &file_path])?;
    } else {
        run_git(&repo_path, &["rm", "--cached", "--", &file_path])?;
    }
    Ok(())
}

#[tauri::command]
fn discard_file(repo_path: String, file_path: String, status: String) -> Result<(), String> {
    if status == "U" {
        run_git(&repo_path, &["clean", "-f", "--", &file_path])?;
    } else {
        run_git(&repo_path, &["restore", "--", &file_path])?;
    }
    Ok(())
}

#[tauri::command]
fn stage_all(repo_path: String) -> Result<(), String> {
    run_git(&repo_path, &["add", "-A"])?;
    Ok(())
}

#[tauri::command]
fn unstage_all(repo_path: String) -> Result<(), String> {
    if has_head(&repo_path) {
        run_git(&repo_path, &["restore", "--staged", "."])?;
    } else {
        run_git(&repo_path, &["rm", "--cached", "-r", "."])?;
    }
    Ok(())
}

#[tauri::command]
fn commit_changes(repo_path: String, message: String) -> Result<String, String> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err("A mensagem de commit não pode estar vazia.".into());
    }
    let status = run_git(&repo_path, &["status", "--porcelain=v1"])?;
    if status.trim().is_empty() {
        return Err("Nenhuma alteração para commitar.".into());
    }

    run_git(&repo_path, &["add", "-A"])?;
    run_git(&repo_path, &["commit", "-m", msg])
}

#[tauri::command]
fn reset_to_commit(repo_path: String, hash: String) -> Result<String, String> {
    run_git(&repo_path, &["reset", "--hard", &hash])
}

#[tauri::command]
fn git_pull(repo_path: String) -> Result<String, String> {
    run_git(&repo_path, &["pull"])
}

/// Última versão já usada antes das tags: a numeração continua daqui.
const LAST_UNTAGGED_PATCH: u32 = 15;

/// Só o próprio SimpleGit recebe tags de versão no push.
fn is_simplegit_repo(repo_path: &str) -> bool {
    std::fs::read_to_string(Path::new(repo_path).join("src-tauri/tauri.conf.json"))
        .is_ok_and(|conf| conf.contains("\"com.local.simplegit\""))
}

fn tag_patch(line: &str) -> Option<u32> {
    line.trim().rsplit_once("v0.9.")?.1.parse().ok()
}

/// Cria e envia a próxima tag v0.9.N para o HEAD. Retorna `None` se o HEAD já tem versão.
fn push_version_tag(repo_path: &str, remote: &str) -> Result<Option<String>, String> {
    let at_head = run_git(repo_path, &["tag", "--points-at", "HEAD"])?;
    if at_head.lines().any(|l| tag_patch(l).is_some()) {
        return Ok(None);
    }

    let local = run_git(repo_path, &["tag", "-l", "v0.9.*"])?;
    let published = run_git(repo_path, &["ls-remote", "--tags", "--refs", remote])?;
    let last = local
        .lines()
        .chain(published.lines())
        .filter_map(tag_patch)
        .fold(LAST_UNTAGGED_PATCH, u32::max);
    let tag_name = format!("v0.9.{}", last + 1);

    run_git(repo_path, &["tag", &tag_name])?;
    if let Err(err) = run_git(repo_path, &["push", remote, &format!("refs/tags/{tag_name}")]) {
        // Remove a tag local para a próxima tentativa reutilizar o mesmo número
        let _ = run_git(repo_path, &["tag", "-d", &tag_name]);
        return Err(format!("{tag_name}: {err}"));
    }
    Ok(Some(tag_name))
}

#[tauri::command]
fn git_push(repo_path: String) -> Result<String, String> {
    let branch = run_git(&repo_path, &["symbolic-ref", "--short", "HEAD"])
        .map(|b| b.trim().to_string());

    if run_git(&repo_path, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).is_ok() {
        run_git(&repo_path, &["push"])?;
    } else {
        run_git(&repo_path, &["push", "-u", "origin", &branch.clone()?])?;
    }

    if !is_simplegit_repo(&repo_path) {
        return Ok("Push concluído.".into());
    }

    let remote = branch
        .and_then(|b| run_git(&repo_path, &["config", &format!("branch.{b}.remote")]))
        .map(|r| r.trim().to_string())
        .unwrap_or_else(|_| "origin".into());

    match push_version_tag(&repo_path, &remote) {
        Ok(Some(tag)) => Ok(format!("Push concluído. Tag {tag} enviada.")),
        Ok(None) => Ok("Push concluído.".into()),
        Err(err) => Err(format!("Push feito, mas a tag de versão falhou. {err}")),
    }
}

const MAIN_BRANCHES: [&str; 2] = ["main", "master"];

/// O que uma branch secundária ainda tem para acrescentar na principal.
#[derive(Serialize, Debug)]
pub struct BranchReview {
    pub tip: String,
    pub local: bool,
    pub remote: bool,
    pub commits: Vec<String>,
    pub files: Vec<String>,
    pub conflict: bool,
    pub conflict_files: Vec<String>,
}

fn require_main(repo_path: &str) -> Result<String, String> {
    let current = run_git(repo_path, &["symbolic-ref", "--short", "HEAD"])
        .map(|b| b.trim().to_string())
        .unwrap_or_default();
    if MAIN_BRANCHES.contains(&current.as_str()) {
        Ok(current)
    } else {
        Err("Entre na main para fazer merge (git switch main).".into())
    }
}

fn ref_sha(repo_path: &str, full_ref: &str) -> Option<String> {
    run_git(repo_path, &["rev-parse", "--verify", "-q", full_ref])
        .ok()
        .map(|s| s.trim().to_string())
}

fn is_ancestor(repo_path: &str, older: &str, newer: &str) -> bool {
    run_git(repo_path, &["merge-base", "--is-ancestor", older, newer]).is_ok()
}

/// Compara a branch (local e no origin) com a atual, sem alterar arquivos.
fn inspect_branch(repo_path: &str, branch: &str) -> Result<BranchReview, String> {
    if MAIN_BRANCHES.contains(&branch) {
        return Err("A branch principal nunca é apagada.".into());
    }
    let local = ref_sha(repo_path, &format!("refs/heads/{branch}"));
    let remote = ref_sha(repo_path, &format!("refs/remotes/origin/{branch}"));
    let tip = match (&local, &remote) {
        (Some(l), Some(r)) if is_ancestor(repo_path, l, r) => r.clone(),
        (Some(l), Some(r)) if is_ancestor(repo_path, r, l) => l.clone(),
        (Some(_), Some(_)) => {
            return Err("A branch local e a do GitHub divergiram. Resolva pelo terminal.".into())
        }
        (Some(sha), None) | (None, Some(sha)) => sha.clone(),
        (None, None) => return Err("Branch não encontrada.".into()),
    };

    let range = format!("HEAD..{tip}");
    let commits: Vec<String> = run_git(repo_path, &["log", "--format=%h %s", &range])?
        .lines()
        .map(str::to_string)
        .collect();

    let (mut files, mut conflict, mut conflict_files) = (Vec::new(), false, Vec::new());
    if !commits.is_empty() {
        // Simula o merge: o que mudaria nos arquivos da principal
        match run_git(repo_path, &["merge-tree", "--write-tree", "--name-only", "HEAD", &tip]) {
            Ok(out) => {
                let tree = out.lines().next().unwrap_or_default().to_string();
                files = run_git(repo_path, &["diff", "--name-only", "HEAD", &tree])?
                    .lines()
                    .map(str::to_string)
                    .collect();
            }
            // Saída do conflito: árvore, arquivos e, após linha vazia, mensagens
            Err(out) => {
                conflict = true;
                conflict_files = out
                    .lines()
                    .skip(1)
                    .take_while(|l| !l.is_empty())
                    .map(str::to_string)
                    .collect();
            }
        }
    }

    Ok(BranchReview {
        tip,
        local: local.is_some(),
        remote: remote.is_some(),
        commits,
        files,
        conflict,
        conflict_files,
    })
}

/// Branches secundárias, locais ou do origin.
#[tauri::command]
fn get_merge_branches(repo_path: String) -> Result<Vec<String>, String> {
    require_main(&repo_path)?;
    if run_git(&repo_path, &["remote", "get-url", "origin"]).is_ok() {
        run_git(&repo_path, &["fetch", "--prune", "origin"])
            .map_err(|e| format!("Não foi possível consultar o GitHub. {e}"))?;
    }
    let out = run_git(
        &repo_path,
        &["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"],
    )?;
    let mut names: Vec<String> = out
        .lines()
        .filter_map(|r| {
            r.strip_prefix("refs/heads/")
                .or_else(|| r.strip_prefix("refs/remotes/origin/"))
        })
        .filter(|n| *n != "HEAD" && !MAIN_BRANCHES.contains(n))
        .map(str::to_string)
        .collect();
    names.sort();
    names.dedup();
    Ok(names)
}

#[tauri::command]
fn review_branch(repo_path: String, branch: String) -> Result<BranchReview, String> {
    require_main(&repo_path)?;
    inspect_branch(&repo_path, &branch)
}

/// Traz o que falta para a principal e apaga a branch secundária.
/// `tip` é o commit revisado: se a branch mudou desde a revisão, nada é feito.
#[tauri::command]
fn finish_branch(repo_path: String, branch: String, tip: String) -> Result<String, String> {
    let main = require_main(&repo_path)?;
    let review = inspect_branch(&repo_path, &branch)?;
    if review.tip != tip {
        return Err("A branch mudou depois da revisão. Abra o Merge de novo.".into());
    }
    if review.conflict {
        return Err(format!(
            "Conflito em: {}. Resolva pelo terminal.",
            review.conflict_files.join(", ")
        ));
    }

    let merged = !review.files.is_empty();
    if merged {
        if !run_git(&repo_path, &["status", "--porcelain=v1"])?.trim().is_empty() {
            return Err("Faça o commit ou descarte as alterações antes do merge.".into());
        }
        let message = format!("Merge branch '{branch}'");
        if let Err(err) = run_git(&repo_path, &["merge", "-m", &message, &tip]) {
            let _ = run_git(&repo_path, &["merge", "--abort"]);
            return Err(format!("Merge cancelado. {err}"));
        }
    }

    // O GitHub primeiro: se falhar, a branch local continua para tentar de novo.
    // O lease recusa a exclusão se alguém tiver enviado algo depois da revisão.
    if review.remote {
        let full = format!("refs/heads/{branch}");
        let sha = ref_sha(&repo_path, &format!("refs/remotes/origin/{branch}"))
            .ok_or("Branch não encontrada no GitHub.")?;
        run_git(
            &repo_path,
            &["push", &format!("--force-with-lease={full}:{sha}"), "origin", &format!(":{full}")],
        )
        .map_err(|e| format!("A branch não foi apagada no GitHub. {e}"))?;
    }
    if review.local {
        run_git(&repo_path, &["branch", "-D", &branch])
            .map_err(|e| format!("A branch local não foi apagada. {e}"))?;
    }

    Ok(if merged {
        format!("{branch} entrou na {main} e foi apagada. Faça o Push.")
    } else {
        format!("Nada faltava na {main}: {branch} foi apagada.")
    })
}

#[tauri::command]
fn open_file_default(repo_path: String, file_path: String) -> Result<(), String> {
    let root = Path::new(&repo_path)
        .canonicalize()
        .map_err(|_| "Pasta do repositório não encontrada.".to_string())?;
    let candidate = root.join(&file_path);
    if !candidate.exists() {
        return Err("Arquivo não existe mais no disco.".into());
    }
    let full_path = candidate
        .canonicalize()
        .map_err(|_| "Não foi possível resolver o caminho do arquivo.".to_string())?;
    if !full_path.starts_with(&root) {
        return Err("Caminho fora do repositório não é permitido.".into());
    }

    system_command("xdg-open")
        .arg(&full_path)
        .spawn()
        .map_err(|e| format!("Falha ao abrir arquivo com o app do sistema (xdg-open): {e}"))?;
    Ok(())
}

#[tauri::command]
fn open_system_terminal(repo_path: String) -> Result<String, String> {
    let mut candidates: Vec<String> = Vec::new();
    if let Ok(env_term) = std::env::var("TERMINAL") {
        if !env_term.trim().is_empty() {
            candidates.push(env_term);
        }
    }
    for term in [
        "kgx",
        "gnome-terminal",
        "ptyxis",
        "kitty",
        "alacritty",
        "foot",
        "wezterm",
        "xterm",
    ] {
        candidates.push(term.to_string());
    }

    for term in candidates {
        let mut cmd = system_command(&term);
        cmd.current_dir(&repo_path);
        match term.as_str() {
            "ptyxis" => {
                cmd.arg("--new-window")
                    .arg("--")
                    .arg("sh")
                    .arg("-c")
                    .arg("cd \"$1\" && exec \"${SHELL:-bash}\"")
                    .arg("sh")
                    .arg(&repo_path);
            }
            "gnome-terminal" | "kgx" => {
                cmd.arg("--working-directory").arg(&repo_path);
            }
            "wezterm" => {
                cmd.arg("start").arg("--cwd").arg(&repo_path);
            }
            _ => {}
        }
        if cmd.spawn().is_ok() {
            return Ok(format!("Terminal aberto ({term})"));
        }
    }

    Err("Nenhum emulador de terminal encontrado. Defina a variável $TERMINAL.".into())
}

fn should_notify_event(repo_root: &Path, event: &Event) -> bool {
    if matches!(event.kind, EventKind::Access(_) | EventKind::Other) {
        return false;
    }

    for path in &event.paths {
        let rel = match path.strip_prefix(repo_root) {
            Ok(p) => p,
            Err(_) => continue,
        };

        let mut comps = rel.components().filter_map(|c| match c {
            Component::Normal(s) => s.to_str(),
            _ => None,
        });

        let first = match comps.next() {
            Some(s) => s,
            None => continue,
        };

        if first == ".git" {
            match comps.next() {
                Some("HEAD") | Some("index") | Some("refs") => return true,
                _ => continue,
            }
        }

        if rel.components().any(|c| {
            matches!(
                c,
                Component::Normal(s) if s == "target" || s == "node_modules"
            )
        }) {
            continue;
        }

        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.ends_with(".lock") || name.ends_with('~') {
                continue;
            }
        }

        return true;
    }

    false
}

#[tauri::command]
fn watch_repo(
    app: AppHandle,
    state: State<'_, WatcherState>,
    repo_path: String,
) -> Result<(), String> {
    let root = Path::new(&repo_path);
    if !root.exists() {
        return Err("Pasta do repositório não encontrada.".into());
    }

    let (tx, rx) = mpsc::channel::<()>();
    let root_for_filter = root.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        if let Ok(event) = res {
            if should_notify_event(&root_for_filter, &event) {
                let _ = tx.send(());
            }
        }
    })
    .map_err(|e| format!("Falha ao iniciar observador de arquivos: {e}"))?;

    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| format!("Falha ao observar pasta do repositório: {e}"))?;

    let repo_for_emit = repo_path.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            loop {
                match rx.recv_timeout(Duration::from_millis(300)) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            let _ = app.emit("repo-changed", &repo_for_emit);
        }
    });

    let mut guard = state
        .0
        .lock()
        .map_err(|_| "Falha ao atualizar estado do observador.".to_string())?;
    *guard = Some(watcher);

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(WatcherState(Mutex::new(None)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_repo_info,
            get_status,
            get_repo_tree,
            get_commits,
            get_reflog,
            get_commit_files,
            get_diff,
            stage_file,
            unstage_file,
            discard_file,
            stage_all,
            unstage_all,
            commit_changes,
            reset_to_commit,
            git_pull,
            git_push,
            get_merge_branches,
            review_branch,
            finish_branch,
            open_file_default,
            open_system_terminal,
            watch_repo
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o SimpleGit");
}
