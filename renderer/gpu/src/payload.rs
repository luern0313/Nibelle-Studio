use std::{fs, io, path::Path};

/// Expand only the runtime needed for this invocation. Never install into a user
/// interpreter, a shell search path or the (possibly read-only) skill directory.
pub fn open(arch: &Path, kind: &str) -> Result<Option<tempfile::TempDir>, String> {
    let root = arch
        .parent()
        .and_then(Path::parent)
        .ok_or("无效的包内启动路径")?;
    let file = root
        .join("runtime")
        .join(arch.file_name().ok_or("缺少平台名")?)
        .join(format!("{kind}.zip"));
    if !file.is_file() {
        return Ok(None);
    }
    let mut zip = zip::ZipArchive::new(fs::File::open(&file).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let dir = tempfile::Builder::new()
        .prefix("nibelle-runtime-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    for i in 0..zip.len() {
        let mut item = zip.by_index(i).map_err(|e| e.to_string())?;
        let path = dir
            .path()
            .join(item.enclosed_name().ok_or("无效的运行时归档路径")?);
        if item.is_dir() {
            fs::create_dir_all(path).map_err(|e| e.to_string())?;
            continue;
        }
        if item.is_symlink() {
            return Err("运行时归档中的符号链接未经打包处理".into());
        }
        fs::create_dir_all(path.parent().ok_or("无效目录")?).map_err(|e| e.to_string())?;
        let mut dest = fs::File::create(&path).map_err(|e| e.to_string())?;
        io::copy(&mut item, &mut dest).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = item.unix_mode().unwrap_or(0o644) & 0o777;
            fs::set_permissions(&path, fs::Permissions::from_mode(mode))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(Some(dir))
}
