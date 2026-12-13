use serde::Serialize;
use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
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

#[cfg(target_os = "windows")]
mod win_job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    type Handle = *mut c_void;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> Handle;
        fn SetInformationJobObject(
            h_job: Handle,
            job_object_information_class: u32,
            lp_job_object_information: *const c_void,
            cb_job_object_information_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: Handle, h_process: Handle) -> i32;
        fn CloseHandle(h_object: Handle) -> i32;
    }

    /// Win32 Job Object that automatically terminates all assigned child trees if the host crashes.
    pub struct KillOnCloseJob(Handle);

    // SAFETY: Win32 kernel Job handles are thread-safe OS objects.
    unsafe impl Send for KillOnCloseJob {}
    unsafe impl Sync for KillOnCloseJob {}

    impl KillOnCloseJob {
        pub fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info = JobObjectExtendedLimitInformation::default();
                info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    (&raw const info).cast::<c_void>(),
                    std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
                );
                if ok == 0 {
                    CloseHandle(handle);
                    return None;
                }
                Some(Self(handle))
            }
        }

        pub fn assign(&self, child: &Child) {
            unsafe {
                let proc_handle = child.as_raw_handle();
                let _ = AssignProcessToJobObject(self.0, proc_handle);
            }
        }
    }

    impl Drop for KillOnCloseJob {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CloseHandle(self.0);
                }
            }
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
    generation: Arc<AtomicU64>,
    #[cfg(target_os = "windows")]
    job: Arc<Option<win_job::KillOnCloseJob>>,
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
            generation: Arc::new(AtomicU64::new(0)),
            #[cfg(target_os = "windows")]
            job: Arc::new(win_job::KillOnCloseJob::new()),
        }
    }

    fn is_current(&self, epoch: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == epoch
    }

    pub fn current_status(&self) -> BackendStatus {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.status.clone()
    }

    fn set_status_for_epoch(&self, epoch: u64, app: &AppHandle, status: BackendStatus) {
        if !self.is_current(epoch) {
            return;
        }
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if !self.is_current(epoch) {
                return;
            }
            guard.status = status.clone();
        }
        let _ = app.emit(BACKEND_STATUS_EVENT, status);
    }

    fn assign_to_job(&self, child: &Child) {
        #[cfg(target_os = "windows")]
        if let Some(job) = self.job.as_ref() {
            job.assign(child);
        }
        #[cfg(not(target_os = "windows"))]
        let _ = child;
    }

    fn set_child(&self, epoch: u64, mut child: Child) -> bool {
        self.assign_to_job(&child);
        let old = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if !self.is_current(epoch) {
                drop(guard);
                kill_process_tree(&mut child);
                return false;
            }
            let prev = guard.child.take();
            guard.child = Some(child);
            prev
        };
        if let Some(mut old_child) = old {
            kill_process_tree(&mut old_child);
        }
        true
    }

    fn take_child_by_pid(&self, pid: u32) -> Option<Child> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.child.as_ref().is_some_and(|c| c.id() == pid) {
            guard.child.take()
        } else {
            None
        }
    }

    fn check_child_exited(&self, pid: u32) -> Option<ExitStatus> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(child) = guard.child.as_mut()
            && child.id() == pid
            && let Ok(Some(status)) = child.try_wait()
        {
            guard.child = None;
            return Some(status);
        }
        None
    }

    pub fn shutdown(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        let child = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.child.take()
        };
        if let Some(mut child) = child {
            let pid = child.id();
            log::info!("Shutting down backend child process tree (pid={pid})");
            kill_process_tree(&mut child);
        }
    }

    fn shutdown_if_epoch(&self, epoch: u64) {
        if !self.is_current(epoch) {
            return;
        }
        let child = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if !self.is_current(epoch) {
                None
            } else {
                guard.child.take()
            }
        };
        if let Some(mut child) = child {
            kill_process_tree(&mut child);
        }
    }

    pub fn start_async(&self, app: AppHandle) {
        let epoch = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let mode = if cfg!(debug_assertions) {
            "dev"
        } else {
            "prod"
        };
        let initial = BackendStatus::new(
            "starting",
            mode,
            None,
            "Starting LoRA Studio backend...",
            Some(5),
        );
        let prev_child = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.status = initial.clone();
            guard.child.take()
        };
        let _ = app.emit(BACKEND_STATUS_EVENT, initial);

        let manager = self.clone();
        std::thread::spawn(move || {
            if let Some(mut old) = prev_child {
                kill_process_tree(&mut old);
            }
            if !manager.is_current(epoch) {
                return;
            }
            if cfg!(debug_assertions) {
                manager.run_dev_mode(epoch, &app);
            } else {
                manager.run_prod_mode(epoch, &app);
            }
        });
    }

    fn run_dev_mode(&self, epoch: u64, app: &AppHandle) {
        let base_url = std::env::var("LORA_STUDIO_API_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:8000".to_string());

        self.set_status_for_epoch(
            epoch,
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
            if !self.is_current(epoch) {
                return;
            }
            if check_health(&host, port) {
                self.set_status_for_epoch(
                    epoch,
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
                self.set_status_for_epoch(
                    epoch,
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
        self.set_status_for_epoch(
            epoch,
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

    fn run_prod_mode(&self, epoch: u64, app: &AppHandle) {
        let data_dir = resolve_data_dir(app);
        if let Err(err) = std::fs::create_dir_all(&data_dir) {
            self.set_status_for_epoch(
                epoch,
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

        let uv_bin_opt = resolve_uv_binary(app, &data_dir);

        if needs_bootstrap {
            self.set_status_for_epoch(
                epoch,
                app,
                BackendStatus::new(
                    "bootstrapping",
                    "prod",
                    None,
                    "Preparing local Python environment via uv...",
                    Some(15),
                ),
            );

            if let Err(err) =
                self.bootstrap_venv(epoch, app, &data_dir, &venv_dir, uv_bin_opt.clone())
            {
                if self.is_current(epoch) {
                    self.set_status_for_epoch(
                        epoch,
                        app,
                        BackendStatus::new("error", "prod", None, err, None),
                    );
                }
                return;
            }

            let _ = std::fs::write(&stamp_path, &expected_version);
        }

        if !self.is_current(epoch) {
            return;
        }

        // Allocate ephemeral port right before spawning uvicorn (after slow bootstrap)
        let port = match find_free_port() {
            Ok(p) => p,
            Err(err) => {
                self.set_status_for_epoch(
                    epoch,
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
        self.set_status_for_epoch(
            epoch,
            app,
            BackendStatus::new(
                "starting",
                "prod",
                Some(base_url.clone()),
                format!("Starting LoRA Studio engine on port {port}..."),
                Some(85),
            ),
        );

        let log_path = data_dir.join("logs").join("backend.log");
        let stderr_stdio = open_backend_log(&log_path)
            .map(Stdio::from)
            .unwrap_or_else(Stdio::null);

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
        .stderr(stderr_stdio);

        if let Some(uv_bin) = &uv_bin_opt {
            cmd.env("LORA_STUDIO_UV_BIN", uv_bin);
        }

        configure_spawn_isolation(&mut cmd);

        let child = match cmd.spawn() {
            Ok(child) => child,
            Err(err) => {
                self.set_status_for_epoch(
                    epoch,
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

        let child_pid = child.id();
        if !self.set_child(epoch, child) {
            return;
        }

        for _ in 0..100 {
            if !self.is_current(epoch) {
                return;
            }
            if check_health("127.0.0.1", port) {
                self.set_status_for_epoch(
                    epoch,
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
            if let Some(exit_status) = self.check_child_exited(child_pid) {
                let tail = read_log_tail(&log_path);
                let detail = if tail.is_empty() {
                    format!("Backend server exited early ({exit_status}).")
                } else {
                    format!("Backend server exited early ({exit_status}): {tail}")
                };
                self.set_status_for_epoch(
                    epoch,
                    app,
                    BackendStatus::new("error", "prod", None, detail, None),
                );
                return;
            }
            std::thread::sleep(Duration::from_millis(300));
        }

        self.shutdown_if_epoch(epoch);
        let tail = read_log_tail(&log_path);
        let detail = if tail.is_empty() {
            "Backend server timed out waiting for /api/health".to_string()
        } else {
            format!("Backend server timed out waiting for /api/health: {tail}")
        };
        self.set_status_for_epoch(
            epoch,
            app,
            BackendStatus::new("error", "prod", None, detail, None),
        );
    }

    fn bootstrap_venv(
        &self,
        epoch: u64,
        app: &AppHandle,
        data_dir: &Path,
        venv_dir: &Path,
        uv_bin_opt: Option<PathBuf>,
    ) -> Result<(), String> {
        let uv_bin = uv_bin_opt.ok_or_else(|| {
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
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        configure_spawn_isolation(&mut cmd);

        let mut child = cmd.spawn().map_err(|err| {
            if err.kind() == std::io::ErrorKind::NotFound {
                "Could not find `uv` binary to bootstrap Python environment. Install uv or reinstall LoRA Studio."
                    .to_string()
            } else {
                format!("Failed to spawn uv bootstrap: {err}")
            }
        })?;

        let stderr = child.stderr.take();
        let child_pid = child.id();
        if !self.set_child(epoch, child) {
            return Err("Bootstrap cancelled.".to_string());
        }

        let mut last_stderr_line: Option<String> = None;
        if let Some(stderr) = stderr {
            let reader = BufReader::new(stderr);
            let mut progress: u8 = 20;
            for line in reader.lines().map_while(Result::ok) {
                if !self.is_current(epoch) {
                    return Err("Bootstrap cancelled.".to_string());
                }
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    last_stderr_line = Some(trimmed.to_string());
                    progress = (progress + 3).min(80);
                    self.set_status_for_epoch(
                        epoch,
                        app,
                        BackendStatus::new(
                            "bootstrapping",
                            "prod",
                            None,
                            trimmed.to_string(),
                            Some(progress),
                        ),
                    );
                }
            }
        }

        let exit = if let Some(mut child) = self.take_child_by_pid(child_pid) {
            child
                .wait()
                .map_err(|err| format!("Failed while waiting for uv bootstrap: {err}"))?
        } else {
            return Err("Bootstrap cancelled.".to_string());
        };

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

fn configure_spawn_isolation(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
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

    #[cfg(unix)]
    {
        let pgid = format!("-{}", child.id());
        let _ = Command::new("kill")
            .args(["-TERM", "--", &pgid])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();

        for _ in 0..30 {
            if let Ok(Some(_)) = child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }

        let _ = Command::new("kill")
            .args(["-KILL", "--", &pgid])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }

    let _ = child.kill();
    let _ = child.wait();
}

fn open_backend_log(path: &Path) -> Option<File> {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)
        .ok()
}

fn read_log_tail(path: &Path) -> String {
    let Ok(content) = std::fs::read_to_string(path) else {
        return String::new();
    };
    content
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .map(|line| line.trim().chars().take(180).collect())
        .unwrap_or_default()
}

fn find_free_port() -> std::io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
}

fn parse_host_port(url: &str) -> Option<(String, u16)> {
    let (default_port, stripped) = if let Some(rest) = url.strip_prefix("https://") {
        (443, rest)
    } else if let Some(rest) = url.strip_prefix("http://") {
        (80, rest)
    } else {
        (80, url)
    };
    let authority = stripped.split('/').next()?.trim();
    if authority.is_empty() {
        return None;
    }
    if let Some(rest) = authority.strip_prefix('[') {
        let (ipv6_host, after) = rest.split_once(']')?;
        if let Some(port_str) = after.strip_prefix(':') {
            let port = port_str.parse::<u16>().ok()?;
            return Some((ipv6_host.to_string(), port));
        }
        return Some((ipv6_host.to_string(), default_port));
    }
    if let Some((host, port_str)) = authority.rsplit_once(':')
        && let Ok(port) = port_str.parse::<u16>()
    {
        return Some((host.to_string(), port));
    }
    Some((authority.to_string(), default_port))
}

fn check_health(host: &str, port: u16) -> bool {
    let Ok(addrs) = (host, port).to_socket_addrs() else {
        return false;
    };
    let mut connected = None;
    for addr in addrs {
        if let Ok(stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) {
            connected = Some(stream);
            break;
        }
    }
    let Some(mut stream) = connected else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let host_header = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let request =
        format!("GET /api/health HTTP/1.1\r\nHost: {host_header}\r\nConnection: close\r\n\r\n");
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

fn find_in_path(bin_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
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

    find_in_path(bin_name)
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
