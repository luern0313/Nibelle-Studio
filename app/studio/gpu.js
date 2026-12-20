"use strict";

const StudioGpu = (() => {
  const documents = new WeakMap(), live = new Map(), surfaces = new WeakMap();
  const ranks = {control:0, view:1, thumbnail:2, prefetch:3};
  let service, startup, enabled = false, lost = false, generation = 0, nextId = 0;
  const message = error => error?.message || String(error);
  const aborted = () => new DOMException("渲染任务已取消", "AbortError");

  // Only the active job crosses into the worker. Reordering and withdrawing the
  // remaining requests is immediate, even while an older paint is executing.
  class RenderQueue {
    constructor(worker, inWindow) {
      this.worker = worker;
      this.inWindow = inWindow;
      this.jobs = [];
      this.serial = 0;
      this.worker.onmessage = ({data}) => {
        if (data.lost) { deviceFailed(this, data.lost); return; }
        const job = this.active;
        if (!job || job.id !== data.id) { data.value?.close?.(); return; }
        this.active = null;
        if (job.settled) data.value?.close?.();
        else if (data.cancelled && job.preempted) {
          job.preempted = false;
          this.jobs.push(job);
        } else if (data.cancelled || data.error) {
          job.finish(false, data.cancelled ? aborted() : Error(data.error));
        } else job.finish(true, data.tip ? {bitmap:data.value, tip:data.tip} : data.value);
        queueMicrotask(() => this.dispatch());
      };
      this.worker.onerror = event => {
        event.preventDefault();
        deviceFailed(this, event.message || "渲染线程意外退出");
      };
      this.worker.onmessageerror = () => deviceFailed(this, "渲染线程通信失败");
    }
    request(op, args, {priority="view", signal}={}) {
      if (this.closed) return Promise.reject(Error("渲染线程已关闭"));
      if (signal?.aborted) return Promise.reject(aborted());
      return new Promise((resolve, reject) => {
        const job = {op, args, rank:ranks[priority], settled:false};
        const cancel = () => {
          if (this.active === job) this.worker.postMessage({cancel:job.id});
          else this.jobs = this.jobs.filter(j => j !== job);
          job.finish(false, aborted());
        };
        job.finish = (ok, value) => {
          if (job.settled) return;
          job.settled = true;
          signal?.removeEventListener("abort", cancel);
          if (ok) resolve(value); else reject(value);
        };
        job.cancel = cancel;
        signal?.addEventListener("abort", cancel, {once:true});
        this.jobs.push(job);
        const running = this.active;
        if (running && !running.preempted && running.rank > job.rank &&
            (running.op === "paint" || running.op === "swatch" || running.op === "dashCenters")) {
          running.preempted = true;
          this.worker.postMessage({cancel:running.id});
        }
        this.dispatch();
      });
    }
    cancelDrawing(id) {
      for (const job of [this.active,...this.jobs]) {
        if (job?.args.drawing === id && !job.settled) job.cancel();
      }
    }
    dispatch() {
      if (this.active || this.closed || !this.jobs.length) return;
      let first = 0;
      for (let i = 1; i < this.jobs.length; i++) {
        if (this.jobs[i].rank < this.jobs[first].rank) first = i;
      }
      const [job] = this.jobs.splice(first, 1);
      this.active = job;
      job.id = ++this.serial;
      try { this.worker.postMessage({id:job.id, op:job.op, args:job.args}); }
      catch (error) { this.active = null; job.finish(false, error); this.dispatch(); }
    }
    close(error) {
      if (this.closed) return;
      this.closed = true;
      this.worker.terminate();
      this.active?.finish(false, error);
      for (const job of this.jobs) job.finish(false, error);
      this.active = null;
      this.jobs.length = 0;
    }
  }

  async function wasmSource() {
    const url = new URL("wasm/nibelle_bg.wasm", document.baseURI);
    if (url.protocol !== "file:") return {url:url.href};

    // Local scripts can supply bytes even when fetch(file:) is blocked.
    const script = document.createElement("script");
    script.src = url.href + ".js";
    try {
      await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = () => reject(Error("无法读取离线引擎，请保留完整的 Studio 目录"));
        document.head.append(script);
      });
      if (!script.wasm) throw Error("离线引擎数据为空");
      return {base64:script.wasm};
    } finally {
      script.remove();
    }
  }

  async function startService(inWindow) {
    const url = gpuServiceURL(inWindow);
    try {
      if (!inWindow) return new RenderQueue(new Worker(url, {name:"Nibelle WebGPU"}), false);
      // Browsers exposing WebGPU only on Window use the same paced painter.
      // Keep speculative renders disabled on this route.
      const {createGpuEndpoint} = await import(url);
      const transport = {};
      const endpoint = createGpuEndpoint(data => queueMicrotask(() => transport.onmessage?.({data})), true);
      transport.postMessage = data => setTimeout(() => endpoint.receive(data), 0);
      transport.terminate = () => endpoint.close();
      return new RenderQueue(transport, true);
    } finally { URL.revokeObjectURL(url); }
  }

  function deviceFailed(queue, reason) {
    queue.close(Error(reason));
    if (service !== queue || lost) return;
    lost = true;
    if (enabled) window.dispatchEvent(new Event("nibelle-device-lost"));
  }
  async function choose() {
    if (enabled && !lost) return;
    if (startup) return startup;
    startup = (async () => {
      if (!navigator.gpu) throw Error("浏览器未提供 WebGPU");
      service?.close(aborted());
      const init = {wasm:await wasmSource(), restore:[...live.values()]};
      for (const inWindow of [false,true]) {
        let queue;
        try {
          queue = service = await startService(inWindow);
          lost = false;
          queue.adapterInfo = await queue.request("init", init, {priority:"control"});
          if (service !== queue || lost) throw Error("GPU 设备已丢失");
          enabled = true;
          ++generation;
          return;
        } catch (error) {
          queue?.close(error);
          if (inWindow) throw error;
        }
      }
    })().finally(() => { startup = null; });
    return startup;
  }
  function request(op, args, options) {
    if (!enabled || lost) return Promise.reject(Error("GPU 不可用，无法渲染"));
    return service.request(op, args, options);
  }
  async function open(source, name) {
    const spec = {id:++nextId, source, name};
    const metadata = await request("open", spec);
    try {
      const scene = Nibelle.model(metadata);
      documents.set(scene, spec);
      live.set(spec.id, spec);
      return scene;
    } catch (error) { releaseId(spec.id); throw error; }
  }
  function record(scene) {
    const spec = documents.get(scene);
    if (!spec) throw Error("画稿已关闭");
    return spec;
  }
  function releaseId(id) {
    live.delete(id);
    if (service && !service.closed) {
      service.cancelDrawing(id);
      service.request("release", {id}, {priority:"control"}).catch(() => {});
    }
  }
  function release(scene) {
    const spec = documents.get(scene);
    if (spec) {
      GpuCameraPreview.releaseScene(scene);
      for (const child of live.values()) if (child.parent === spec.id) releaseId(child.id);
      releaseId(spec.id);
      documents.delete(scene);
    }
  }

  function paintArgs(drawing, width, height, matrix, state, options) {
    return {drawing, width, height, matrix:[matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f],
      state, background:options?.priority === "prefetch" || options?.priority === "thumbnail"};
  }
  function renderBitmap(scene, width, height, matrix, state, options) {
    return request("paint", paintArgs(record(scene).id,width,height,matrix,state,options), options);
  }
  async function paintCanvas(drawing, canvas, matrix, state, region, options={}) {
    let surface = surfaces.get(canvas);
    if (!surface) {
      surface = {id:++nextId, retained:false};
      surfaces.set(canvas, surface);
    }
    const previous = surface.controller;
    previous?.abort();
    const controller = surface.controller = new AbortController();
    const cancelled = () => controller.abort();
    options.signal?.addEventListener("abort", cancelled, {once:true});
    if (options.signal?.aborted) cancelled();
    const args = paintArgs(drawing, canvas.width, canvas.height, matrix, state, options);
    const retain = canvas.id === "view" || !!region;
    if (retain) { args.surface = surface.id; surface.workerSurface = true; }
    const canPatch = retain && !previous && surface.retained && surface.generation === generation &&
      surface.width === args.width && surface.height === args.height;
    if (canPatch && region) args.rect = [region.x,region.y,region.w,region.h];
    surface.retained = false;
    try {
      const bitmap = await request("paint", args, {...options, signal:controller.signal});
      if (controller.signal.aborted || canvas.width !== args.width || canvas.height !== args.height) {
        bitmap.close();
        return false;
      }
      canvas.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
      Object.assign(surface, {retained:retain, generation, width:args.width, height:args.height});
      return true;
    } catch (error) {
      if (error.name === "AbortError") return false;
      throw error;
    } finally {
      if (surface.controller === controller) surface.controller = null;
      options.signal?.removeEventListener("abort", cancelled);
    }
  }
  function paint(scene, canvas, matrix, state, region=null, options={}) {
    return paintCanvas(record(scene).id,canvas,matrix,state,region,options);
  }
  // An animation owns a single worker surface. No intermediate frames enter
  // the camera cache or change the drawing's regular layer selection.
  function playback(scene, state, signal) {
    const drawing = record(scene).id, surface = ++nextId;
    const queue = service;
    const ready = request("beginPlayback", {drawing,surface,state}, {signal});
    return {
      ready,
      frame(view, index, progress, signal) {
        return queue.request("playFrame", {drawing,surface,...view,index,progress}, {signal});
      },
      dispose() {
        if (!queue.closed) queue.request("releaseSurface", {surface}, {priority:"control"}).catch(() => {});
      }
    };
  }
  function paintCoverage(scene, canvas, matrix, item, kind, options={}) {
    const state = JSON.parse(LayerStack.forScene(scene).renderState());
    state.coverage = {owner:item.address,kind};
    return paint(scene,canvas,matrix,JSON.stringify(state),null,options);
  }
  function releaseSurface(canvas) {
    const surface = surfaces.get(canvas);
    if (!surface) return;
    surface.controller?.abort();
    surfaces.delete(canvas);
    if (surface.workerSurface && service && !service.closed)
      service.request("releaseSurface", {surface:surface.id}, {priority:"control"}).catch(() => {});
  }
  function png(scene, scale, state, signal) {
    return request("png", {drawing:record(scene).id,scale,state}, {signal});
  }
  function swatch(scene, width, height, selection) {
    const args = paintArgs(record(scene).id,width,height,new DOMMatrix().scale(width/128,height/64),"{}",{priority:"thumbnail"});
    return request("swatch", {...args,...selection}, {priority:"thumbnail"});
  }
  async function sampleSheet(scene, width, height, body, textures, signal) {
    const spec = {id:++nextId,parent:record(scene).id,sample:[width,height,body,JSON.stringify(textures)]};
    try { await request("open", spec, {priority:"thumbnail",signal}); }
    catch (error) {
      // Cancellation may arrive just after the worker parsed and registered it.
      if (signal?.aborted) releaseId(spec.id);
      throw error;
    }
    if (!documents.has(scene)) { releaseId(spec.id); throw aborted(); }
    live.set(spec.id,spec);
    return {id:spec.id, free(){releaseId(spec.id);}};
  }
  function paintSample(drawing, canvas, matrix, state="{}", signal) {
    return paintCanvas(drawing.id,canvas,matrix,state,null,{priority:"thumbnail",signal});
  }
  return {open,release,releaseSurface,choose,paint,paintCoverage,renderBitmap,playback,png,sampleSheet,paintSample,message,
    dashCenters:(scene,indices,signal)=>request("dashCenters",{drawing:record(scene).id,indices},{priority:"prefetch",signal}),
    bindingPreview:(scene,address,w,h) => swatch(scene,w,h,{address}),
    resourcePreview:(scene,resource,w,h) => swatch(scene,w,h,{resource}),
    get enabled(){return enabled;}, get previewVersion(){return enabled ? generation : 0;},
    get adapterInfo(){return enabled && !lost ? service.adapterInfo : null;},
    get preference(){return "gpu";}, get lost(){return lost;},
    get prefetchEnabled(){return enabled && !lost && !service.inWindow;},
    disable(){enabled=false; ++generation;}};
})();
