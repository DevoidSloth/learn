//! Learn desktop shell.
//!
//! Starts the bundled Learn server (a single compiled Bun binary shipped as a
//! sidecar) on a free localhost port, waits for it to come up, then opens a
//! native window onto it. The server is stopped when the app quits.
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent, TitleBarStyle, WebviewUrl, WebviewWindowBuilder};

struct Server(Mutex<Option<Child>>);

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(43141)
}

fn wait_for(port: u16, timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(80));
    }
    false
}

/// The sidecar sits next to the main executable (Contents/MacOS in a bundle,
/// target/<profile> in development).
fn sidecar_path() -> PathBuf {
    let exe = std::env::current_exe().expect("current exe");
    exe.parent().expect("exe dir").join("learn-server")
}

pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let port = free_port();
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let web_dir = app.path().resource_dir()?.join("web");
            let log = std::fs::File::create(data_dir.join("server.log"))?;

            let child = Command::new(sidecar_path())
                .env("PORT", port.to_string())
                .env("LEARN_DATA_DIR", &data_dir)
                .env("LEARN_WEB_DIST", &web_dir)
                .stdout(Stdio::from(log.try_clone()?))
                .stderr(Stdio::from(log))
                .spawn()
                .map_err(|e| format!("could not start the Learn server: {e}"))?;
            app.manage(Server(Mutex::new(Some(child))));

            if !wait_for(port, Duration::from_secs(20)) {
                return Err("the Learn server did not start; see server.log in the app data folder".into());
            }

            let url = format!("http://127.0.0.1:{port}/").parse().expect("url");
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Learn")
                // Lets the UI know it's inside the app (traffic-light clearance, drag regions).
                .initialization_script("window.__LEARN_APP__ = true; document.documentElement.classList.add('in-app');")
                .inner_size(1380.0, 880.0)
                .min_inner_size(900.0, 600.0)
                // Let the page receive dropped files itself (reference files are dropped onto subjects).
                .disable_drag_drop_handler()
                .background_color(tauri::window::Color(22, 22, 24, 255));
            #[cfg(target_os = "macos")]
            {
                builder = builder
                    .title_bar_style(TitleBarStyle::Overlay)
                    .hidden_title(true)
                    .traffic_light_position(tauri::LogicalPosition::new(18.0, 22.0));
            }
            builder.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Learn");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(server) = handle.try_state::<Server>() {
                if let Some(mut child) = server.0.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
        }
    });
}
