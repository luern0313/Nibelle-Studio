#[cfg(not(target_arch = "wasm32"))]
mod analysis;
#[cfg(not(target_arch = "wasm32"))]
mod native {
    use crate::analysis;
    use clap::{ArgAction, Parser, Subcommand};
    use nibelle_engine::{
        output::{write_png, Output, Selection},
        package::{self, Artwork},
        Renderer, Scene,
    };
    use serde::Deserialize;
    use serde_json::{json, Value};
    use std::{
        fs,
        io::{self, Read},
        path::{Path, PathBuf},
    };

    #[derive(Parser)]
    #[command(
        name = "nibelle",
        version,
        long_version = option_env!("NIBELLE_BUILD_ID").unwrap_or(env!("CARGO_PKG_VERSION")),
        about = "Nibelle CLI",
        after_help = "子命令支持 --help。"
    )]
    struct Cli {
        #[command(subcommand)]
        command: Command,
    }
    #[derive(clap::Args)]
    struct Input {
        #[arg(required_unless_present = "draft", conflicts_with = "draft")]
        source: Option<PathBuf>,
        #[arg(long, value_name = "目录")]
        draft: Option<PathBuf>,
    }
    impl Input {
        fn path(self) -> PathBuf {
            self.source.or(self.draft).unwrap()
        }
    }
    #[derive(Subcommand)]
    enum Command {
        /// 裁切原图，按需另存网格、灰度或边缘图
        #[command(name = "ref")]
        Reference(analysis::Reference),
        /// 比较参考图、当前稿和可选的上轮稿
        Compare(analysis::Compare),
        /// 在同一裁片按 ID 诊断开放笔迹
        Diagnose(analysis::Diagnose),
        Capabilities {
            #[arg(long)]
            json: bool,
        },
        Check {
            #[command(flatten)]
            input: Input,
            #[arg(long)]
            gpu: bool,
            #[arg(long)]
            json: bool,
        },
        Pack {
            #[arg(long)]
            draft: PathBuf,
            #[arg(long)]
            out: PathBuf,
            #[arg(long)]
            preview: bool,
        },
        Swatch {
            #[command(flatten)]
            input: Input,
            #[arg(
                long,
                conflicts_with = "resource",
                required_unless_present = "resource"
            )]
            at: Option<String>,
            #[arg(long)]
            resource: Option<String>,
            #[arg(long)]
            out: PathBuf,
        },
        Inspect {
            #[arg(long)]
            resources: bool,
            #[arg(long)]
            uses: Option<String>,
            #[command(flatten)]
            input: Input,
            #[arg(long, num_args = 4)]
            region: Vec<u64>,
            #[arg(long)]
            objects: bool,
            #[arg(long)]
            json: bool,
            #[arg(long)]
            out: Option<PathBuf>,
        },
        Render {
            #[arg(long)]
            bypass: Vec<String>,
            #[arg(long)]
            enable: Vec<String>,
            #[arg(long, requires = "debug")]
            at: Option<String>,
            #[arg(long,requires="at",value_parser=["before","after","alpha","delta","guide"])]
            debug: Option<String>,
            #[command(flatten)]
            input: Input,
            #[arg(long,required=true,action=ArgAction::Append)]
            out: Vec<PathBuf>,
            #[arg(long,num_args=4,action=ArgAction::Append)]
            region: Vec<u64>,
            #[arg(long, default_value_t = 1.)]
            scale: f64,
            #[arg(long, default_value_t = 0)]
            context: u64,
            #[arg(long)]
            layer: Vec<String>,
            #[arg(long = "hide-layer")]
            hide: Vec<String>,
            #[arg(long,value_parser=["ink","color","light"])]
            role: Vec<String>,
            #[arg(long,default_value="all",value_parser=["all","ink","paint"])]
            pass: String,
            #[arg(long, default_value = "transparent")]
            background: String,
        },
        #[command(hide = true)]
        Jobs,
        #[command(hide = true)]
        Probe,
    }
    #[derive(Clone, Deserialize)]
    struct Job {
        op: String,
        #[serde(default)]
        bypass: Vec<String>,
        #[serde(default)]
        enable: Vec<String>,
        #[serde(default)]
        at: Option<String>,
        #[serde(default)]
        debug: Option<String>,
        source: PathBuf,
        out: Option<PathBuf>,
        outputs: Option<Vec<PathBuf>>,
        regions: Option<Vec<Option<[u64; 4]>>>,
        #[serde(default)]
        context: u64,
        #[serde(default = "one")]
        scale: f64,
        #[serde(flatten)]
        selection: Selection,
        #[serde(default = "transparent")]
        background: String,
        #[serde(default)]
        region: Option<[u64; 4]>,
        #[serde(default)]
        objects: bool,
        #[serde(default)]
        strokes: Vec<String>,
        #[serde(default)]
        radius: u64,
    }
    fn one() -> f64 {
        1.
    }
    fn transparent() -> String {
        "transparent".into()
    }
    pub(super) fn background(s: &str) -> Result<Option<[u8; 3]>, String> {
        if s == "transparent" {
            return Ok(None);
        }
        if !s.starts_with('#') || !matches!(s.len(), 4 | 7) {
            return Err("请指定 #RGB、#RRGGBB 或 transparent".into());
        }
        let c = s
            .parse::<csscolorparser::Color>()
            .map_err(|_| "无效的衬底颜色".to_string())?
            .to_rgba8();
        Ok(Some([c[0], c[1], c[2]]))
    }
    fn absolute(p: &Path) -> Result<PathBuf, String> {
        std::path::absolute(p).map_err(|e| e.to_string())
    }
    fn checked_target(file: &Path) -> Result<PathBuf, String> {
        if file.exists() {
            return fs::canonicalize(file).map_err(|e| e.to_string());
        }
        let path = absolute(file)?;
        let parent = path.parent().ok_or("无效的输出路径")?;
        Ok(if parent.is_dir() {
            fs::canonicalize(parent)
                .map_err(|e| e.to_string())?
                .join(path.file_name().ok_or("无效的输出文件名")?)
        } else {
            checked_target(parent)?.join(path.file_name().ok_or("无效的输出文件名")?)
        })
    }
    #[cfg(target_os = "macos")]
    fn macos_output_key(path: &Path) -> Result<PathBuf, String> {
        use core_foundation::{
            base::TCFType,
            string::{
                kCFCompareCaseInsensitive, kCFStringNormalizationFormD, CFString,
                CFStringCreateMutableCopy, CFStringFold, CFStringNormalize,
            },
        };
        use std::{ffi::CString, os::unix::ffi::OsStrExt, ptr};

        // The canonical prefix may cross mount points. Only fold the suffix on this volume.
        let dir = path
            .ancestors()
            .skip(1)
            .find(|p| p.is_dir())
            .ok_or("无效的输出路径")?;
        let name = CString::new(dir.as_os_str().as_bytes()).map_err(|e| e.to_string())?;
        // SAFETY: name owns the NUL-terminated path for the duration of the query.
        let sensitive = unsafe { libc::pathconf(name.as_ptr(), libc::_PC_CASE_SENSITIVE) } == 1;
        let suffix = path.strip_prefix(dir).unwrap().to_string_lossy();
        let source = CFString::new(&suffix);
        // SAFETY: mutate only our private copy, then transfer its ownership to CFString.
        let key = unsafe {
            let copy = CFStringCreateMutableCopy(ptr::null(), 0, source.as_concrete_TypeRef());
            if copy.is_null() {
                return Err("无法规范化输出路径".into());
            }
            // APFS treats canonically equivalent names as equal even on case-sensitive volumes.
            CFStringNormalize(copy, kCFStringNormalizationFormD);
            if !sensitive {
                // Unicode canonical caseless matching uses NFD before and after folding.
                CFStringFold(copy, kCFCompareCaseInsensitive, ptr::null());
                CFStringNormalize(copy, kCFStringNormalizationFormD);
            }
            CFString::wrap_under_create_rule(copy)
        };
        Ok(dir.join(key.to_string()))
    }
    // Check the entire batch (including generated guides) before creating any files.
    pub(super) fn validate_outputs<'a>(
        paths: impl IntoIterator<Item = &'a Path>,
        inputs: &[&Path],
    ) -> Result<(), String> {
        let mut seen = Vec::<PathBuf>::new();
        for file in paths {
            let dst = checked_target(file)?;
            if dst.ancestors().skip(1).any(|a| a.exists() && !a.is_dir()) {
                return Err(format!("输出父路径不是目录：{}", file.display()));
            }
            for src in inputs {
                if dst == checked_target(src)?
                    || (file.exists()
                        && same_file::is_same_file(file, src).map_err(|e| e.to_string())?)
                {
                    return Err(format!("输出与输入重合：{}", file.display()));
                }
            }
            // Missing path components retain their spelling after canonicalization.
            // Fold case for comparison only, never for the actual output path.
            #[cfg(windows)]
            let dst = PathBuf::from(dst.to_string_lossy().to_lowercase());
            #[cfg(target_os = "macos")]
            let dst = macos_output_key(&dst)?;
            if file.is_dir()
                || seen
                    .iter()
                    .any(|p| p.starts_with(&dst) || dst.starts_with(p))
            {
                return Err(format!("重复输出或输出是目录：{}", file.display()));
            }
            seen.push(dst);
        }
        Ok(())
    }
    async fn job(gpu: Option<&Renderer>, j: Job) -> Result<Value, String> {
        let artwork = Artwork::open(&j.source)?;
        let source = fs::canonicalize(&j.source).map_err(|e| e.to_string())?;
        let scene = artwork.scene()?;
        if j.op == "inspect" {
            return scene.inspect(j.region, j.objects);
        }
        let (meta, single, regions) = match j.op.as_str() {
            "render" => (
                None,
                j.regions.is_none(),
                j.regions.unwrap_or_else(|| vec![None]),
            ),
            "diagnose" => {
                let (meta, region) = scene.routes(&j.strokes, j.region, j.radius)?;
                (Some(meta), true, vec![Some(region)])
            }
            _ => return Err(format!("不支持的原生操作 {}", j.op)),
        };
        let outputs = j.outputs.unwrap_or_else(|| j.out.into_iter().collect());
        if regions.len() != outputs.len() || regions.is_empty() {
            return Err("每个选区需要一个输出文件".into());
        }
        validate_outputs(outputs.iter().map(PathBuf::as_path), &[&source])?;
        for out in &outputs {
            artwork.protect(&source, out)?;
        }
        let mut selection = j.selection;
        let mut bypass = j.bypass;
        if let (Some(at), Some(debug)) = (&j.at, &j.debug) {
            let b = scene
                .shaders
                .bindings()
                .find(|b| &b.address == at)
                .ok_or_else(|| format!("找不到 {at}"))?;
            if debug == "guide" && (b.guide.is_none() || b.slot == "texture") {
                return Err(format!("{at} 没有可单独显示的表面引导"));
            }
            if debug != "delta" {
                selection.layers = vec![b.owner.clone()];
                let mut after = false;
                for entry in scene
                    .shaders
                    .nodes
                    .get(&scene.ids[&b.owner])
                    .into_iter()
                    .flatten()
                {
                    if entry.address == *at {
                        after = true;
                        if debug != "before" {
                            continue;
                        }
                    }
                    if after {
                        bypass.push(entry.address.clone());
                    }
                }
                let mut parent = scene.nodes[scene.ids[&b.owner]].parent;
                while let Some(i) = parent {
                    bypass.extend(
                        scene
                            .shaders
                            .nodes
                            .get(&i)
                            .into_iter()
                            .flatten()
                            .map(|b| b.address.clone()),
                    );
                    parent = scene.nodes[i].parent;
                }
            }
        }
        let mut state = scene.select(&selection)?;
        if j.debug.as_deref() == Some("guide") {
            state.guide = j.at.clone();
        }
        if j.debug.as_deref() == Some("delta") {
            state.delta = j.at.clone();
        }
        state.bypass = bypass;
        state.enable = j.enable;
        state.alpha = j.debug.as_deref() == Some("alpha");
        let windows = scene.regions(&regions, j.context, j.scale)?;
        let bg = background(&j.background)?;
        let mut staged = Vec::new();
        let gpu = gpu.ok_or("GPU 不可用，无法渲染")?;
        for (window, out) in windows.iter().zip(&outputs) {
            let path = absolute(out)?;
            let dir = path.parent().ok_or("无效输出文件")?;
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
            write_png(tmp.as_file_mut(), &scene, gpu, &state, window, bg).await?;
            staged.push(tmp);
        }
        let mut rows = Vec::new();
        let revision = artwork.revision();
        for ((file, out), window) in staged.into_iter().zip(outputs).zip(windows) {
            file.persist(&out).map_err(|e| e.to_string())?;
            let mut row = serde_json::to_value(Output {
                region: window.region,
                pixels: window.pixels,
                crop: None,
            })
            .map_err(|e| e.to_string())?;
            row["file"] = json!(out);
            row["revision"] = json!(revision);
            rows.push(row);
        }
        if let Some(meta) = meta {
            Ok(meta)
        } else if single {
            Ok(json!({"size":scene.output_size(1.)?,"pixels":rows[0]["pixels"]}))
        } else {
            Ok(Value::Array(rows))
        }
    }
    pub(super) async fn open_gpu() -> Result<Renderer, String> {
        if matches!(
            std::env::var("NIBELLE_TEST_BACKEND").as_deref(),
            Ok("none" | "canvas")
        ) {
            return Err("GPU 不可用，无法渲染".into());
        }
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
        Renderer::open(&instance, None, false)
            .await
            .map_err(|e| format!("GPU 不可用：{e}"))
    }
    async fn render_sample(scene: &Scene) -> Result<Vec<u8>, String> {
        let gpu = open_gpu().await?;
        let mut bytes = vec![];
        let window = scene.regions(&[None], 0, 1.)?.remove(0);
        write_png(&mut bytes, scene, &gpu, &Default::default(), &window, None).await?;
        Ok(bytes)
    }
    pub(super) fn atomic(out: &Path, bytes: &[u8]) -> Result<(), String> {
        let path = absolute(out)?;
        let dir = path.parent().ok_or("缺少输出目录")?;
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
        fs::write(tmp.path(), bytes).map_err(|e| e.to_string())?;
        tmp.persist(out).map_err(|e| e.to_string())?;
        Ok(())
    }
    async fn execute(command: Command) -> Result<(), (i32, String)> {
        let direct = matches!(command, Command::Render { .. });
        let jobs = match command {
            Command::Reference(args) => return args.run().map_err(|e| (1, e)),
            Command::Compare(args) => return args.run().await.map_err(|e| (1, e)),
            Command::Diagnose(args) => return args.run().await.map_err(|e| (1, e)),
            Command::Capabilities { .. } => {
                println!(
                    "{}",
                    json!({"format":2,"abi":2,"supportedAbis":[1,2],"maxFilterInputs":package::MAX_INPUTS,"renderer":"wgpu","requiresHardwareGpu":true,"parameterTypes":["f32","i32","u32","bool","vec2f","vec3f","vec4f","color"],"builtins":["dry-fibre@1","paper-dots@1","sugar-grain@1","gaussian-blur@1","luma-halftone@1","rgb-split@1","ink-offset@1","glitch@1","refraction@1"],"slots":["texture","material","paintLayer","effect","backdrop","adjustmentLayer"],"debug":["before","after","alpha","delta","guide"]})
                );
                return Ok(());
            }
            Command::Pack {
                draft,
                out,
                preview,
            } => {
                let result = async {
                    let root = fs::canonicalize(&draft).map_err(|e| e.to_string())?;
                    if !root.is_dir() {
                        return Err("--draft 需要目录".into());
                    }
                    if !package::is_package_path(&out) {
                        return Err("pack --out 需要 .nibl 扩展名".into());
                    }
                    let artwork = Artwork::open(&draft)?;
                    artwork.protect(&draft, &out)?;
                    let scene = artwork.scene()?;
                    let image = if preview {
                        Some(render_sample(&scene).await?)
                    } else {
                        None
                    };
                    atomic(&out, &artwork.pack(image)?)?;
                    Ok::<(), String>(())
                }
                .await;
                result.map_err(|e| (1, e))?;
                return Ok(());
            }
            Command::Check { input, gpu, .. } => {
                let path = input.path();
                let artwork = Artwork::open(&path).map_err(|e| (1, e))?;
                let scene = artwork.scene().map_err(|e| (1, e))?;
                if gpu {
                    let dev = open_gpu().await.map_err(|e| (75, e))?;
                    dev.check_programs(&scene).await.map_err(|e| (1, e))?;
                }
                println!(
                    "{}",
                    json!({"ok":true,"revision":artwork.revision(),"gpu":gpu,"bindings":scene.shaders.bindings().count()})
                );
                return Ok(());
            }
            Command::Swatch {
                input,
                at,
                resource,
                out,
            } => {
                let path = input.path();
                let art = Artwork::open(&path).map_err(|e| (1, e))?;
                art.protect(&path, &out).map_err(|e| (1, e))?;
                let scene = art
                    .scene()
                    .and_then(|s| art.swatch(&s, at.as_deref(), resource.as_deref()))
                    .map_err(|e| (1, e))?;
                atomic(&out, &render_sample(&scene).await.map_err(|e| (1, e))?)
                    .map_err(|e| (1, e))?;
                return Ok(());
            }
            Command::Inspect {
                input,
                resources,
                uses,
                region,
                objects,
                json: json_output,
                out,
            } => {
                let source = input.path();
                let artwork = Artwork::open(&source).map_err(|e| (1, e))?;
                if let Some(out) = &out {
                    artwork.protect(&source, out).map_err(|e| (1, e))?;
                }
                let scene = artwork.scene().map_err(|e| (1, e))?;
                let mut report = scene
                    .inspect(region.try_into().ok(), objects)
                    .map_err(|e| (1, e))?;
                if let Some(id) = uses.as_ref() {
                    report["bindings"].as_array_mut().unwrap().retain(|b| {
                        ["resource", "program", "module", "source", "guide", "tip"]
                            .iter()
                            .any(|k| b[k] == **id)
                            || b["inputs"].as_array().is_some_and(|ports| {
                                ports
                                    .iter()
                                    .any(|p| p["source"].as_str() == Some(id.as_str()))
                            })
                    });
                }
                let text = if json_output || resources || uses.is_some() {
                    serde_json::to_string_pretty(&report).unwrap()
                } else {
                    let mut lines = vec![format!(
                        "{}  {} × {}  {} 个绘画对象（从底到顶）",
                        source.file_name().unwrap_or_default().to_string_lossy(),
                        report["size"][0],
                        report["size"][1],
                        report["elements"]
                    )];
                    for row in report["layers"].as_array().unwrap() {
                        let key = row["id"]
                            .as_str()
                            .or(row["address"].as_str())
                            .unwrap_or("@");
                        let label = row["name"]
                            .as_str()
                            .filter(|s| *s != key)
                            .or(row["type"].as_str())
                            .unwrap_or("");
                        let b = row["bounds"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(Value::to_string)
                            .collect::<Vec<_>>()
                            .join(",");
                        let info = [
                            row["role"].as_str(),
                            row["brush"].as_str(),
                            (row["visible"] == false).then_some("隐藏"),
                        ]
                        .into_iter()
                        .flatten()
                        .collect::<Vec<_>>()
                        .join(" ");
                        lines.push(
                            format!(
                                "{}{}  {}  [{b}]  {}  {info}",
                                "  ".repeat(row["depth"].as_u64().unwrap() as usize),
                                key,
                                label,
                                row["elements"]
                            )
                            .trim_end()
                            .into(),
                        );
                    }
                    lines.join("\n")
                };
                if let Some(file) = out {
                    if checked_target(&file).map_err(|e| (1, e))?
                        == fs::canonicalize(&source).map_err(|e| (1, e.to_string()))?
                        || (file.exists()
                            && same_file::is_same_file(&file, &source)
                                .map_err(|e| (1, e.to_string()))?)
                    {
                        return Err((1, "输出与输入重合".into()));
                    }
                    let abs = absolute(&file).map_err(|e| (1, e))?;
                    let dir = abs.parent().unwrap();
                    fs::create_dir_all(dir).map_err(|e| (1, e.to_string()))?;
                    let tmp =
                        tempfile::NamedTempFile::new_in(dir).map_err(|e| (1, e.to_string()))?;
                    fs::write(tmp.path(), format!("{text}\n")).map_err(|e| (1, e.to_string()))?;
                    tmp.persist(file).map_err(|e| (1, e.to_string()))?;
                } else {
                    println!("{text}")
                }
                return Ok(());
            }
            Command::Jobs => {
                let mut input = String::new();
                io::stdin()
                    .read_to_string(&mut input)
                    .map_err(|e| (1, e.to_string()))?;
                serde_json::from_str::<Vec<Job>>(&input).map_err(|e| (1, e.to_string()))?
            }
            Command::Render {
                input,
                bypass,
                enable,
                at,
                debug,
                out,
                region,
                scale,
                context,
                layer,
                hide,
                role,
                pass,
                background,
            } => {
                if region.is_empty() && context != 0 {
                    return Err((1, "--context 需要指定区域".into()));
                }
                let regions = if region.is_empty() {
                    vec![None]
                } else {
                    region
                        .chunks_exact(4)
                        .map(|a| Some(a.try_into().unwrap()))
                        .collect()
                };
                vec![Job {
                    op: "render".into(),
                    source: input.path(),
                    bypass,
                    enable,
                    at,
                    debug,
                    out: None,
                    outputs: Some(out),
                    regions: Some(regions),
                    scale,
                    context,
                    background,
                    selection: Selection {
                        layers: layer,
                        hide,
                        roles: role,
                        pass,
                    },
                    region: None,
                    objects: false,
                    strokes: vec![],
                    radius: 0,
                }]
            }
            Command::Probe => vec![],
        };
        if !jobs.is_empty() && jobs.iter().all(|j| j.op == "inspect") {
            let mut rows = vec![];
            for j in jobs {
                rows.push(job(None, j).await.map_err(|e| (1, e))?)
            }
            println!("{}", json!(rows));
            return Ok(());
        }
        let gpu = open_gpu().await.map_err(|e| (75, e))?;
        if jobs.is_empty() {
            let i = gpu.adapter.get_info();
            println!(
                "{}",
                json!({"adapter":i.name,"backend":format!("{:?}",i.backend),"software":false})
            );
            return Ok(());
        }
        let mut results = vec![];
        for j in jobs {
            results.push(job(Some(&gpu), j).await.map_err(|e| (1, e))?);
        }
        if direct {
            for row in results[0].as_array_mut().unwrap() {
                row.as_object_mut().unwrap().remove("crop");
            }
        }
        println!(
            "{}",
            if direct {
                results.remove(0)
            } else {
                json!(results)
            }
        );
        Ok(())
    }
    pub fn main() {
        let command = Cli::parse().command;
        let analysis = matches!(
            command,
            Command::Reference(_) | Command::Compare(_) | Command::Diagnose(_)
        );
        if let Err((exit, msg)) = pollster::block_on(execute(command)) {
            if analysis {
                eprintln!("nibelle: {msg}");
            } else if std::env::args_os().any(|a| a == "--json") {
                let mut row = json!({"ok":false,"code":if exit==75{"GPU_UNAVAILABLE"}else{"ARTWORK_ERROR"},"message":msg});
                if let Some(loc) = msg.split_whitespace().find(|s| s.contains(".wgsl:")) {
                    let parts = loc
                        .trim_end_matches(':')
                        .rsplitn(3, ':')
                        .collect::<Vec<_>>();
                    if parts.len() == 3 {
                        row["file"] = json!(parts[2]);
                        row["line"] = json!(parts[1].parse::<u32>().ok());
                        row["column"] = json!(parts[0].parse::<u32>().ok());
                    }
                }
                eprintln!("{row}");
            } else {
                eprintln!("{msg}");
            }
            std::process::exit(exit)
        }
    }
}
#[cfg(not(target_arch = "wasm32"))]
fn main() {
    native::main()
}
#[cfg(target_arch = "wasm32")]
fn main() {}
