use std::{
    fs, io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const EXTENSIONS: [&str; 4] = ["jpg", "png", "webp", "heif"];

/// A stored photo.
pub struct Photo {
    pub name: String,
    /// Milliseconds since the Unix epoch.
    pub received_at: i64,
}

/// The file extension for a supported image, judged by its content.
pub fn image_extension(bytes: &[u8]) -> Option<&'static str> {
    let extension = infer::get(bytes)?.extension();
    EXTENSIONS.contains(&extension).then_some(extension)
}

/// Milliseconds since the Unix epoch.
pub fn now() -> io::Result<i64> {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?;
    Ok(elapsed.as_millis() as i64)
}

/// Stores a photo as `<received at>-<random>.<extension>`.
pub fn save(dir: &Path, bytes: &[u8], extension: &str) -> io::Result<Photo> {
    fs::create_dir_all(dir)?;
    let received_at = now()?;
    let name = format!("{received_at}-{}.{extension}", random_hex::<4>()?);
    fs::write(dir.join(&name), bytes)?;
    Ok(Photo { name, received_at })
}

/// All stored photos.
pub fn list(dir: &Path) -> io::Result<Vec<Photo>> {
    let entries = match fs::read_dir(dir) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    let mut photos = Vec::new();
    for entry in entries {
        photos.extend(parse(&entry?.path()));
    }
    Ok(photos)
}

fn parse(path: &Path) -> Option<Photo> {
    if !EXTENSIONS.contains(&path.extension()?.to_str()?) {
        return None;
    }
    Some(Photo {
        name: path.file_name()?.to_str()?.to_owned(),
        received_at: path
            .file_stem()?
            .to_str()?
            .split_once('-')?
            .0
            .parse()
            .ok()?,
    })
}

pub fn random_hex<const N: usize>() -> io::Result<String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(io::Error::other)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}
