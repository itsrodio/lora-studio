use serde::Serialize;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const BACKEND_STATUS_EVENT: &str = "backend-status";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendStatus {
    pub state: String,
    pub mode: String,
    pub base_url: Option<String>,
    pub message: String,
    pub progress: Option<u8>,
}

impl BackendStatus {
    fn new(
        state: &str,
        mode: &str,
        base_url: Option<String>,
        message: impl Into<String>,
        progress: Option<u8>,
    ) -> Self {
        Self {
            state: state.to_string(),
            mode: mode.to_string(),
            base_url,
            message: message.into(),
            progress,
        }
    }
}

struct InnerState {
    status: BackendStatus,
    child: Option<Child>,
}

#[derive(Clone)]
pub struct BackendManager {
    inner: Arc<Mutex<InnerState>>,
}

impl BackendManager {
    pub fn new() -> Self {
        let mode = if cfg!(debug_assertions) {
            "dev"
        } else {
            "prod"
        };
        Self {
            inner: Arc::new(Mutex::new(InnerState {
                status: BackendStatus::new(
                    "starting",
                    mode,
                    None,
                    "Initializing backend connection...",
                    Some(0),
                ),
                child: None,
            })),
        }
    }

    pub fn current_status(&self) -> BackendStatus {
        self.inner
            .lock()
            .map(|guard| guard.status.clone())
            .unwrap_or_else(|_| {
                BackendStatus::new("error", "unknown", None, "State lock poisoned", None)
            })
    }

    fn set_status(&self, app: &AppHandle, status: BackendStatus) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.status = status.clone();
        }
        let _ = app.emit(BACKEND_STATUS_EVENT, status);
    }

    fn set_child(&self, child: Child) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut old) = guard.child.take() {
                let _ = old.kill();
                let _ = old.wait();
            }
            guard.child = Some(child);
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.inner.lock()
            && let Some(mut child) = guard.child.take()
        {
            let pid = child.id();
            log::info!("Shutting down backend child process tree (pid={pid})");
            kill_process_tree(&mut child);
        }
    }

    pub fn start_async(&self, app: AppHandle) {
        let manager = self.clone();
        std::thread::spawn(move || {
            if cfg!(debug_assertions) {
                manager.run_dev_mode(&app);
            } else {
                manager.run_prod_mode(&app);
            }
        });
    }

    fn run_dev_mode(&self, app: &AppHandle) {
        let base_url = std::env::var("LORA_STUDIO_API_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:8000".to_string());

        self.set_status(
            app,
            BackendStatus::new(
                "starting",
                "dev",
                Some(base_url.clone()),
                format!("Connecting to dev backend at {base_url}..."),
                Some(25),
            ),
        );

        let (host, port) = parse_host_port(&base_url).unwrap_or(("127.0.0.1".to_string(), 8000));

        for attempt in 1..=15 {
            if check_health(&host, port) {
                self.set_status(
                    app,
                    BackendStatus::new(
                        "ready",
                        "dev",
                        Some(base_url),
                        "Connected to dev backend",
                        Some(100),
                    ),
                );
                return;
            }
            if attempt == 3 {
                self.set_status(
                    app,
                    BackendStatus::new(
                        "starting",
                        "dev",
                        Some(base_url.clone()),
                        "Waiting for dev backend (run `pnpm run dev:backend`)...",
                        Some(50),
                    ),
                );
            }
            std::thread::sleep(Duration::from_millis(600));
        }

        // Keep base_url available so the web UI can keep polling once the user starts uvicorn.
        self.set_status(
            app,
            BackendStatus::new(
                "error",
                "dev",
                Some(base_url),
                "Dev backend not reachable yet. Start it with `pnpm run dev:backend`.",
                None,
            ),
        );
    }

    fn run_prod_mode(&self, app: &AppHandle) {
        self.shutdown();

        let port = match find_free_port() {
            Ok(p) => p,
            Err(err) => {
                self.set_status(
                    app,
                    BackendStatus::new(
                        "error",
                        "prod",
                        None,
                        format!("Failed to allocate local port: {err}"),
                        None,
                    ),
                );
                return;
            }
        };

        let base_url = format!("http://127.0.0.1:{port}");
        let data_dir = resolve_data_dir(app);
        if let Err(err) = std::fs::create_dir_all(&data_dir) {
            self.set_status(
                app,
                BackendStatus::new(
                    "error",
                    "prod",
                    None,
                    format!("Failed to create app data directory: {err}"),
                    None,
                ),
            );
            return;
        }

        let venv_dir = data_dir.join(".venv");
        let python_bin = venv_python_path(&venv_dir);
        let expected_version = app.package_info().version.to_string();
        let stamp_path = venv_dir.join(".lora-studio-version");
        let synced_version = std::fs::read_to_string(&stamp_path).ok();
        let needs_bootstrap = !python_bin.is_file()
            || synced_version.as_deref().map(str::trim) != Some(expected_version.as_str());

        if needs_bootstrap {
            self.set_status(
                app,
                BackendStatus::new(
                    "bootstrapping",
                    "prod",
                    Some(base_url.clone()),
                    "Preparing local Python environment via uv...",
                    Some(15),
                ),
            );

            if let Err(err) = self.bootstrap_venv(app, &data_dir, &venv_dir, &base_url) {
                self.set_status(app, BackendStatus::new("error", "prod", None, err, None));
                return;
            }

            let _ = std::fs::write(&stamp_path, &expected_version);
        }

        self.set_status(
            app,
            BackendStatus::new(
                "starting",
                "prod",
                Some(base_url.clone()),
                format!("Starting LoRA Studio engine on port {port}..."),
                Some(85),
            ),
        );

        let mut cmd = Command::new(&python_bin);
        cmd.args([
            "-m",
            "uvicorn",
            "backend:app",
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
        ])
        .env("LORA_STUDIO_DATA_DIR", &data_dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let child = match cmd.spawn() {
            Ok(child) => child,
            Err(err) => {
                self.set_status(
                    app,
                    BackendStatus::new(
                        "error",
                        "prod",
                        None,
                        format!("Failed to start backend server: {err}"),
                        None,
                    ),
                );
                return;
            }
        };

        self.set_child(child);

        for _ in 0..100 {
            if check_health("127.0.0.1", port) {
                self.set_status(
                    app,
                    BackendStatus::new(
                        "ready",
                        "prod",
                        Some(base_url),
                        "Backend engine ready",
                        Some(100),
                    ),
                );
                return;
            }
            std::thread::sleep(Duration::from_millis(300));
        }

        self.shutdown();
        self.set_status(
            app,
            BackendStatus::new(
                "error",
                "prod",
                None,
                "Backend server timed out waiting for /api/health",
                None,
            ),
        );
    }

    fn bootstrap_venv(
        &self,
        app: &AppHandle,
        data_dir: &Path,
        venv_dir: &Path,
        base_url: &str,
    ) -> Result<(), String> {
        let uv_bin = resolve_uv_binary(app, data_dir).ok_or_else(|| {
            "Could not find `uv` binary to bootstrap Python environment. Install uv or reinstall LoRA Studio."
                .to_string()
        })?;

        let backend_dir = resolve_backend_source_dir(app, data_dir).ok_or_else(|| {
            "Could not locate bundled backend package for bootstrapping.".to_string()
        })?;

        let mut cmd = Command::new(&uv_bin);
        cmd.args(["sync", "--locked", "--no-dev", "--no-editable"])
            .current_dir(&backend_dir)
            .env("UV_PROJECT_ENVIRONMENT", venv_dir)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|err| format!("Failed to spawn uv bootstrap: {err}"))?;

        let mut last_stderr_line: Option<String> = None;
        if let Some(stderr) = child.stderr.take() {
            let reader = BufReader::new(stderr);
            let mut progress: u8 = 20;
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    last_stderr_line = Some(trimmed.to_string());
                    progress = (progress + 3).min(80);
                    self.set_status(
                        app,
                        BackendStatus::new(
                            "bootstrapping",
                            "prod",
                            Some(base_url.to_string()),
                            trimmed.to_string(),
                            Some(progress),
                        ),
                    );
                }
            }
        }

        let exit = child
            .wait()
            .map_err(|err| format!("Failed while waiting for uv bootstrap: {err}"))?;

        if !exit.success() {
            let detail = last_stderr_line
                .map(|line| format!(": {line}"))
                .unwrap_or_default();
            return Err(format!("uv bootstrap exited with status {exit}{detail}"));
        }

        Ok(())
    }
}

impl Default for BackendManager {
    fn default() -> Self {
        Self::new()
    }
}

fn kill_process_tree(child: &mut Child) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }

    let _ = child.kill();
    let _ = child.wait();
}

fn find_free_port() -> std::io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
}

fn parse_host_port(url: &str) -> Option<(String, u16)> {
    let stripped = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))
        .unwrap_or(url);
    let authority = stripped.split('/').next()?;
    let (host, port_str) = authority.rsplit_once(':')?;
    let port = port_str.parse::<u16>().ok()?;
    Some((host.to_string(), port))
}

fn check_health(host: &str, port: u16) -> bool {
    let addr = format!("{host}:{port}");
    let Ok(mut stream) = TcpStream::connect_timeout(
        &addr
            .parse()
            .unwrap_or_else(|_| ([127, 0, 0, 1], port).into()),
        Duration::from_millis(500),
    ) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let request =
        format!("GET /api/health HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 64];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => {
            let head = String::from_utf8_lossy(&buf[..n]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        _ => false,
    }
}

fn resolve_data_dir(app: &AppHandle) -> PathBuf {
    if let Ok(env_dir) = std::env::var("LORA_STUDIO_DATA_DIR") {
        return PathBuf::from(env_dir);
    }
    if let Ok(dir) = app.path().app_data_dir() {
        return dir;
    }
    std::env::temp_dir().join("lora-studio")
}

fn venv_python_path(venv_dir: &Path) -> PathBuf {
    if cfg!(target_os = "windows") {
        venv_dir.join("Scripts").join("python.exe")
    } else {
        venv_dir.join("bin").join("python")
    }
}

fn resolve_uv_binary(app: &AppHandle, data_dir: &Path) -> Option<PathBuf> {
    let bin_name = if cfg!(target_os = "windows") {
        "uv.exe"
    } else {
        "uv"
    };

    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("bin").join(bin_name);
        if bundled.is_file() {
            return Some(bundled);
        }
    }

    let local = data_dir.join("bin").join(bin_name);
    if local.is_file() {
        return Some(local);
    }

    Some(PathBuf::from(bin_name))
}

fn resolve_backend_source_dir(app: &AppHandle, data_dir: &Path) -> Option<PathBuf> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("backend");
        if bundled.join("pyproject.toml").is_file() {
            return Some(bundled);
        }
    }

    let local = data_dir.join("backend");
    if local.join("pyproject.toml").is_file() {
        return Some(local);
    }

    if let Ok(cwd) = std::env::current_dir() {
        let candidate = cwd.join("backend");
        if candidate.join("pyproject.toml").is_file() {
            return Some(candidate);
        }
    }

    None
}
