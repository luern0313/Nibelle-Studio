//! NibSVG's shared native and WebGPU rendering engine.
mod brush;
mod device;
mod geometry;
mod inspect;
pub mod output;
pub mod package;
mod paint;
mod plan;
mod program;
mod render_pacer;
mod scene;
#[cfg(target_arch = "wasm32")]
mod web;
pub use device::Renderer;
pub use scene::{Scene, ViewState};
