use crate::geometry::Result;
use std::future::Future;
use std::task::{Context, Poll, Waker};

/// Native callers run the same algorithm without yielding.
pub(crate) fn immediate<F: Future>(future: F) -> F::Output {
    let mut future = std::pin::pin!(future);
    match future
        .as_mut()
        .poll(&mut Context::from_waker(Waker::noop()))
    {
        Poll::Ready(result) => result,
        Poll::Pending => unreachable!("an immediate render cannot suspend"),
    }
}

pub(crate) struct RenderPacer {
    #[cfg(target_arch = "wasm32")]
    callback: Option<js_sys::Function>,
    #[cfg(target_arch = "wasm32")]
    deadline: f64,
    #[cfg(target_arch = "wasm32")]
    background: bool,
}

impl RenderPacer {
    pub(crate) fn immediate() -> Self {
        Self {
            #[cfg(target_arch = "wasm32")]
            callback: None,
            #[cfg(target_arch = "wasm32")]
            deadline: 0.,
            #[cfg(target_arch = "wasm32")]
            background: false,
        }
    }

    #[cfg(target_arch = "wasm32")]
    pub(crate) fn worker(callback: js_sys::Function, background: bool) -> Self {
        Self {
            callback: Some(callback),
            deadline: js_sys::Date::now() + 12.,
            background,
        }
    }

    /// Report a pacing boundary. Foreground rendering may still have one batch in flight.
    #[cfg(target_arch = "wasm32")]
    pub(crate) async fn submitted(&mut self, pressure: bool) -> Result<bool> {
        let paced = self.background || pressure;
        if paced {
            // wgpu 24's browser backend does not implement its queue callback.
            // The JS endpoint tracks completion on the actual canvas device.
            self.suspend(true).await?;
        }
        Ok(paced)
    }

    #[cfg(target_arch = "wasm32")]
    async fn suspend(&mut self, wait_for_gpu: bool) -> Result<()> {
        use wasm_bindgen::JsValue;
        if let Some(callback) = &self.callback {
            let pending = callback
                .call1(&JsValue::UNDEFINED, &JsValue::from_bool(wait_for_gpu))
                .map_err(|_| "渲染任务调度失败".to_string())?;
            let keep = wasm_bindgen_futures::JsFuture::from(js_sys::Promise::resolve(&pending))
                .await
                .map_err(|_| "渲染任务调度失败".to_string())?;
            if keep.as_bool() != Some(true) {
                return Err("渲染任务已取消".into());
            }
            self.deadline = js_sys::Date::now() + 12.;
        }
        Ok(())
    }

    #[inline]
    pub(crate) async fn tile_boundary(&mut self) -> Result<()> {
        #[cfg(target_arch = "wasm32")]
        self.suspend(false).await?;
        Ok(())
    }

    #[inline]
    pub(crate) async fn checkpoint(&mut self) -> Result<()> {
        #[cfg(target_arch = "wasm32")]
        if self.callback.is_some() && js_sys::Date::now() >= self.deadline {
            self.suspend(false).await?;
        }
        Ok(())
    }
}
