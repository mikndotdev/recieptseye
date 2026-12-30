use std::{
    error::Error,
    fs,
    io::{self, Write},
    net::{IpAddr, Ipv4Addr, TcpListener, UdpSocket},
    path::Path,
    sync::{Arc, RwLock},
};

use axum::{
    Router,
    body::Bytes,
    extract::{self, DefaultBodyLimit, Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use axum_server::tls_rustls::{RustlsConfig, from_tcp_rustls};
use rcgen::{CertifiedKey, generate_simple_self_signed};
use subtle::ConstantTimeEq;

use crate::{
    photos,
    tunnel::Tunnel,
    workspaces::{self, Workspaces},
};

const MAX_PHOTO_BYTES: usize = 50 * 1024 * 1024;

pub struct Server {
    port: u16,
    /// Shared with the request handlers, so a reset applies to the next request.
    token: Arc<RwLock<String>>,
}

impl Server {
    fn token(&self) -> String {
        self.token.read().unwrap().clone()
    }

    fn reset_token(&self) -> io::Result<()> {
        let token = new_token()?;
        *self.token.write().unwrap() = token;
        Ok(())
    }
}

fn new_token() -> io::Result<String> {
    photos::random_hex::<16>()
}

/// A file of the phone's web page.
pub struct WebFile {
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

type ReadWebFile = dyn Fn(&str) -> Option<WebFile> + Send + Sync;

struct Context {
    token: Arc<RwLock<String>>,
    workspaces: Arc<Workspaces>,
    web_file: Box<ReadWebFile>,
    on_photo: Box<dyn Fn(i64) + Send + Sync>,
}

/// Starts the HTTPS server on a free port picked by the OS, with a new access token.
pub fn start(
    data_dir: &Path,
    workspaces: Arc<Workspaces>,
    web_file: impl Fn(&str) -> Option<WebFile> + Send + Sync + 'static,
    on_photo: impl Fn(i64) + Send + Sync + 'static,
) -> Result<Server, Box<dyn Error>> {
    let (cert, key) = certificate(data_dir)?;
    let tls = tauri::async_runtime::block_on(RustlsConfig::from_pem(cert, key))?;
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    let port = listener.local_addr()?.port();
    let token = Arc::new(RwLock::new(new_token()?));

    let router = router(Context {
        token: token.clone(),
        workspaces,
        web_file: Box::new(web_file),
        on_photo: Box::new(on_photo),
    });
    tauri::async_runtime::spawn(async move {
        from_tcp_rustls(listener, tls)?
            .serve(router.into_make_service())
            .await
    });

    Ok(Server { port, token })
}

fn router(context: Context) -> Router {
    let context = Arc::new(context);
    Router::new()
        .route("/api/photos", post(receive_photo))
        .route("/api/status", get(status))
        .layer(DefaultBodyLimit::max(MAX_PHOTO_BYTES))
        .route_layer(middleware::from_fn_with_state(
            context.clone(),
            require_token,
        ))
        // Public: the page holds no data, and reads the token from the URL's fragment,
        // which browsers never send.
        .route("/", get(page))
        .route("/assets/{file}", get(asset))
        .with_state(context)
}

async fn require_token(
    State(context): State<Arc<Context>>,
    request: Request,
    next: Next,
) -> Response {
    let expected = context.token.read().unwrap().clone();
    let authorized = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.as_bytes().strip_prefix(b"Bearer "))
        .is_some_and(|token| token.ct_eq(expected.as_bytes()).into());
    if authorized {
        next.run(request).await
    } else {
        StatusCode::UNAUTHORIZED.into_response()
    }
}

/// Tells phones whether a photo would be accepted now.
async fn status(State(context): State<Arc<Context>>) -> StatusCode {
    if context.workspaces.is_open() {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::CONFLICT
    }
}

async fn receive_photo(State(context): State<Arc<Context>>, photo: Bytes) -> StatusCode {
    let Some(extension) = photos::image_extension(&photo) else {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE;
    };
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let id = context.workspaces.add_receipt(&photo, extension)?;
        (context.on_photo)(id);
        Ok(())
    })
    .await;
    match saved {
        Ok(Ok(())) => StatusCode::CREATED,
        Ok(Err(workspaces::Error::NoOpenWorkspace)) => StatusCode::CONFLICT,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

async fn page(State(context): State<Arc<Context>>) -> Response {
    web_response(&context, "mobile.html")
}

async fn asset(
    State(context): State<Arc<Context>>,
    extract::Path(file): extract::Path<String>,
) -> Response {
    // An encoded slash could otherwise lead out of the assets folder.
    if file.contains(['/', '\\']) {
        return StatusCode::NOT_FOUND.into_response();
    }
    web_response(&context, &format!("assets/{file}"))
}

fn web_response(context: &Context, path: &str) -> Response {
    match (context.web_file)(path) {
        Some(file) => (
            [
                (header::CONTENT_TYPE, file.mime_type.as_str()),
                // Browsers only let isolated pages use several cores, which makes finding
                // receipts faster.
                (
                    header::HeaderName::from_static("cross-origin-opener-policy"),
                    "same-origin",
                ),
                (
                    header::HeaderName::from_static("cross-origin-embedder-policy"),
                    "require-corp",
                ),
            ],
            file.bytes,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Loads the self-signed certificate and its key, creating them on first launch. They are
/// kept so that phones which accepted the certificate see the same one next time.
fn certificate(data_dir: &Path) -> Result<(Vec<u8>, Vec<u8>), Box<dyn Error>> {
    let cert_path = data_dir.join("cert.pem");
    let key_path = data_dir.join("key.pem");
    if cert_path.exists() && key_path.exists() {
        return Ok((fs::read(cert_path)?, fs::read(key_path)?));
    }

    let CertifiedKey { cert, signing_key } =
        generate_simple_self_signed(["receipts.local".to_owned()])?;
    let (cert, key) = (cert.pem(), signing_key.serialize_pem());

    fs::create_dir_all(data_dir)?;
    let mut key_file = fs::OpenOptions::new();
    key_file.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut key_file, 0o600);
    key_file.open(key_path)?.write_all(key.as_bytes())?;
    fs::write(cert_path, &cert)?;
    Ok((cert.into_bytes(), key.into_bytes()))
}

/// Returns the URL for the phone. Without `tunnel`, any open tunnel is closed, so the
/// server is only public while the UI says so.
#[tauri::command(async)]
pub fn connect(
    tunnel: bool,
    server: tauri::State<'_, Server>,
    cloudflare: tauri::State<'_, Tunnel>,
    workspaces: tauri::State<'_, Arc<Workspaces>>,
) -> Result<String, String> {
    if !workspaces.is_open() {
        return Err(workspaces::Error::NoOpenWorkspace.to_string());
    }
    let origin = if tunnel {
        cloudflare.open(server.port)?
    } else {
        cloudflare.close();
        let ip = lan_ip().map_err(|e| format!("No local network connection found ({e})"))?;
        format!("https://{ip}:{}", server.port)
    };
    Ok(format!("{origin}/#{}", server.token()))
}

/// Locks out every phone that scanned an earlier QR code.
#[tauri::command]
pub fn reset_token(server: tauri::State<'_, Server>) -> Result<(), String> {
    server.reset_token().map_err(|e| e.to_string())
}

/// The address of the interface holding the default route. Connecting a UDP socket only
/// does a route lookup, no packet is sent. Listing interfaces instead would also turn up
/// VM bridges and other addresses a phone can't reach.
fn lan_ip() -> std::io::Result<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    socket.connect((Ipv4Addr::new(8, 8, 8, 8), 80))?;
    Ok(socket.local_addr()?.ip())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        process::Command,
        sync::atomic::{AtomicUsize, Ordering},
        thread,
        time::{Duration, Instant},
    };

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    struct TestServer {
        server: Server,
        dir: PathBuf,
        workspaces: Arc<Workspaces>,
        received: Arc<AtomicUsize>,
    }

    impl TestServer {
        fn start() -> Self {
            let name = photos::random_hex::<8>().unwrap();
            Self::start_in(std::env::temp_dir().join(format!("receipts-test-{name}")))
        }

        fn start_in(dir: PathBuf) -> Self {
            let workspaces = Arc::new(Workspaces::load(&dir).unwrap());
            workspaces.create("Test").unwrap();
            let received = Arc::new(AtomicUsize::new(0));
            let counter = received.clone();
            let web_file = |path: &str| {
                // Like Tauri in dev mode, which reads any path it is given.
                (path == "mobile.html" || path.contains("..")).then(|| WebFile {
                    mime_type: "text/html".into(),
                    bytes: b"Phone page".into(),
                })
            };
            let server = start(&dir, workspaces.clone(), web_file, move |_| {
                counter.fetch_add(1, Ordering::SeqCst);
            })
            .unwrap();
            Self {
                server,
                dir,
                workspaces,
                received,
            }
        }

        /// Trusts only the saved certificate, so this also checks what the server presents.
        fn curl(&self, path: &str, args: &[&str]) -> String {
            let port = self.server.port;
            let cert = self.dir.join("cert.pem");
            let resolve = format!("receipts.local:{port}:127.0.0.1");
            let mut all = vec!["--cacert", cert.to_str().unwrap(), "--resolve", &resolve];
            all.extend(args);
            curl(&format!("https://receipts.local:{port}{path}"), &all)
        }

        fn upload(&self, token: Option<&str>, body: &[u8]) -> String {
            let file = self.dir.join("upload");
            fs::write(&file, body).unwrap();
            let data = format!("@{}", file.display());
            let auth = format!("Authorization: Bearer {}", token.unwrap_or_default());
            let mut args = vec!["-w", "%{http_code}", "--data-binary", &data];
            if token.is_some() {
                args.extend(["-H", &auth]);
            }
            self.curl("/api/photos", &args)
        }

        fn photo_count(&self) -> usize {
            photos::list(&self.dir.join("photos")).unwrap().len()
        }
    }

    fn curl(url: &str, args: &[&str]) -> String {
        let output = Command::new("curl")
            .args(["-sS", "--path-as-is", "--max-time", "10"])
            .args(args)
            .arg(url)
            .output()
            .unwrap();
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    #[test]
    fn certificate_survives_restarts_but_the_token_does_not() {
        let first = TestServer::start();
        let second = TestServer::start_in(first.dir.clone());
        assert_eq!(first.curl("/", &[]), "Phone page");
        assert_eq!(second.curl("/", &[]), "Phone page");
        assert_ne!(first.server.token(), second.server.token());
        fs::remove_dir_all(&first.dir).unwrap();
    }

    #[test]
    fn tells_phones_with_the_token_whether_a_workspace_is_open() {
        let server = TestServer::start();
        let status = |token: &str| {
            let auth = format!("Authorization: Bearer {token}");
            server.curl("/api/status", &["-w", "%{http_code}", "-H", &auth])
        };
        let token = server.server.token();
        assert_eq!(status(&token), "204");
        assert_eq!(status("wrong"), "401");
        server.workspaces.close();
        assert_eq!(status(&token), "409");
        assert_eq!(status("wrong"), "401");
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    fn stores_a_photo_sent_with_the_token() {
        let server = TestServer::start();
        assert_eq!(server.upload(Some(&server.server.token()), PNG), "201");
        assert_eq!(server.photo_count(), 1);
        assert_eq!(server.received.load(Ordering::SeqCst), 1);
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    fn rejects_uploads_without_the_right_token() {
        let server = TestServer::start();
        assert_eq!(server.upload(None, PNG), "401");
        assert_eq!(server.upload(Some(""), PNG), "401");
        assert_eq!(server.upload(Some("wrong"), PNG), "401");
        assert_eq!(server.photo_count(), 0);
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    fn resetting_the_token_locks_out_the_old_one() {
        let server = TestServer::start();
        let old = server.server.token();
        server.server.reset_token().unwrap();
        assert_eq!(server.upload(Some(&old), PNG), "401");
        assert_eq!(server.upload(Some(&server.server.token()), PNG), "201");
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    fn only_accepts_photos_while_a_workspace_is_open() {
        let server = TestServer::start();
        let token = server.server.token();
        server.workspaces.close();
        assert_eq!(server.upload(Some(&token), PNG), "409");
        assert_eq!(server.photo_count(), 0);
        assert_eq!(server.received.load(Ordering::SeqCst), 0);
        server.workspaces.create("Another").unwrap();
        assert_eq!(server.upload(Some(&token), PNG), "201");
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    fn rejects_files_that_are_not_photos() {
        let server = TestServer::start();
        let html = b"<!doctype html><script>alert(1)</script>";
        assert_eq!(server.upload(Some(&server.server.token()), html), "415");
        assert_eq!(server.photo_count(), 0);
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    fn serves_nothing_outside_the_assets_folder() {
        let server = TestServer::start();
        for path in [
            "/assets/..%2f..%2f.env",
            "/assets/../../.env",
            "/index.html",
        ] {
            let status = server.curl(path, &["-o", "/dev/null", "-w", "%{http_code}"]);
            assert_eq!(status, "404", "{path}");
        }
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    #[ignore = "opens a real public Cloudflare Tunnel"]
    fn tunnel_serves_the_page_until_closed() {
        let server = TestServer::start();
        let tunnel = Tunnel::default();
        let url = tunnel.open(server.server.port).unwrap();
        let reopened = tunnel.open(server.server.port).unwrap();
        let while_open = curl(&url, &[]);
        tunnel.close();
        let after_close = curl(&url, &[]);

        assert_eq!(reopened, url, "a running tunnel is reused");
        assert_eq!(while_open, "Phone page", "{url}");
        assert_ne!(after_close, "Phone page");
        fs::remove_dir_all(&server.dir).unwrap();
    }

    #[test]
    #[ignore = "opens a real public Cloudflare Tunnel"]
    fn closing_interrupts_a_tunnel_that_is_starting() {
        let tunnel = Tunnel::default();
        thread::scope(|scope| {
            let opening = scope.spawn(|| tunnel.open(9));
            thread::sleep(Duration::from_secs(12));
            let closing = Instant::now();
            tunnel.close();
            assert!(closing.elapsed().as_secs() < 5);
            assert!(opening.join().unwrap().is_err());
        });
    }
}
