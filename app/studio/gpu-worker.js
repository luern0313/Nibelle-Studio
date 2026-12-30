"use strict";

// The client dispatches one job at a time. Cancellation messages are delivered
// while Rust yields during planning, command encoding, and background submits.
function createGpuEndpoint(send, inWindow = false) {
  let renderEngine, renderDevice, activeRequest, closed = false;
  const drawings = new Map();
  const surfaces = new Map();
  const yieldTask = () => globalThis.scheduler?.yield
    ? scheduler.yield() : new Promise(resolve => setTimeout(resolve, 0));
  // Give incoming cancellation messages priority over a background continuation.
  const yieldBackground = () => globalThis.scheduler?.postTask
    ? scheduler.postTask(() => {}, {priority:"background"})
    : new Promise(resolve => setTimeout(resolve, 0));

  function openDrawing(source, name) {
    return typeof source === "string" ? new wasm_bindgen.GpuDrawing(source)
      : wasm_bindgen.GpuDrawing.open(name, new Uint8Array(source));
  }

  function getDrawing(id) {
    const record = drawings.get(id);
    if (!record) throw Error("画稿已关闭");
    return record;
  }

  function addDrawing(spec, metadata) {
    const drawing = spec.sample
      ? getDrawing(spec.parent).drawing.sample(...spec.sample)
      : openDrawing(spec.source, spec.name);
    try {
      const result = metadata ? JSON.parse(drawing.metadata()) : undefined;
      drawings.set(spec.id, {drawing, state:null});
      return result;
    } catch (error) { drawing.free(); throw error; }
  }

  function setLayers(record, state) {
    if (record.state !== state) {
      record.drawing.set_layers(state);
      record.state = state;
    }
  }

  function getSurface(id) {
    let surface = surfaces.get(id);
    if (!surface) {
      const canvas = inWindow ? document.createElement("canvas") : new OffscreenCanvas(1, 1);
      if (!renderDevice) {
        // wgpu owns device creation. Capture its device on the private probe
        // context's first configure; older WebGPU browsers have no getConfiguration().
        const context = canvas.getContext("webgpu");
        const configure = context.configure;
        context.configure = function(config) {
          configure.call(this, config);
          delete context.configure;
          renderDevice = config.device;
          renderDevice.lost.then(info => { if (!closed) send({lost:info.message || "GPU 设备已丢失"}); });
        };
      }
      surface = {canvas, display:inWindow ? renderEngine.attach(canvas) : renderEngine.attach_offscreen(canvas)};
      surfaces.set(id, surface);
    }
    return surface;
  }

  function checkpointFor(request, {yieldCheckpoint = yieldTask, overlap = false} = {}) {
    let previous;
    return async waitForBatch => {
      if (waitForBatch) {
        const submitted = renderDevice.queue.onSubmittedWorkDone();
        if (overlap) {
          // Encode the next foreground batch while the GPU finishes this one.
          // At the next pressure boundary only the newest batch may remain in flight.
          const pending = previous;
          previous = submitted.catch(error => { request.gpuError = error; });
          await pending;
        } else await submitted;
      }
      await yieldCheckpoint();
      if (request.gpuError) throw request.gpuError;
      return !request.cancelled;
    };
  }

  async function render(record, args, request) {
    const surface = getSurface(args.surface || 0);
    const {canvas, display} = surface;
    if (canvas.width !== args.width) canvas.width = args.width;
    if (canvas.height !== args.height) canvas.height = args.height;
    let bitmap;
    try {
      const matrix = new Float64Array(args.matrix);
      const checkpoint = checkpointFor(request, {overlap:!args.background});
      if (args.index !== undefined) {
        request.tip = await renderEngine.play_frame(record.drawing, display, args.width, args.height,
          matrix, args.index, args.progress, checkpoint);
      } else {
        setLayers(record, args.state);
        await renderEngine.render(record.drawing, display, args.width, args.height,
          matrix, new Uint32Array(args.rect || []), checkpoint, args.background);
      }
      if (request.cancelled) return;
      bitmap = inWindow ? await createImageBitmap(canvas) : canvas.transferToImageBitmap();
    } finally {
      // A cancelled job can already have submitted work. Drain it before admitting
      // the next job, including when no image was presented.
      try {
        if (renderDevice) await renderDevice.queue.onSubmittedWorkDone();
        if (request.gpuError) throw request.gpuError;
      } catch (error) { bitmap?.close(); throw error; }
    }
    return bitmap;
  }

  async function execute(op, args, request) {
    switch (op) {
      case "init": {
        if (!navigator.gpu) throw Error("浏览器未向渲染线程提供 WebGPU");
        const adapter = await navigator.gpu.requestAdapter({powerPreference:"high-performance"});
        if (!adapter || adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter) throw Error("未找到硬件 WebGPU 适配器");
        const {url, base64} = args.wasm;
        const input = url ?? (Uint8Array.fromBase64
          ? Uint8Array.fromBase64(base64)
          : Uint8Array.from(atob(base64), c => c.charCodeAt(0)));
        await wasm_bindgen({module_or_path:input});
        renderEngine = await wasm_bindgen.GpuEngine.open();
        // Adapter acquisition alone does not prove that this context can present
        // and transfer WebGPU pixels. Probe the actual display path before use.
        const test = new wasm_bindgen.GpuDrawing('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
        try {
          const probe = await render({drawing:test, state:null}, {width:1,height:1,state:"{}",matrix:[1,0,0,1,0,0],background:false}, request);
          probe.close();
        } finally { test.free(); }
        // Only source drawings survive a device change.
        for (const spec of args.restore) addDrawing(spec, false);
        // The preflight adapter can differ from the device wgpu chose for the canvas.
        // Only plain data can travel back to the window.
        const info = renderDevice.adapterInfo;
        if (!info) return null;
        const {vendor, architecture, device, description, type} = info;
        return {vendor, architecture, device, description, type};
      }
      case "open": return addDrawing(args, !args.sample);
      case "dashCenters": return getDrawing(args.drawing).drawing.dash_centers(args.indices,
        checkpointFor(request, {yieldCheckpoint:yieldBackground}));
      case "release": {
        drawings.get(args.id)?.drawing.free();
        drawings.delete(args.id);
        return;
      }
      case "releaseSurface": {
        const surface = surfaces.get(args.surface);
        if (surface) {
          surface.display.free();
          surface.canvas.width = surface.canvas.height = 1;
          surfaces.delete(args.surface);
        }
        return;
      }
      case "beginPlayback":
        return getSurface(args.surface).display.begin_playback(getDrawing(args.drawing).drawing, args.state);
      case "playFrame":
      case "paint": return render(getDrawing(args.drawing), args, request);
      case "swatch": {
        const original = getDrawing(args.drawing).drawing;
        const drawing = args.address ? original.swatch(args.address) : original.swatch_resource(args.resource);
        try { return await render({drawing, state:null}, args, request); }
        finally { drawing.free(); }
      }
      case "png": {
        const record = getDrawing(args.drawing);
        setLayers(record, args.state);
        try {
          const bytes = await renderEngine.export_png(record.drawing, args.scale, checkpointFor(request));
          if (!request.cancelled) return new Blob([bytes], {type:"image/png"});
        } finally {
          // An interrupted tile may already have sent some batches to the GPU.
          if (request.cancelled) await renderDevice.queue.onSubmittedWorkDone();
        }
        return;
      }
      default: throw Error("未知绘制请求 " + op);
    }
  }

  async function receive(data) {
    if (closed) return;
    if (data.cancel !== undefined) {
      if (activeRequest?.id === data.cancel) activeRequest.cancelled = true;
      return;
    }
    const request = activeRequest = {id:data.id, cancelled:false};
    try {
      const value = await execute(data.op, data.args, request);
      if (request.cancelled) {
        if (value instanceof ImageBitmap) value.close();
        if (!closed) send({id:request.id, cancelled:true});
      } else {
        send({id:request.id, value, tip:request.tip}, value instanceof ImageBitmap ? [value] : []);
      }
    } catch (error) {
      if (!closed) send({id:request.id, cancelled:request.cancelled, error:error?.message || String(error)});
    } finally {
      activeRequest = null;
      if (closed) dispose();
    }
  }
  function dispose() {
    for (const {display} of surfaces.values()) display.free();
    for (const {drawing} of drawings.values()) drawing.free();
    surfaces.clear();
    drawings.clear();
    renderDevice?.destroy();
    renderEngine?.free();
    renderDevice = renderEngine = null;
  }
  return {receive, get device(){return renderDevice;}, close(){
    closed = true;
    if (activeRequest) activeRequest.cancelled = true;
    else dispose();
  }};
}

function startGpuWorker() {
  const endpoint = createGpuEndpoint((value, transfer) => postMessage(value, transfer || []));
  self.onmessage = ({data}) => endpoint.receive(data);
  return endpoint;
}

// A file: page cannot import worker scripts by path. Both GPU routes run
// these same self-contained functions with a fresh wasm-bindgen instance.
function gpuServiceURL(inWindow) {
  const source = [
    '"use strict";',
    `const wasm_bindgen = (${createNibelleBindings})();`,
    createGpuEndpoint.toString(),
    inWindow ? "export { createGpuEndpoint };" : `const gpuEndpoint = (${startGpuWorker})();`,
  ];
  return URL.createObjectURL(new Blob([source.join("\n")], {type:"text/javascript"}));
}
