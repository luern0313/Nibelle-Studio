pub use crate::program::MAX_INPUTS;
use crate::{geometry::Result, Scene};
use std::{
    collections::{BTreeMap, HashSet},
    io::{Cursor, Read, Write},
    path::Path,
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const LIMIT: usize = 48 * 1024 * 1024;
pub const NS: &str = "urn:nibelle:paint:2";
pub const VERSION_ATTR: &str = "data-nibelle-version";
pub const VERSION: &str = "2";

pub fn is_package_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("nibl"))
}

fn path_ok(path: &str) -> Result<()> {
    if path.is_empty()
        || path.contains(['\\', ':', '\0'])
        || path
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == "..")
    {
        return Err(format!("无效的作品资源路径 {path}"));
    }
    Ok(())
}
pub struct Artwork {
    pub xml: String,
    pub files: BTreeMap<String, Vec<u8>>,
}
impl Artwork {
    fn resource_paths(xml: &str) -> Result<Vec<String>> {
        let doc = roxmltree::Document::parse(xml).map_err(|e| e.to_string())?;
        let mut paths = HashSet::new();
        for n in doc
            .descendants()
            .filter(|n| n.has_tag_name((NS, "module")) || n.has_tag_name((NS, "asset")))
        {
            let path = n.attribute("src").ok_or("module 缺少 src")?;
            path_ok(path)?;
            if n.has_tag_name((NS, "asset")) {
                if !path.starts_with("assets/") || !path.ends_with(".png") {
                    return Err(format!("灰度 PNG 须放入 assets/：{path}"));
                }
            } else if !path.starts_with("shaders/") || !path.ends_with(".wgsl") {
                return Err(format!("模块须位于 shaders/ 并使用 .wgsl 扩展名：{path}"));
            }
            paths.insert(path.to_owned());
        }
        Ok(paths.into_iter().collect())
    }
    pub fn from_bytes(path: &Path, bytes: &[u8]) -> Result<Self> {
        if bytes.len() > LIMIT {
            return Err("作品文件太大".into());
        }
        if !is_package_path(path) {
            if !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("svg"))
            {
                return Err("请选择 .nibl 画稿或 .svg 文件".into());
            }
            if bytes.starts_with(b"PK") {
                return Err(".svg 文件需要 XML 内容".into());
            }
            return Ok(Self {
                xml: std::str::from_utf8(bytes)
                    .map_err(|e| e.to_string())?
                    .to_owned(),
                files: BTreeMap::new(),
            });
        }
        if !bytes.starts_with(b"PK") {
            return Err(".nibl 文件需要 ZIP 作品包".into());
        }
        let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
        if zip.len() > 512 {
            return Err("作品包条目太多".into());
        }
        let mut files = BTreeMap::new();
        let mut total = 0usize;
        for i in 0..zip.len() {
            let entry = zip.by_index(i).map_err(|e| e.to_string())?;
            let name = entry.name().to_string();
            if entry.is_dir() {
                path_ok(name.trim_end_matches('/'))?;
                continue;
            }
            path_ok(&name)?;
            if entry.size() > (LIMIT - total) as u64 {
                return Err("作品包解压尺寸过大".into());
            }
            let mut data = Vec::new();
            entry
                .take((LIMIT - total + 1) as u64)
                .read_to_end(&mut data)
                .map_err(|e| e.to_string())?;
            total += data.len();
            if total > LIMIT || files.insert(name.clone(), data).is_some() {
                return Err(format!("作品包条目重复或过大 {name}"));
            }
        }
        let xml = String::from_utf8(files.remove("scene.svg").ok_or("作品包缺少 scene.svg")?)
            .map_err(|e| e.to_string())?;
        Self::version(&xml)?;
        for path in Self::resource_paths(&xml)? {
            if !files.contains_key(&path) {
                return Err(format!("缺少 {path}"));
            }
        }
        Ok(Self { xml, files })
    }
    fn version(xml: &str) -> Result<()> {
        let doc = roxmltree::Document::parse(xml).map_err(|e| e.to_string())?;
        if doc.root_element().attribute(VERSION_ATTR) != Some(VERSION) {
            return Err(format!("作品包需要 {VERSION_ATTR}=\"{VERSION}\""));
        }
        Ok(())
    }
    #[cfg(not(target_arch = "wasm32"))]
    pub fn open(path: &Path) -> Result<Self> {
        use std::fs;
        if !path.is_dir() {
            if fs::metadata(path).map_err(|e| e.to_string())?.len() > LIMIT as u64 {
                return Err("作品文件太大".into());
            }
            return Self::from_bytes(path, &fs::read(path).map_err(|e| e.to_string())?);
        }
        let root = path.canonicalize().map_err(|e| e.to_string())?;
        let mut total = 0usize;
        let mut load = |name: &str| -> Result<Vec<u8>> {
            let file = root
                .join(name)
                .canonicalize()
                .map_err(|e| format!("{name}: {e}"))?;
            if !file.starts_with(&root) {
                return Err(format!("资源越出草稿目录 {name}"));
            }
            let bytes = fs::File::open(file).map_err(|e| e.to_string())?;
            let mut buf = vec![];
            bytes
                .take((LIMIT - total + 1) as u64)
                .read_to_end(&mut buf)
                .map_err(|e| e.to_string())?;
            total += buf.len();
            if total > LIMIT {
                return Err("草稿太大".into());
            }
            Ok(buf)
        };
        let xml = String::from_utf8(load("scene.svg")?).map_err(|e| e.to_string())?;
        Self::version(&xml)?;
        let mut files = BTreeMap::new();
        for name in Self::resource_paths(&xml)? {
            let data = load(&name)?;
            files.insert(name, data);
        }
        Ok(Self { xml, files })
    }
    pub fn swatch(&self, scene: &Scene, at: Option<&str>, resource: Option<&str>) -> Result<Scene> {
        let doc = roxmltree::Document::parse(&self.xml).map_err(|e| e.to_string())?;
        let binding = at
            .map(|key| {
                scene
                    .shaders
                    .bindings()
                    .find(|b| b.address == key)
                    .ok_or_else(|| format!("找不到使用处 {key}"))
            })
            .transpose()?;
        let id = binding
            .map(|b| b.resource.as_str())
            .or(resource)
            .ok_or("需要 --resource 或 --at")?;
        let instance = scene.shaders.instances.get(id).ok_or("找不到试样资源")?;
        fn xml_attr(value: &str) -> String {
            value
                .replace('&', "&amp;")
                .replace('"', "&quot;")
                .replace('<', "&lt;")
        }
        // Preserve layouts and port declarations for every entry point in the module,
        // including functions that the selected entry point does not call.
        let mut defs = String::new();
        let ids: HashSet<_> = doc
            .descendants()
            .filter_map(|n| n.attribute("id"))
            .collect();
        let prefix = std::iter::once("sample".to_owned())
            .chain((1_usize..).map(|i| format!("sample-{i}")))
            .find(|p| {
                [
                    "", "-bg", "-stack", "-use", "-port-0", "-port-1", "-port-2", "-port-3",
                ]
                .iter()
                .all(|suffix| !ids.contains(format!("{p}{suffix}").as_str()))
            })
            .unwrap();
        for el in doc
            .descendants()
            .filter(|n| n.is_element() && n.tag_name().namespace() == Some(NS))
        {
            let Some(key) = el.attribute("id") else {
                continue;
            };
            if key != id
                && !matches!(el.tag_name().name(), "layout" | "program" | "module")
                && Some(key) != instance.guide.as_deref()
                && Some(key) != instance.tip.as_deref()
            {
                continue;
            }
            // Definitions can inherit namespace aliases from the original SVG or group.
            let mut wrapper = "svg".to_string();
            while el
                .namespaces()
                .any(|ns| ns.name() == Some(wrapper.as_str()))
            {
                wrapper.push('_');
            }
            defs.push_str(&format!(
                r#"<{wrapper}:defs xmlns:{wrapper}="http://www.w3.org/2000/svg""#
            ));
            for ns in el.namespaces() {
                defs.push_str(" xmlns");
                if let Some(name) = ns.name() {
                    defs.push(':');
                    defs.push_str(name);
                }
                defs.push_str(&format!("=\"{}\"", xml_attr(ns.uri())));
            }
            defs.push('>');
            defs.push_str(&self.xml[el.range()]);
            defs.push_str(&format!("</{wrapper}:defs>"));
        }
        let id = xml_attr(id);
        let body = match instance.slot.as_str() {
            "texture" => format!(
                r##"<path id="{prefix}" fill="none" stroke="#4c365c" stroke-width="10" nib:brush="sys-pen" nib:pressure="0:.2 .5:1 1:.4" nib:texture="#{id}" d="M8 38 Q40 4 65 35 T120 17"/>"##
            ),
            "material" => format!(
                r##"<path id="{prefix}" fill="#d7acaa" fill-rule="evenodd" nib:material="#{id}" d="M8 6H120V58H8Z M48 20H76V44H48Z"/>"##
            ),
            "effect" => {
                let backdrop = binding.is_some_and(|b| b.source.is_some());
                let source = if backdrop {
                    format!(r##" source="#{prefix}-bg""##)
                } else {
                    String::new()
                };
                let mut sources = String::new();
                let mut binds = String::new();
                let colors = ["#538bb2", "#be795c", "#719b70", "#9469ad"];
                for (port, input) in instance.inputs.iter().enumerate() {
                    // A per-use swatch preserves the transparent default of unbound ports.
                    // Inspecting a resource directly exercises all the inputs it declares.
                    if binding.is_some_and(|b| b.inputs[port].source.is_none()) {
                        continue;
                    }
                    let key = format!("{prefix}-port-{port}");
                    let color = colors[port];
                    let x = 12 + 24 * port;
                    sources.push_str(&format!(r##"<g id="{key}" display="none"><rect width="128" height="64" fill="{color}"/><circle cx="{x}" cy="32" r="15" fill="#ece1b4"/><path d="M0 55L128 9" fill="none" stroke="#493c54" stroke-width="3"/></g>"##));
                    binds.push_str(&format!(
                        r##"<nib:bind name="{}" ref="#{key}"/>"##,
                        input.name
                    ));
                }
                let content = r##"<rect width="128" height="64" fill="#c8a5a6"/><path d="M5 55L45 5L75 57L118 6" stroke="#483954" stroke-width="4" fill="none"/>"##;
                let shape = if backdrop {
                    r##"<rect x="12" y="8" width="100" height="46"/>"##
                } else {
                    content
                };
                let bg = if backdrop {
                    format!(r#"<g id="{prefix}-bg">{content}</g>"#)
                } else {
                    String::new()
                };
                let host = if binding
                    .is_some_and(|b| scene.nodes[scene.ids[&b.owner]].tag == "adjustmentLayer")
                {
                    format!(
                        r##"{content}<nib:adjustmentLayer id="{prefix}" nib:effects="#{prefix}-stack"/>"##
                    )
                } else {
                    format!(r##"<g id="{prefix}" nib:effects="#{prefix}-stack">{shape}</g>"##)
                };
                format!(
                    r##"<defs><nib:effectStack id="{prefix}-stack"><nib:apply id="{prefix}-use" ref="#{id}"{source}>{binds}</nib:apply></nib:effectStack></defs>{sources}{bg}{host}"##
                )
            }
            _ => return Err("此资源不能试渲染".into()),
        };
        Scene::parse_resources(
            &format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="{NS}" width="128" height="64" {VERSION_ATTR}="{VERSION}">{defs}{body}</svg>"#
            ),
            &self.files,
        )
    }
    #[cfg(not(target_arch = "wasm32"))]
    pub fn protect(&self, input: &std::path::Path, out: &std::path::Path) -> Result<()> {
        if !out.exists() {
            return Ok(());
        }
        let mut inputs = vec![input.to_path_buf()];
        if input.is_dir() {
            inputs.push(input.join("scene.svg"));
            inputs.extend(self.files.keys().map(|key| input.join(key)));
        }
        for file in inputs {
            if same_file::is_same_file(&file, out).map_err(|e| e.to_string())? {
                return Err(format!("输出与输入重合 {}", out.display()));
            }
        }
        Ok(())
    }
    pub fn revision(&self) -> String {
        let mut hash = 14695981039346656037u64;
        let mut add = |s: &[u8]| {
            for b in (s.len() as u64).to_le_bytes().iter().chain(s) {
                hash = (hash ^ u64::from(*b)).wrapping_mul(1099511628211);
            }
        };
        add(self.xml.as_bytes());
        for (name, bytes) in &self.files {
            if name != "preview.png" {
                add(name.as_bytes());
                add(bytes);
            }
        }
        format!("{hash:016x}")
    }
    pub fn scene(&self) -> Result<Scene> {
        Scene::parse_resources(&self.xml, &self.files)
    }
    pub fn pack(&self, preview: Option<Vec<u8>>) -> Result<Vec<u8>> {
        Self::version(&self.xml)?;
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut add = |name: &str, data: &[u8]| -> Result<()> {
            zip.start_file(name, options).map_err(|e| e.to_string())?;
            zip.write_all(data).map_err(|e| e.to_string())
        };
        add("scene.svg", self.xml.as_bytes())?;
        for (name, bytes) in &self.files {
            if name != "preview.png" {
                add(name, bytes)?;
            }
        }
        if let Some(image) = preview {
            add("preview.png", &image)?;
        }
        Ok(zip.finish().map_err(|e| e.to_string())?.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn draft() -> Artwork {
        let xml = r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2"
            width="128" height="64" data-nibelle-version="2">
          <defs>
            <nib:module id="module" src="shaders/sample.wgsl"/>
            <nib:program id="glass" kind="effect" abi="2" module="#module" fn="glass" radius="2">
              <nib:input name="scenery" label="景物"/><nib:input name="offset" required="false"/>
            </nib:program>
            <nib:program id="tint" kind="effect" abi="2" module="#module" fn="tint" radius="5">
              <nib:input name="tones" required="false"/>
            </nib:program>
            <nib:effect id="lens" program="#glass"/><nib:effect id="color" program="#tint"/>
            <nib:effectStack id="stack"><nib:apply id="use" ref="#lens">
              <nib:bind name="scenery" ref="#far"/>
            </nib:apply></nib:effectStack>
            <nib:effectStack id="grade"><nib:apply id="apply-tint" ref="#color"/></nib:effectStack>
          </defs>
          <g id="host" nib:effects="#stack"/>
          <nib:adjustmentLayer id="adjust" nib:effects="#grade"/>
          <g id="far"><rect width="10" height="10"/></g>
        </svg>"##;
        let wgsl = "fn glass(s:NibSurface)->vec4f { return nib_input_scenery(vec2f(0)) + nib_input_offset(vec2f(1)); }
                    fn tones()->vec4f { return nib_input_tones(vec2f(0)); }
                    fn tint(s:NibSurface)->vec4f { return nib_sample(vec2f(0)) + tones(); }";
        Artwork {
            xml: xml.into(),
            files: BTreeMap::from([("shaders/sample.wgsl".into(), wgsl.as_bytes().to_vec())]),
        }
    }

    #[test]
    fn per_use_ports_swatch_and_ordered_halo() {
        let art = draft();
        let scene = art.scene().unwrap();
        let binding = &scene.shaders.nodes[&scene.ids["host"]][0];
        assert_eq!(binding.inputs[0].source.as_deref(), Some("far"));
        assert_eq!(binding.inputs[0].label, "景物");
        assert!(binding.inputs[0].required);
        assert_eq!(binding.inputs[1].source, None);
        assert!(!binding.inputs[1].required);
        assert_eq!(scene.shaders.halo, 7.);
        let order = HashMap::from([(
            0,
            vec![scene.ids["adjust"], scene.ids["host"], scene.ids["far"]],
        )]);
        assert_eq!(scene.shaders.halo_for_order(&scene, &order).unwrap(), 5.);
        for (at, resource) in [(Some("host@effect:use"), None), (None, Some("lens"))] {
            let sample = art.swatch(&scene, at, resource).unwrap();
            assert_eq!((sample.width, sample.height), (128., 64.));
            let b = sample.shaders.bindings().next().unwrap();
            let ports: HashSet<_> = b.inputs.iter().filter_map(|p| p.source.as_ref()).collect();
            assert_eq!(ports.len(), if at.is_some() { 1 } else { 2 });
            assert_eq!(b.inputs[1].source.is_some(), at.is_none());
            assert!(ports.into_iter().all(|id| sample.ids.contains_key(id)));
        }
    }

    #[test]
    fn rejects_bad_ports_and_indirect_cycles() {
        for (from, to, diagnostic) in [
            (r##"ref="#far""##, r##"ref="#adjust""##, "scenery"),
            (r##"ref="#far""##, r##"ref="#missing""##, "scenery"),
            (r##"ref="#far""##, r##"ref="#host""##, "循环"),
            (
                "<nib:bind name=\"scenery\"",
                "<nib:bind name=\"unknown\"",
                "unknown",
            ),
            ("required=\"false\"", "required=\"true\"", "必需"),
            (
                "<rect width=",
                r##"<rect id="child" nib:effects="#stack" width="##,
                "循环",
            ),
        ] {
            let mut art = draft();
            art.xml = art.xml.replace(from, to);
            let err = art.scene().err().expect("无效输入应被拒绝");
            assert!(err.contains(diagnostic), "{err}");
        }
        let mut art = draft();
        let wgsl = art.files.get_mut("shaders/sample.wgsl").unwrap();
        *wgsl = String::from_utf8(wgsl.clone())
            .unwrap()
            .replace("nib_input_offset(vec2f(1))", "tones()")
            .into_bytes();
        assert!(art.scene().err().unwrap().contains("没有声明输入 tones"));
    }
}
