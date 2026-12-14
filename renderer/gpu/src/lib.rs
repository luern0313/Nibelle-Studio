//! NibSVG's shared native and WebGPU rendering engine.
mod brush;
mod device;
mod geometry;
mod inspect;
pub mod output;
pub mod package;
mod paint;
mod plan;
// Only Web displays construct a playback session. Frame filtering is shared
// with the native painter, which always supplies None.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
mod playback;
mod program;
mod render_pacer;
mod scene;
#[cfg(target_arch = "wasm32")]
mod web;
pub use device::Renderer;
pub use scene::{Scene, ViewState};
