use std::{env, fs, path::Path, process::Command};

use sha2::{Digest, Sha256};

const CLOUDFLARED_VERSION: &str = "2026.12.2";

fn main() {
    fetch_cloudflared();
    tauri_build::build()
}

/// Downloads the `cloudflared` that is bundled with the app, unless it's already there.
fn fetch_cloudflared() {
    let target = env::var("TARGET").unwrap();
    // The checksums are of the programs, not of the archives.
    let (asset, checksum) = match target.as_str() {
        "aarch64-apple-darwin" => (
            "cloudflared-darwin-arm64.tgz",
            "fc141a98e7ea45a691b9c5b72fde614b1e5f17bf4ae3e499084a8da6d6595082",
        ),
        "x86_64-apple-darwin" => (
            "cloudflared-darwin-amd64.tgz",
            "9baf2bba0c2d8e7cf4e78e7a452cd69a045d4c02d4b46e2267d2bb8e5230bbe7",
        ),
        "x86_64-pc-windows-msvc" => (
            "cloudflared-windows-amd64.exe",
            "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264",
        ),
        "x86_64-unknown-linux-gnu" => (
            "cloudflared-linux-amd64",
            "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2",
        ),
        "aarch64-unknown-linux-gnu" => (
            "cloudflared-linux-arm64",
            "4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947",
        ),
        _ => panic!("There is no cloudflared for {target}"),
    };
    let extension = if target.contains("windows") {
        ".exe"
    } else {
        ""
    };
    // Where `externalBin` in tauri.conf.json expects it.
    let program = format!("binaries/recieptseye-cloudflared-{target}{extension}");
    println!("cargo:rerun-if-changed={program}");
    let is_valid = |path: &Path| {
        fs::read(path).is_ok_and(|bytes| {
            let hash = Sha256::digest(bytes);
            let hash: String = hash.iter().map(|byte| format!("{byte:02x}")).collect();
            hash == checksum
        })
    };
    if is_valid(Path::new(&program)) {
        return;
    }

    let folder = env::var("OUT_DIR").unwrap();
    let folder = Path::new(&folder);
    let url = format!(
        "https://github.com/cloudflare/cloudflared/releases/download/{CLOUDFLARED_VERSION}/{asset}"
    );
    let mut downloaded = folder.join(asset);
    run(Command::new("curl")
        .args(["-fsSL", "--retry", "3", "-o"])
        .arg(&downloaded)
        .arg(url));
    if asset.ends_with(".tgz") {
        run(Command::new("tar")
            .arg("-xzf")
            .arg(&downloaded)
            .arg("-C")
            .arg(folder));
        downloaded = folder.join("cloudflared");
    }
    assert!(
        is_valid(&downloaded),
        "{asset} doesn't have the expected checksum"
    );
    fs::create_dir_all("binaries").unwrap();
    fs::copy(&downloaded, &program).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
    }
}

fn run(command: &mut Command) {
    let status = command.status();
    assert!(
        status.as_ref().is_ok_and(|status| status.success()),
        "{command:?} failed: {status:?}"
    );
}
