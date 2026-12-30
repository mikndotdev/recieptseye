use std::{
    io::{self, BufRead, BufReader, ErrorKind},
    net::{Ipv4Addr, UdpSocket},
    process::{Child, Command, Stdio},
    sync::{Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

const START_TIMEOUT: Duration = Duration::from_secs(30);
const DNS_TIMEOUT: Duration = Duration::from_secs(90);

/// Authoritative for trycloudflare.com.
const NAMESERVER: &str = "kevin.ns.cloudflare.com:53";

/// Apps opened from Finder don't inherit the shell's PATH, so Homebrew's folders are tried too.
const CLOUDFLARED: [&str; 3] = [
    "cloudflared",
    "/opt/homebrew/bin/cloudflared",
    "/usr/local/bin/cloudflared",
];

/// A Cloudflare quick tunnel, run by the `cloudflared` CLI.
#[derive(Default)]
pub struct Tunnel {
    /// Held for the whole startup, so only one tunnel starts at a time.
    url: Mutex<Option<String>>,
    /// Separate from `url` so that `kill` can interrupt a startup.
    child: Mutex<Option<Child>>,
}

impl Tunnel {
    /// Returns the public URL, reusing the tunnel if it is already running.
    pub fn open(&self, port: u16) -> Result<String, String> {
        let mut url = self.url.lock().unwrap();
        if let Some(url) = url.as_ref().filter(|_| self.is_running()) {
            return Ok(url.clone());
        }

        self.kill();
        *url = None;
        let started = self.start(port);
        match &started {
            Ok(started) => *url = Some(started.clone()),
            Err(_) => self.kill(),
        }
        started
    }

    pub fn close(&self) {
        self.kill(); // Makes a startup in progress fail and release `url`.
        let mut url = self.url.lock().unwrap();
        self.kill();
        *url = None;
    }

    pub fn kill(&self) {
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn is_running(&self) -> bool {
        let mut child = self.child.lock().unwrap();
        child
            .as_mut()
            .is_some_and(|child| matches!(child.try_wait(), Ok(None)))
    }

    fn start(&self, port: u16) -> Result<String, String> {
        let mut child = spawn(port)?;
        let stderr = child.stderr.take().expect("stderr is piped");
        *self.child.lock().unwrap() = Some(child);

        let (sender, log) = mpsc::channel();
        thread::spawn(move || {
            // Keeps reading after startup, otherwise cloudflared blocks on a full pipe.
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                let _ = sender.send(line);
            }
        });

        let deadline = Instant::now() + START_TIMEOUT;
        let mut url = None;
        let mut last_line = String::new();
        loop {
            match log.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(line) => {
                    url = url.or_else(|| find_url(&line));
                    if line.contains("Registered tunnel connection")
                        && let Some(url) = url
                    {
                        return self.wait_for_dns(&url).map(|()| url);
                    }
                    last_line = line;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    return Err("Cloudflare Tunnel took too long to start".into());
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(format!("Cloudflare Tunnel stopped: {last_line}"));
                }
            }
        }
    }

    /// A new hostname takes around 40 seconds to appear in DNS. A phone that looks it up
    /// earlier caches the miss for another minute, so the URL is held back until then.
    fn wait_for_dns(&self, url: &str) -> Result<(), String> {
        let host = url.trim_start_matches("https://");
        let deadline = Instant::now() + DNS_TIMEOUT;
        loop {
            let found = in_dns(host);
            if matches!(found, Ok(true)) {
                return Ok(());
            }
            if !self.is_running() {
                return Err("Cloudflare Tunnel stopped".into());
            }
            if Instant::now() >= deadline {
                // Without an answer the URL may still work: some networks block direct DNS
                // queries. Cloudflare saying it doesn't exist is final, seen when it
                // throttles new tunnels.
                return found.map_or(Ok(()), |_| {
                    Err("Cloudflare didn't activate the tunnel. Try again in a few minutes".into())
                });
            }
            thread::sleep(Duration::from_secs(1));
        }
    }
}

/// Asks the authoritative nameserver, because the system resolver would cache a miss.
fn in_dns(host: &str) -> io::Result<bool> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    socket.set_read_timeout(Some(Duration::from_secs(2)))?;
    socket.connect(NAMESERVER)?;
    socket.send(&dns_query(host))?;
    let mut response = [0; 512];
    let length = socket.recv(&mut response)?;
    // Bytes 6 and 7 of the header hold the number of answers.
    Ok(length >= 12 && response[6..8] != [0, 0])
}

/// A DNS question for the host's A record.
fn dns_query(host: &str) -> Vec<u8> {
    let mut query = vec![0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]; // Header with one question
    for label in host.split('.') {
        query.push(label.len() as u8);
        query.extend(label.bytes());
    }
    query.extend([0, 0, 1, 0, 1]); // End of name, type A, class IN
    query
}

fn spawn(port: u16) -> Result<Child, String> {
    for program in CLOUDFLARED {
        let child = Command::new(program)
            // The origin is our own self-signed server on loopback.
            .args(["tunnel", "--no-autoupdate", "--no-tls-verify", "--url"])
            .arg(format!("https://127.0.0.1:{port}"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn();
        match child {
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            result => return result.map_err(|e| format!("Could not start cloudflared: {e}")),
        }
    }
    Err("cloudflared is not installed. On macOS, run: brew install cloudflared".into())
}

fn find_url(line: &str) -> Option<String> {
    line.split_whitespace()
        .find(|word| word.starts_with("https://") && word.ends_with(".trycloudflare.com"))
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_tunnel_url_in_the_log() {
        assert_eq!(
            find_url("2026-12-30T10:03:26Z INF |  https://a-b-c.trycloudflare.com      |"),
            Some("https://a-b-c.trycloudflare.com".into())
        );
    }

    #[test]
    fn ignores_other_urls_in_the_log() {
        assert_eq!(
            find_url(r#"ERR Post "https://api.trycloudflare.com/tunnel": timeout"#),
            None
        );
        assert_eq!(
            find_url("INF Terms of Use (https://www.cloudflare.com/website-terms/)"),
            None
        );
    }
}
