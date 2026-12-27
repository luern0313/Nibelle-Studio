use crate::{
    geometry::Result,
    package::{NS, VERSION, VERSION_ATTR},
    Scene,
};
use roxmltree::{Document, Node};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    sync::Arc,
};

const ABI: &str = include_str!("surface.wgsl");
const SAMPLE_STUB: &str = "fn nib_sample(delta:vec2f)->vec4f{return vec4f(0.0);}";
const HEADER: usize = 13;
pub const MAX_INPUTS: usize = 4;
#[derive(Clone, Serialize)]
pub struct NamedInput {
    pub name: String,
    pub label: String,
    pub required: bool,
    pub source: Option<String>,
}
#[derive(Clone, Serialize)]
pub struct Binding {
    pub address: String,
    pub owner: String,
    pub slot: String,
    pub resource: String,
    pub module: String,
    pub seed: u32,
    pub params: BTreeMap<String, serde_json::Value>,
    pub source: Option<String>,
    pub inputs: Vec<NamedInput>,
    pub enabled: bool,
    pub radius: f64,
    pub program: Option<String>,
    pub label: Option<String>,
    pub guide: Option<String>,
    pub tip: Option<String>,
    #[serde(skip)]
    pub data: Arc<[f32]>,
    #[serde(skip)]
    pub world: [f32; 6],
    #[serde(skip)]
    pub shader: Arc<str>,
    #[serde(skip)]
    pub blur: Option<f64>,
}
impl Binding {
    pub fn parameter_key(&self) -> (String, [u32; 6]) {
        (self.resource.clone(), self.world.map(f32::to_bits))
    }
    pub fn words(&self) -> impl Iterator<Item = f32> + '_ {
        self.world.into_iter().chain(self.data[6..].iter().copied())
    }
}
#[derive(Default)]
pub struct Library {
    pub resources: BTreeMap<String, serde_json::Value>,
    pub instances: BTreeMap<String, Binding>,
    pub nodes: HashMap<usize, Vec<Binding>>,
    pub halo: f64,
}
fn reference<'a>(s: &'a str) -> Result<&'a str> {
    s.strip_prefix('#')
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("无效资源引用 {s}"))
}
fn attr<'a>(el: Node<'a, 'a>, key: &str) -> Result<&'a str> {
    el.attribute(key)
        .ok_or_else(|| format!("{} 缺少 {key}", el.tag_name().name()))
}
fn ident(s: &str) -> bool {
    !s.is_empty()
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        && !s.as_bytes()[0].is_ascii_digit()
}
fn declared_inputs(program: Node) -> Result<Vec<NamedInput>> {
    let id = attr(program, "id")?;
    let abi = program.attribute("abi").unwrap_or("1");
    if !matches!(abi, "1" | "2") || abi == "2" && program.attribute("kind") != Some("effect") {
        return Err(format!("{id}: 不支持的格式、程序类型或 ABI {abi}"));
    }
    let mut inputs = Vec::<NamedInput>::new();
    for el in program.children().filter(|n| n.has_tag_name((NS, "input"))) {
        let name = attr(el, "name")?;
        if abi != "2" {
            return Err(format!("{id}: 输入 {name} 需要滤镜 ABI 2"));
        }
        if inputs.len() == MAX_INPUTS {
            return Err(format!("{id}: 最多声明 {MAX_INPUTS} 个额外输入"));
        }
        if !ident(name) || inputs.iter().any(|p| p.name == name) {
            return Err(format!("{id}: 输入名 {name} 无效或重复"));
        }
        let required = match el.attribute("required").unwrap_or("true") {
            "true" => true,
            "false" => false,
            _ => return Err(format!("{id}: 输入 {name} 的 required 须为 true 或 false")),
        };
        inputs.push(NamedInput {
            name: name.into(),
            label: el.attribute("label").unwrap_or(name).into(),
            required,
            source: None,
        });
    }
    Ok(inputs)
}

fn bind_inputs(binding: &mut Binding, apply: Node, scene: &Scene) -> Result<()> {
    let address = &binding.address;
    if !binding.inputs.is_empty() && apply.has_attribute("source") {
        return Err(format!("{address}: 旧式 source 不能与具名输入混用"));
    }
    for el in apply.children().filter(|n| n.is_element()) {
        if !el.has_tag_name((NS, "bind")) {
            return Err(format!("{address}: apply 只接受 nib:bind"));
        }
        let name = attr(el, "name").map_err(|e| format!("{address}: {e}"))?;
        let input = binding
            .inputs
            .iter_mut()
            .find(|p| p.name == name)
            .ok_or_else(|| format!("{address}: 未声明输入 {name}"))?;
        if input.source.is_some() {
            return Err(format!("{address}: 输入 {name} 重复绑定"));
        }
        let id = attr(el, "ref")
            .and_then(reference)
            .map_err(|e| format!("{address}: 输入 {name} / {e}"))?;
        let source = scene
            .ids
            .get(id)
            .map(|&i| &scene.nodes[i])
            .filter(|n| !n.address.is_empty() && (n.path.is_some() || n.tag == "g"))
            .ok_or_else(|| {
                format!("{address}: 输入 {name} 的来源 #{id} 需要可独立绘制的形状或组")
            })?;
        if source.attrs.get("id") == Some(&binding.owner) {
            return Err(format!("{address}: 输入 {name} 循环引用宿主 #{id}"));
        }
        input.source = Some(id.into());
    }
    if let Some(p) = binding
        .inputs
        .iter()
        .find(|p| p.required && p.source.is_none())
    {
        return Err(format!("{address}: 缺少必需输入 {}", p.name));
    }
    Ok(())
}
fn scalar(s: &str) -> Result<f32> {
    s.parse::<f32>()
        .ok()
        .filter(|x| x.is_finite())
        .ok_or_else(|| format!("无效有限数值 {s}"))
}
fn param_type(kind: &str) -> Result<&str> {
    match kind {
        "color" => Ok("vec4f"),
        "f32" | "bool" | "i32" | "u32" | "vec2f" | "vec3f" | "vec4f" => Ok(kind),
        _ => Err(format!("不支持参数类型 {kind}")),
    }
}
fn parameter(kind: &str, value: &str, data: &mut Vec<f32>) -> Result<(String, serde_json::Value)> {
    use serde_json::json;
    let read = |i: usize| format!("nib_word(nib_ptr+{i}u)");
    let pos = data.len();
    let arg = read(pos);
    if kind == "bool" {
        let on = match value {
            "true" | "1" => true,
            "false" | "0" => false,
            _ => return Err(format!("无效布尔值 {value}")),
        };
        data.push(if on { 1. } else { 0. });
        return Ok((format!("({arg}!=0.0)"), json!(on)));
    }
    if matches!(kind, "u32" | "i32") {
        let (bits, v) = if kind == "u32" {
            let n = value.parse::<u32>().map_err(|e| e.to_string())?;
            (n, json!(n))
        } else {
            let n = value.parse::<i32>().map_err(|e| e.to_string())?;
            (n as u32, json!(n))
        };
        data.extend([(bits & 65535) as f32, (bits >> 16) as f32]);
        let expr = format!("(u32({arg}) | (u32({})<<16u))", read(pos + 1));
        return Ok((
            if kind == "i32" {
                format!("bitcast<i32>({expr})")
            } else {
                expr
            },
            v,
        ));
    }
    if kind == "f32" {
        let f = scalar(value)?;
        data.push(f);
        return Ok((arg, json!(f)));
    }
    let (values, display) = if kind == "color" {
        let c = value
            .parse::<csscolorparser::Color>()
            .map_err(|_| format!("无效颜色 {value}"))?
            .to_array()
            .map(|x| x as f32);
        (Vec::from(c), json!(value))
    } else {
        let components = value
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|v| !v.is_empty())
            .map(scalar)
            .collect::<Result<Vec<_>>>()?;
        let count = match kind {
            "vec2f" => 2,
            "vec3f" => 3,
            "vec4f" => 4,
            _ => return Err(format!("不支持 {kind}")),
        };
        if components.len() != count {
            return Err(format!("{kind} 需要 {count} 个数"));
        }
        let v = json!(components);
        (components, v)
    };
    data.extend_from_slice(&values);
    Ok((
        format!(
            "{}({})",
            param_type(kind)?,
            (pos..data.len()).map(read).collect::<Vec<_>>().join(",")
        ),
        display,
    ))
}
fn builtin(id: &str) -> Result<(&'static str, &'static str)> {
    Ok(match id {
        "dry-fibre@1"=>("texture","return select(0.22,1.0,sin(s.along*1.7+s.across*8.0)>-0.3);"),
        "paper-dots@1"=>("material","let d=length(fract(s.object_px/6.0)-0.5);return vec4f(s.base.rgb*select(1.0,0.69,d<0.18),s.base.a);"),
        "sugar-grain@1"=>("material","return vec4f(clamp(s.base.rgb+vec3f((nib_noise2(s.object_px,s.seed)-0.5)*0.19),vec3f(0),vec3f(1)),s.base.a);"),
        "luma-halftone@1"=>("effect","let l=dot(s.base.rgb,vec3f(0.213,0.715,0.072));let d=length(fract(s.object_px/5.0)-0.5);return vec4f(mix(s.base.rgb*0.65,s.base.rgb+vec3f(0.05),smoothstep(0.48*(1.0-l),0.48*(1.0-l)+0.09,d)),s.base.a);"),
        "rgb-split@1"|"ink-offset@1"=>("effect","let l=nib_sample(vec2f(-1,0));let r=nib_sample(vec2f(1,0));return vec4f(l.r,s.base.g,r.b,max(s.base.a,max(l.a,r.a)));"),
        "glitch@1"=>("effect","let dx=select(0.0,3.0,nib_noise2(vec2f(floor(s.object_px.y/4.0),0),s.seed)>0.65);return nib_sample(vec2f(dx,0));"),
        "refraction@1"=>("effect","return nib_sample(vec2f(2.5*sin(s.object_px.y*0.13),0));"),
        "gaussian-blur@1"=>("effect","return s.base;"),
        _=>return Err(format!("未知内置算法 {id}")),
    })
}
fn validate(
    source: &str,
    path: &str,
    user_start: usize,
    user_end: usize,
    unavailable: &HashSet<String>,
) -> Result<()> {
    let mapped = |offset: u32| {
        let pos = offset as usize;
        if pos >= user_start {
            let prefix = &source[user_start..pos.min(user_end)];
            let line = prefix.matches('\n').count() + 1;
            let col = prefix.rsplit('\n').next().unwrap_or("").chars().count() + 1;
            format!("{path}:{line}:{col}")
        } else {
            format!("{path}（接口）")
        }
    };
    let module = naga::front::wgsl::parse_str(source).map_err(|e| {
        let loc = e
            .location(source)
            .map(|p| mapped(p.offset))
            .unwrap_or_else(|| path.to_owned());
        format!("{loc}: {}", e.message())
    })?;
    if !module.entry_points.is_empty() || module.global_variables.len() != 1 {
        return Err(format!("{path}: 作品函数不可声明入口或全局资源"));
    }
    fn check_block(
        block: &naga::Block,
        calls: &mut Vec<naga::Handle<naga::Function>>,
    ) -> Result<()> {
        for statement in block.iter() {
            match statement {
                naga::Statement::Loop { .. } => return Err("作品函数暂不支持循环".into()),
                naga::Statement::Call { function, .. } => calls.push(*function),
                naga::Statement::Block(b) => check_block(b, calls)?,
                naga::Statement::If { accept, reject, .. } => {
                    check_block(accept, calls)?;
                    check_block(reject, calls)?;
                }
                naga::Statement::Switch { cases, .. } => {
                    for c in cases {
                        check_block(&c.body, calls)?;
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }
    let mut callees = HashMap::new();
    let mut entry = None;
    for (handle, f) in module.functions.iter() {
        let start = module
            .functions
            .get_span(handle)
            .to_range()
            .map(|r| r.start)
            .unwrap_or(0);
        if start >= user_start && start < user_end {
            if f.expressions
                .iter()
                .any(|(_, e)| matches!(e, naga::Expression::GlobalVariable(_)))
            {
                return Err(format!("{path}: 作品函数不能访问宿主全局状态"));
            }
            let mut calls = Vec::new();
            check_block(&f.body, &mut calls)?;
            if calls.iter().any(|h| {
                matches!(
                    module.functions[*h].name.as_deref(),
                    Some("nib_word" | "nib_prepare" | "nib_run")
                )
            }) {
                return Err(format!("{path}: 作品函数使用了私有接口"));
            }
            callees.insert(handle, calls);
        } else if f.name.as_deref() == Some("nib_run") {
            let mut calls = Vec::new();
            check_block(&f.body, &mut calls)?;
            entry = Some(calls);
        }
    }
    if !unavailable.is_empty() {
        let mut pending = entry.unwrap_or_default();
        let mut seen = HashSet::new();
        while let Some(h) = pending.pop() {
            if !seen.insert(h) {
                continue;
            }
            if let Some(name) = module.functions[h]
                .name
                .as_ref()
                .filter(|n| unavailable.contains(*n))
            {
                return Err(format!(
                    "{path}: 当前程序没有声明输入 {}",
                    name.trim_start_matches("nib_input_")
                ));
            }
            if let Some(calls) = callees.get(&h) {
                pending.extend(calls.iter().copied());
            }
        }
    }
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::empty(),
    )
    .validate(&module)
    .map_err(|e| {
        let loc = e
            .spans()
            .next()
            .and_then(|(span, _)| span.to_range())
            .map(|r| mapped(r.start as u32))
            .unwrap_or_else(|| path.to_owned());
        format!("{loc}: {}", e.emit_to_string_with_path(source, path))
    })?;
    Ok(())
}
fn build<'a>(
    instance: Node<'a, 'a>,
    ids: &HashMap<&str, Node<'a, 'a>>,
    files: &BTreeMap<String, Vec<u8>>,
    declarations: &HashMap<&str, Vec<NamedInput>>,
    module_inputs: &HashMap<&str, BTreeSet<String>>,
    slot: &str,
) -> Result<Binding> {
    let id = attr(instance, "id")?;
    let expected = match slot {
        "texture" => "brushTexture",
        "material" => "material",
        _ => "effect",
    };
    if !instance.has_tag_name((NS, expected)) {
        return Err(format!("{id} 不能挂在 {slot}"));
    }
    let kind = if expected == "brushTexture" {
        "texture"
    } else {
        expected
    };
    let seed = instance
        .attribute("seed")
        .unwrap_or("0")
        .parse::<u32>()
        .map_err(|_| format!("{id} 的 seed 无效"))?;
    let mut params = BTreeMap::new();
    let mut settings = BTreeMap::new();
    for n in instance.children().filter(|n| n.has_tag_name((NS, "set"))) {
        let k = attr(n, "name")?;
        if settings.insert(k.to_owned(), attr(n, "value")?).is_some() {
            return Err(format!("{id} 重复参数 {k}"));
        }
    }
    let get = |key: &str| {
        ids.get(reference(key)?)
            .copied()
            .ok_or_else(|| format!("找不到 {key}"))
    };
    let mut data = vec![0.; HEADER];
    let mut inputs = Vec::new();
    let mut input_stubs = String::new();
    let mut input_shader = String::new();
    let mut unavailable = HashSet::new();
    let (module, code, call, radius, blur, raw_start, raw_size);
    if let Some(name) = instance.attribute("builtin") {
        let (k, body) = builtin(name)?;
        if k != kind {
            return Err(format!("{id}: {name} 不能用于 {slot}"));
        }
        let ret = if kind == "texture" { "f32" } else { "vec4f" };
        code = format!("fn nib_builtin(s:NibSurface)->{ret}{{{body}}}\n");
        raw_start = 0;
        raw_size = code.len();
        call = "nib_builtin(s)".into();
        module = name.to_string();
        let sigma = scalar(settings.get("sigma").copied().unwrap_or("1"))?;
        blur = (name == "gaussian-blur@1").then_some(sigma as f64);
        if blur.is_some() {
            params.insert("sigma".into(), serde_json::json!(sigma));
        }
        if settings
            .keys()
            .any(|k| name != "gaussian-blur@1" || k != "sigma")
        {
            return Err(format!("{id} 未知内置参数"));
        }
        if blur.is_some_and(|v| !(0.0..=32.0).contains(&v)) {
            return Err("sigma 范围 0–32".into());
        }
        radius = blur.map(|v| (v * 3.5).ceil()).unwrap_or(
            if matches!(name, "refraction@1" | "glitch@1") {
                4.
            } else if matches!(name, "ink-offset@1" | "rgb-split@1") {
                1.
            } else {
                0.
            },
        );
    } else {
        let program = get(attr(instance, "program")?)?;
        let pk = attr(program, "kind")?;
        if !program.has_tag_name((NS, "program"))
            || !(pk == kind || pk == "brushTexture" && kind == "texture")
        {
            return Err(format!("{id} 程序类型或 ABI 错误"));
        }
        let file = get(attr(program, "module")?)?;
        if !file.has_tag_name((NS, "module")) {
            return Err("程序缺少源码模块".into());
        }
        module = attr(file, "src")?.to_string();
        inputs = declarations[attr(program, "id")?].clone();
        for name in module_inputs.get(module.as_str()).into_iter().flatten() {
            let function = format!("nib_input_{name}");
            let signature = format!("fn {function}(delta:vec2f)->vec4f");
            let stub = format!("{signature}{{return vec4f(0.0);}}\n");
            input_stubs.push_str(&stub);
            if let Some(slot) = inputs.iter().position(|p| &p.name == name) {
                input_shader.push_str(&format!(
                    "{signature}{{return nib_read_image(nib_image_{slot},delta);}}\n"
                ));
            } else {
                // Other entry points in the same WGSL module can declare different ports.
                unavailable.insert(function);
                input_shader.push_str(&stub);
            }
        }
        let raw = std::str::from_utf8(files.get(&module).ok_or_else(|| format!("缺少 {module}"))?)
            .map_err(|e| e.to_string())?;
        let function = attr(program, "fn")?;
        if !ident(function) {
            return Err(format!("无效函数名 {function}"));
        }
        let mut layouts = ids
            .values()
            .filter(|n| n.has_tag_name((NS, "layout")))
            .collect::<Vec<_>>();
        layouts.sort_by_key(|n| n.attribute("id"));
        let mut prefix = String::new();
        for layout in layouts {
            let name = attr(*layout, "id")?;
            if !ident(name) {
                return Err(format!("无效布局名 {name}"));
            }
            let mut fields = vec![];
            for field in layout.children().filter(|n| n.has_tag_name((NS, "param"))) {
                let k = attr(field, "name")?;
                if !ident(k) {
                    return Err(format!("无效布局字段 {name}.{k}"));
                }
                fields.push(format!("{k}:{}", param_type(attr(field, "type")?)?));
            }
            prefix.push_str(&format!("struct {name} {{ {} }}\n", fields.join(", ")));
        }
        let mut args = String::new();
        if let Some(key) = program.attribute("params") {
            let layout = get(key)?;
            let name = attr(layout, "id")?;
            if !layout.has_tag_name((NS, "layout")) || !ident(name) {
                return Err(format!("无效参数布局 {key}"));
            }
            let mut fields = vec![];
            let mut values = vec![];
            let mut known = HashSet::new();
            for p in layout.children().filter(|n| n.has_tag_name((NS, "param"))) {
                let n = attr(p, "name")?;
                if !ident(n) || !known.insert(n) {
                    return Err(format!("{name} 无效字段 {n}"));
                }
                let kind = attr(p, "type")?;
                let default = match kind {
                    "bool" => "false",
                    "vec2f" => "0 0",
                    "vec3f" => "0 0 0",
                    "vec4f" => "0 0 0 0",
                    "color" => "transparent",
                    _ => "0",
                };
                let value = settings
                    .get(n)
                    .copied()
                    .unwrap_or(p.attribute("default").unwrap_or(default));
                let (expression, display) = parameter(kind, value, &mut data)?;
                if let Some(v) = display.as_f64() {
                    if p.attribute("min")
                        .map(scalar)
                        .transpose()?
                        .is_some_and(|lo| v < (lo as f64))
                        || p.attribute("max")
                            .map(scalar)
                            .transpose()?
                            .is_some_and(|hi| v > hi as f64)
                    {
                        return Err(format!("参数 {n} 越界"));
                    }
                }
                fields.push(n);
                values.push(expression);
                params.insert(n.into(), display);
            }
            if fields.is_empty() || settings.keys().any(|k| !known.contains(k.as_str())) {
                return Err(format!("{name} 缺少字段或实例含未知参数"));
            }

            args = format!(",{name}({})", values.join(","));
        } else if !settings.is_empty() {
            return Err(format!("{id} 未声明参数布局"));
        }
        raw_start = prefix.len();
        raw_size = raw.len();
        code = format!("{prefix}{raw}\n");
        call = format!("{function}(s{args})");
        blur = None;
        radius = scalar(program.attribute("radius").unwrap_or("0"))? as f64;
        if !(0.0..=64.).contains(&radius) {
            return Err(format!("{id} 取样半径须在 0–64"));
        }
    }
    let ret = if kind == "texture" { "f32" } else { "vec4f" };
    let raw_shader: Arc<str> =
        format!("{ABI}{code}\nfn nib_run(s:NibSurface)->{ret}{{return {call};}}").into();
    let stubs = format!(
        "var<private> nib_ptr:u32;\nfn nib_word(i:u32)->f32{{return 0.0;}}\n{SAMPLE_STUB}\n{input_stubs}"
    );
    let offset = stubs.len() + ABI.len() + raw_start;
    validate(
        &format!("{stubs}{raw_shader}"),
        &module,
        offset,
        offset + raw_size,
        &unavailable,
    )
    .map_err(|e| format!("{id} / {e}"))?;
    let storage = if kind == "texture" {
        "fn nib_word(i:u32)->f32{return bitcast<f32>(indices[i]);}"
    } else {
        "fn nib_word(i:u32)->f32{return data[i];}"
    };
    let tail = if kind == "texture" {
        SAMPLE_STUB
    } else {
        include_str!("artwork.wgsl")
    };
    let shader =
        format!("var<private> nib_ptr:u32;\n{storage}\n{input_shader}{raw_shader}\n{tail}").into();
    data[6] = (seed & 65535) as f32;
    data[7] = (seed >> 16) as f32;
    let guide = instance
        .attribute("guide")
        .map(reference)
        .transpose()?
        .map(str::to_string);
    if let Some(key) = &guide {
        let el = ids
            .get(key.as_str())
            .ok_or_else(|| format!("找不到引导 {key}"))?;
        if !el.has_tag_name((NS, "guide")) {
            return Err(format!("{key} 不是引导线"));
        }
        let path = kurbo::BezPath::from_svg(attr(*el, "d")?).map_err(|e| e.to_string())?;
        let mut prev = kurbo::Point::ORIGIN;
        let mut length = 0.;
        let first = data.len();
        data[9] = first as f32;
        kurbo::flatten(path.elements().iter().copied(), 0.3, |e| match e {
            kurbo::PathEl::MoveTo(p) => prev = p,
            kurbo::PathEl::LineTo(p) => {
                let d = p - prev;
                let len = d.hypot();
                if len > 1e-6 {
                    data.extend([
                        prev.x as f32,
                        prev.y as f32,
                        d.x as f32,
                        d.y as f32,
                        length as f32,
                    ]);
                    length += len;
                }
                prev = p;
            }
            _ => {}
        });
        let count = (data.len() - first) / 5;
        if count == 0 || count > 512 {
            return Err("引导线应有 1–512 段展平曲线".into());
        }
        data[8] = count as f32;
    }
    let tip = instance
        .attribute("tip")
        .map(reference)
        .transpose()?
        .map(str::to_string);
    if let Some(key) = &tip {
        let el = ids
            .get(key.as_str())
            .ok_or_else(|| format!("找不到笔尖 {key}"))?;
        if !el.has_tag_name((NS, "asset")) {
            return Err(format!("{key} 不是纹理素材"));
        }
        let path = attr(*el, "src")?;
        let bytes = files.get(path).ok_or_else(|| format!("缺少 {path}"))?;
        let decoder = png::Decoder::new(std::io::Cursor::new(bytes));
        let mut reader = decoder.read_info().map_err(|e| format!("{path}: {e}"))?;
        let info = reader.info();
        if info.width > 256
            || info.height > 256
            || info.color_type != png::ColorType::Grayscale
            || info.bit_depth != png::BitDepth::Eight
        {
            return Err(format!("{path}: 需要至多 256×256 的 8 位灰度 PNG"));
        }
        data[10] = info.width as f32;
        data[11] = info.height as f32;
        data[12] = data.len() as f32;
        let mut image = vec![0; reader.output_buffer_size()];
        reader.next_frame(&mut image).map_err(|e| e.to_string())?;
        data.extend(image.iter().map(|x| *x as f32 / 255.));
    }
    Ok(Binding {
        owner: String::new(),
        address: String::new(),
        data: data.into(),
        world: [1., 0., 0., 1., 0., 0.],
        program: instance
            .attribute("program")
            .map(reference)
            .transpose()?
            .map(str::to_owned),
        label: instance.attribute("label").map(str::to_owned),
        guide,
        tip,
        slot: slot.into(),
        resource: id.into(),
        module,
        seed,
        params,
        source: None,
        inputs,
        enabled: true,
        radius,
        shader,
        blur,
    })
}
impl Library {
    pub fn bindings(&self) -> impl Iterator<Item = &Binding> {
        self.nodes.values().flatten()
    }
    pub fn load(doc: &Document, files: &BTreeMap<String, Vec<u8>>, scene: &Scene) -> Result<Self> {
        let mut lib = Self::default();
        if !doc.descendants().any(|n| {
            n.is_element()
                && (n.tag_name().namespace() == Some(NS)
                    || n.attributes().any(|a| a.namespace() == Some(NS)))
        }) {
            return Ok(lib);
        }
        if doc.root_element().attribute(VERSION_ATTR) != Some(VERSION) {
            return Err(format!("Nibelle 扩展需要 {VERSION_ATTR}=\"{VERSION}\""));
        }
        let mut ids = HashMap::new();
        for n in doc.descendants().filter(|n| n.is_element()) {
            for (child, parent) in [("bind", "apply"), ("input", "program")] {
                if n.has_tag_name((NS, child))
                    && !n.parent().is_some_and(|p| p.has_tag_name((NS, parent)))
                {
                    return Err(format!("nib:{child} 须置于 nib:{parent} 下"));
                }
            }
            if let Some(id) = n.attribute("id") {
                if ids.insert(id, n).is_some() {
                    return Err(format!("重复 ID {id}"));
                }
            }
        }
        let mut declarations = HashMap::new();
        let mut module_inputs = HashMap::<&str, BTreeSet<String>>::new();
        for program in doc
            .descendants()
            .filter(|n| n.has_tag_name((NS, "program")))
        {
            let inputs = declared_inputs(program)?;
            if !inputs.is_empty() {
                let module = attr(program, "module")?;
                let file = ids
                    .get(reference(module)?)
                    .filter(|n| n.has_tag_name((NS, "module")))
                    .ok_or_else(|| format!("找不到模块 {module}"))?;
                module_inputs
                    .entry(attr(*file, "src")?)
                    .or_default()
                    .extend(inputs.iter().map(|p| p.name.clone()));
            }
            declarations.insert(attr(program, "id")?, inputs);
        }
        let build_instance =
            |el, kind: &str| build(el, &ids, files, &declarations, &module_inputs, kind);
        for (&id, el) in &ids {
            if el.tag_name().namespace() != Some(NS) {
                continue;
            }
            let tag = el.tag_name().name();
            if matches!(
                tag,
                "module"
                    | "program"
                    | "layout"
                    | "material"
                    | "brushTexture"
                    | "effect"
                    | "effectStack"
                    | "asset"
                    | "guide"
                    | "preset"
            ) {
                let attributes = el
                    .attributes()
                    .filter(|a| a.name() != "id")
                    .map(|a| (a.name(), a.value()))
                    .collect::<BTreeMap<_, _>>();
                let mut resource = serde_json::json!({"type":tag,"attributes":attributes});
                if tag == "layout" {
                    let fields: Vec<_> = el
                        .children()
                        .filter(|p| p.has_tag_name((NS, "param")))
                        .map(|p| {
                            p.attributes()
                                .map(|a| (a.name(), a.value()))
                                .collect::<BTreeMap<_, _>>()
                        })
                        .collect();
                    resource["params"] = serde_json::json!(fields);
                }
                if matches!(tag, "effect" | "material" | "brushTexture") {
                    let overrides: BTreeMap<_, _> = el
                        .children()
                        .filter(|p| p.has_tag_name((NS, "set")))
                        .map(|p| Ok((attr(p, "name")?, attr(p, "value")?)))
                        .collect::<Result<_>>()?;
                    resource["sets"] = serde_json::json!(overrides);
                }
                if let Some(inputs) = declarations.get(id) {
                    resource["inputs"] = serde_json::json!(inputs);
                }
                lib.resources.insert(id.into(), resource);
            }
        }
        let mut used_stacks = HashSet::new();
        for (index, node) in scene.nodes.iter().enumerate() {
            let Some(parent) = node.parent else {
                continue;
            };
            if node.in_defs
                && !std::iter::successors(node.parent, |&i| scene.nodes[i].parent)
                    .any(|i| scene.nodes[i].tag == "mask")
            {
                continue;
            }
            let mut uses = vec![];
            let mut texture = node.attrs.get("nib:texture").map(String::as_str);
            let mut preset = node.brush_name.as_deref();
            while texture.is_none() {
                let Some(def) = preset.and_then(|k| ids.get(k)) else {
                    break;
                };
                texture = def.attribute("texture");
                preset = def.attribute("extends");
            }
            if let Some(r) = texture {
                if node.brush.is_some() {
                    uses.push(("texture", r, "texture".into(), None, true));
                } else if node.path.is_some() {
                    return Err("笔纹需要开放中心线笔".into());
                }
            }
            if let Some(r) = node.attrs.get("nib:material") {
                uses.push(("material", r, "material".into(), None, true));
            }
            if node.tag == "paintLayer"
                && (["x", "y", "width", "height"]
                    .iter()
                    .any(|k| !node.attrs.contains_key(*k))
                    || node.bounds.is_zero_area())
            {
                return Err("程序层需要明确的 x、y 和正数宽高".into());
            }
            if node.tag == "paintLayer" && node.attrs.get("nib:material").is_none() {
                return Err("程序层缺少材质".into());
            }
            if let Some(r) = node.attrs.get("nib:effects") {
                let stack = ids
                    .get(reference(r)?)
                    .filter(|n| n.has_tag_name((NS, "effectStack")))
                    .ok_or_else(|| format!("找不到效果栈 {r}"))?;
                used_stacks.insert(stack.id());
                for a in stack.children().filter(|n| n.is_element()) {
                    if !a.has_tag_name((NS, "apply")) {
                        return Err("效果栈只接受 apply".into());
                    }
                    uses.push((
                        "effect",
                        attr(a, "ref")?,
                        format!("effect:{}", attr(a, "id")?),
                        Some(a),
                        match a.attribute("enabled").unwrap_or("true") {
                            "true" => true,
                            "false" => false,
                            _ => return Err("apply.enabled 须为 true 或 false".into()),
                        },
                    ));
                }
            }
            for (kind, r, slot, apply, enabled) in uses {
                let id = reference(r)?;
                let owner = node.attrs.get("id").ok_or("Shader 的使用节点需要稳定 id")?;
                let el = *ids.get(id).ok_or_else(|| format!("找不到 {r}"))?;
                if !lib.instances.contains_key(id) {
                    let b =
                        build_instance(el, kind).map_err(|e| format!("{owner}@{slot} / {e}"))?;
                    lib.instances.insert(id.to_owned(), b);
                }
                let mut binding = lib.instances[id].clone();
                if binding.slot != kind {
                    return Err(format!("资源 {id} 类型不符合 {kind}"));
                }
                binding.world = (scene.fit() * node.world).as_coeffs().map(|v| v as f32);
                binding.enabled = enabled;
                binding.owner = owner.clone();
                binding.address = format!("{owner}@{slot}");
                binding.slot = slot;
                if let Some(a) = apply {
                    bind_inputs(&mut binding, a, scene)?;
                }
                if let Some(src) = apply.and_then(|a| a.attribute("source")) {
                    if node.tag == "adjustmentLayer" {
                        return Err(format!(
                            "{owner} 的主输入由调整图层的位置决定，不能指定旧式 source"
                        ));
                    }
                    let who = reference(src)?;
                    let j = *scene
                        .ids
                        .get(who)
                        .ok_or_else(|| format!("找不到后景 {src}"))?;
                    if j >= index || scene.nodes[j].parent != node.parent {
                        return Err(format!("{owner} 后景应为同级的已绘制节点"));
                    }
                    let siblings = &scene.nodes[parent].painted;
                    if !siblings.windows(2).any(|p| p == [j, index]) {
                        return Err(format!(
                            "{owner} 应紧跟作为来源的下层组 {who}，其余下层内容可合并进该组"
                        ));
                    }
                    if lib
                        .nodes
                        .get(&index)
                        .into_iter()
                        .flatten()
                        .any(|b| b.source.is_some())
                    {
                        return Err(format!("{owner} 最多使用一个后景输入"));
                    }
                    binding.source = Some(who.into());
                }

                lib.nodes.entry(index).or_default().push(binding);
            }
        }
        for (&id, &el) in &ids {
            let kind = match (el.tag_name().namespace(), el.tag_name().name()) {
                (Some(NS), "material") => "material",
                (Some(NS), "effect") => "effect",
                (Some(NS), "brushTexture") => "texture",
                _ => continue,
            };
            if !lib.instances.contains_key(id) {
                lib.instances
                    .insert(id.to_owned(), build_instance(el, kind)?);
            }
        }
        // Unmounted stacks are resources too. Their port types and references
        // are checkable even though there is no owner for the dependency graph.
        for stack in ids
            .values()
            .filter(|n| n.has_tag_name((NS, "effectStack")) && !used_stacks.contains(&n.id()))
        {
            for apply in stack.children().filter(|n| n.has_tag_name((NS, "apply"))) {
                let id = reference(attr(apply, "ref")?)?;
                let mut binding = lib
                    .instances
                    .get(id)
                    .filter(|b| b.slot == "effect")
                    .ok_or_else(|| format!("找不到滤镜 #{id}"))?
                    .clone();
                binding.address = format!("{}@effect:{}", attr(*stack, "id")?, attr(apply, "id")?);
                bind_inputs(&mut binding, apply, scene)?;
            }
        }
        lib.halo = lib.halo_for_order(scene, &HashMap::new())?;
        Ok(lib)
    }

    /// `order` contains the validated permutations for groups reordered in this view.
    pub fn halo_for_order(&self, scene: &Scene, order: &HashMap<usize, Vec<usize>>) -> Result<f64> {
        if self.nodes.is_empty() {
            return Ok(0.);
        }
        let count = scene.nodes.len();
        let mut deps = vec![Vec::<(usize, f64)>::new(); count];
        let mut radius = vec![0.0_f64; count];
        let fit = scene.fit();
        for (&i, passes) in &self.nodes {
            let scale = crate::geometry::max_scale(fit * scene.nodes[i].world);
            // A port enters the chain at its own pass. Only this and later radii apply.
            for b in passes.iter().rev() {
                radius[i] += b.radius * scale;
                for source in b
                    .source
                    .iter()
                    .chain(b.inputs.iter().filter_map(|p| p.source.as_ref()))
                {
                    deps[i].push((scene.ids[source], radius[i]));
                }
                if let Some(source) = &b.source {
                    if let Some(siblings) = scene.nodes[i].parent.and_then(|p| order.get(&p)) {
                        if !siblings
                            .windows(2)
                            .any(|pair| pair == [scene.ids[source], i])
                        {
                            return Err(format!("{} 须紧跟旧式 source #{source}", b.address));
                        }
                    }
                }
            }
        }
        for (i, n) in scene.nodes.iter().enumerate() {
            // Coverage is applied to the filtered image. A legacy backdrop also uses
            // coverage to form its intermediate mask before subsequent passes.
            let cover_pad = if self
                .nodes
                .get(&i)
                .is_some_and(|v| v.iter().any(|b| b.source.is_some()))
            {
                radius[i]
            } else {
                0.
            };
            deps[i].extend(n.mask.into_iter().chain(n.alpha_to).map(|j| (j, cover_pad)));
            let children = order.get(&i).unwrap_or(&n.painted);
            let mut lower = 0;
            for (pos, &j) in children.iter().enumerate() {
                if scene.nodes[j].tag == "adjustmentLayer" {
                    // The last adjustment already includes all siblings below it.
                    deps[j].extend(children[lower..pos].iter().map(|&k| (k, radius[j])));
                    lower = pos;
                }
            }
            deps[i].extend(children[lower..].iter().map(|&j| (j, radius[i])));
        }

        // Iterative postorder also handles long chains of independent sibling IDs.
        let mut active = vec![false; count];
        let mut done = vec![false; count];
        for root in std::iter::once(0).chain(self.nodes.keys().copied()) {
            if done[root] {
                continue;
            }
            let mut stack = vec![(root, 0_usize)];
            active[root] = true;
            while let Some(&(i, edge)) = stack.last() {
                let Some(&(j, pad)) = deps[i].get(edge) else {
                    done[i] = true;
                    active[i] = false;
                    stack.pop();
                    continue;
                };
                if done[j] {
                    radius[i] = radius[i].max(radius[j] + pad);
                    stack.last_mut().unwrap().1 += 1;
                } else if active[j] {
                    let mut path = Vec::new();
                    for &(from, branch) in stack.iter().skip_while(|(node, _)| *node != j) {
                        let to = deps[from][branch].0;
                        let port = self.nodes.get(&from).into_iter().flatten().find_map(|b| {
                            b.inputs
                                .iter()
                                .find(|p| p.source.as_ref().is_some_and(|s| scene.ids[s] == to))
                                .map(|p| format!("{}[{}]", b.address, p.name))
                        });
                        path.push(port.unwrap_or_else(|| {
                            scene.nodes[from]
                                .a("id", &scene.nodes[from].address)
                                .to_owned()
                        }));
                    }
                    path.push(scene.nodes[j].a("id", &scene.nodes[j].address).to_owned());
                    return Err(format!("图层输入或蒙版存在循环依赖：{}", path.join(" → ")));
                } else {
                    active[j] = true;
                    stack.push((j, 0));
                }
            }
        }
        Ok(radius[0])
    }
}
