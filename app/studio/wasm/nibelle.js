// Nibelle Engine v0.1.1 wasm-sha256:62f6f83a3edd249d0bf50e29864245514fa01440a18ce9552245d21f31ec2655
function createNibelleBindings() {
let wasm_bindgen;
(function() {
    const __exports = {};
    let script_src;
    if (typeof document !== 'undefined' && document.currentScript !== null) {
        script_src = new URL(document.currentScript.src, location.href).toString();
    }
    let wasm = undefined;

    let heap = new Array(128).fill(undefined);

    heap.push(undefined, null, true, false);

    function getObject(idx) { return heap[idx]; }

    let heap_next = heap.length;

    function addHeapObject(obj) {
        if (heap_next === heap.length) heap.push(heap.length + 1);
        const idx = heap_next;
        heap_next = heap[idx];

        heap[idx] = obj;
        return idx;
    }

    function isLikeNone(x) {
        return x === undefined || x === null;
    }

    function debugString(val) {
        // primitive types
        const type = typeof val;
        if (type == 'number' || type == 'boolean' || val == null) {
            return  `${val}`;
        }
        if (type == 'string') {
            return `"${val}"`;
        }
        if (type == 'symbol') {
            const description = val.description;
            if (description == null) {
                return 'Symbol';
            } else {
                return `Symbol(${description})`;
            }
        }
        if (type == 'function') {
            const name = val.name;
            if (typeof name == 'string' && name.length > 0) {
                return `Function(${name})`;
            } else {
                return 'Function';
            }
        }
        // objects
        if (Array.isArray(val)) {
            const length = val.length;
            let debug = '[';
            if (length > 0) {
                debug += debugString(val[0]);
            }
            for(let i = 1; i < length; i++) {
                debug += ', ' + debugString(val[i]);
            }
            debug += ']';
            return debug;
        }
        // Test for built-in
        const builtInMatches = /\[object ([^\]]+)\]/.exec(toString.call(val));
        let className;
        if (builtInMatches && builtInMatches.length > 1) {
            className = builtInMatches[1];
        } else {
            // Failed to match the standard '[object ClassName]'
            return toString.call(val);
        }
        if (className == 'Object') {
            // we're a user defined class or Object
            // JSON.stringify avoids problems with cycles, and is generally much
            // easier than looping through ownProperties of `val`.
            try {
                return 'Object(' + JSON.stringify(val) + ')';
            } catch (_) {
                return 'Object';
            }
        }
        // errors
        if (val instanceof Error) {
            return `${val.name}: ${val.message}\n${val.stack}`;
        }
        // TODO we could test for more things here, like `Set`s and `Map`s.
        return className;
    }

    let WASM_VECTOR_LEN = 0;

    let cachedUint8ArrayMemory0 = null;

    function getUint8ArrayMemory0() {
        if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
            cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
        }
        return cachedUint8ArrayMemory0;
    }

    const cachedTextEncoder = new TextEncoder();

    if (!('encodeInto' in cachedTextEncoder)) {
        cachedTextEncoder.encodeInto = function (arg, view) {
            const buf = cachedTextEncoder.encode(arg);
            view.set(buf);
            return {
                read: arg.length,
                written: buf.length
            };
        }
    }

    function passStringToWasm0(arg, malloc, realloc) {

        if (realloc === undefined) {
            const buf = cachedTextEncoder.encode(arg);
            const ptr = malloc(buf.length, 1) >>> 0;
            getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
            WASM_VECTOR_LEN = buf.length;
            return ptr;
        }

        let len = arg.length;
        let ptr = malloc(len, 1) >>> 0;

        const mem = getUint8ArrayMemory0();

        let offset = 0;

        for (; offset < len; offset++) {
            const code = arg.charCodeAt(offset);
            if (code > 0x7F) break;
            mem[ptr + offset] = code;
        }

        if (offset !== len) {
            if (offset !== 0) {
                arg = arg.slice(offset);
            }
            ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
            const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
            const ret = cachedTextEncoder.encodeInto(arg, view);

            offset += ret.written;
            ptr = realloc(ptr, len, offset, 1) >>> 0;
        }

        WASM_VECTOR_LEN = offset;
        return ptr;
    }

    let cachedDataViewMemory0 = null;

    function getDataViewMemory0() {
        if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
            cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
        }
        return cachedDataViewMemory0;
    }

    let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });

    cachedTextDecoder.decode();

    function decodeText(ptr, len) {
        return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
    }

    function getStringFromWasm0(ptr, len) {
        ptr = ptr >>> 0;
        return decodeText(ptr, len);
    }

    function handleError(f, args) {
        try {
            return f.apply(this, args);
        } catch (e) {
            wasm.__wbindgen_export3(addHeapObject(e));
        }
    }

    function getArrayU8FromWasm0(ptr, len) {
        ptr = ptr >>> 0;
        return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
    }

    let cachedUint32ArrayMemory0 = null;

    function getUint32ArrayMemory0() {
        if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
            cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
        }
        return cachedUint32ArrayMemory0;
    }

    function getArrayU32FromWasm0(ptr, len) {
        ptr = ptr >>> 0;
        return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
    }

    const CLOSURE_DTORS = (typeof FinalizationRegistry === 'undefined')
        ? { register: () => {}, unregister: () => {} }
        : new FinalizationRegistry(state => state.dtor(state.a, state.b));

    function makeMutClosure(arg0, arg1, dtor, f) {
        const state = { a: arg0, b: arg1, cnt: 1, dtor };
        const real = (...args) => {

            // First up with a closure we increment the internal reference
            // count. This ensures that the Rust closure environment won't
            // be deallocated while we're invoking it.
            state.cnt++;
            const a = state.a;
            state.a = 0;
            try {
                return f(a, state.b, ...args);
            } finally {
                state.a = a;
                real._wbg_cb_unref();
            }
        };
        real._wbg_cb_unref = () => {
            if (--state.cnt === 0) {
                state.dtor(state.a, state.b);
                state.a = 0;
                CLOSURE_DTORS.unregister(state);
            }
        };
        CLOSURE_DTORS.register(real, state, state);
        return real;
    }

    let cachedFloat64ArrayMemory0 = null;

    function getFloat64ArrayMemory0() {
        if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
            cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
        }
        return cachedFloat64ArrayMemory0;
    }

    function getArrayF64FromWasm0(ptr, len) {
        ptr = ptr >>> 0;
        return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
    }

    function dropObject(idx) {
        if (idx < 132) return;
        heap[idx] = heap_next;
        heap_next = idx;
    }

    function takeObject(idx) {
        const ret = getObject(idx);
        dropObject(idx);
        return ret;
    }

    function _assertClass(instance, klass) {
        if (!(instance instanceof klass)) {
            throw new Error(`expected instance of ${klass.name}`);
        }
    }

    function passArrayF64ToWasm0(arg, malloc) {
        const ptr = malloc(arg.length * 8, 8) >>> 0;
        getFloat64ArrayMemory0().set(arg, ptr / 8);
        WASM_VECTOR_LEN = arg.length;
        return ptr;
    }

    function passArray32ToWasm0(arg, malloc) {
        const ptr = malloc(arg.length * 4, 4) >>> 0;
        getUint32ArrayMemory0().set(arg, ptr / 4);
        WASM_VECTOR_LEN = arg.length;
        return ptr;
    }

    __exports.install_diagnostics = function() {
        wasm.install_diagnostics();
    };

    function passArray8ToWasm0(arg, malloc) {
        const ptr = malloc(arg.length * 1, 1) >>> 0;
        getUint8ArrayMemory0().set(arg, ptr / 1);
        WASM_VECTOR_LEN = arg.length;
        return ptr;
    }
    function __wasm_bindgen_func_elem_3801(arg0, arg1, arg2) {
        wasm.__wasm_bindgen_func_elem_3801(arg0, arg1, addHeapObject(arg2));
    }

    function __wasm_bindgen_func_elem_3865(arg0, arg1, arg2) {
        wasm.__wasm_bindgen_func_elem_3865(arg0, arg1, addHeapObject(arg2));
    }

    function __wasm_bindgen_func_elem_4851(arg0, arg1, arg2, arg3) {
        wasm.__wasm_bindgen_func_elem_4851(arg0, arg1, addHeapObject(arg2), addHeapObject(arg3));
    }

    const __wbindgen_enum_GpuAddressMode = ["clamp-to-edge", "repeat", "mirror-repeat"];

    const __wbindgen_enum_GpuBlendFactor = ["zero", "one", "src", "one-minus-src", "src-alpha", "one-minus-src-alpha", "dst", "one-minus-dst", "dst-alpha", "one-minus-dst-alpha", "src-alpha-saturated", "constant", "one-minus-constant", "src1", "one-minus-src1", "src1-alpha", "one-minus-src1-alpha"];

    const __wbindgen_enum_GpuBlendOperation = ["add", "subtract", "reverse-subtract", "min", "max"];

    const __wbindgen_enum_GpuBufferBindingType = ["uniform", "storage", "read-only-storage"];

    const __wbindgen_enum_GpuCanvasAlphaMode = ["opaque", "premultiplied"];

    const __wbindgen_enum_GpuCompareFunction = ["never", "less", "equal", "less-equal", "greater", "not-equal", "greater-equal", "always"];

    const __wbindgen_enum_GpuCullMode = ["none", "front", "back"];

    const __wbindgen_enum_GpuErrorFilter = ["validation", "out-of-memory", "internal"];

    const __wbindgen_enum_GpuFilterMode = ["nearest", "linear"];

    const __wbindgen_enum_GpuFrontFace = ["ccw", "cw"];

    const __wbindgen_enum_GpuIndexFormat = ["uint16", "uint32"];

    const __wbindgen_enum_GpuLoadOp = ["load", "clear"];

    const __wbindgen_enum_GpuMipmapFilterMode = ["nearest", "linear"];

    const __wbindgen_enum_GpuPowerPreference = ["low-power", "high-performance"];

    const __wbindgen_enum_GpuPrimitiveTopology = ["point-list", "line-list", "line-strip", "triangle-list", "triangle-strip"];

    const __wbindgen_enum_GpuSamplerBindingType = ["filtering", "non-filtering", "comparison"];

    const __wbindgen_enum_GpuStencilOperation = ["keep", "zero", "replace", "invert", "increment-clamp", "decrement-clamp", "increment-wrap", "decrement-wrap"];

    const __wbindgen_enum_GpuStorageTextureAccess = ["write-only", "read-only", "read-write"];

    const __wbindgen_enum_GpuStoreOp = ["store", "discard"];

    const __wbindgen_enum_GpuTextureAspect = ["all", "stencil-only", "depth-only"];

    const __wbindgen_enum_GpuTextureDimension = ["1d", "2d", "3d"];

    const __wbindgen_enum_GpuTextureFormat = ["r8unorm", "r8snorm", "r8uint", "r8sint", "r16uint", "r16sint", "r16float", "rg8unorm", "rg8snorm", "rg8uint", "rg8sint", "r32uint", "r32sint", "r32float", "rg16uint", "rg16sint", "rg16float", "rgba8unorm", "rgba8unorm-srgb", "rgba8snorm", "rgba8uint", "rgba8sint", "bgra8unorm", "bgra8unorm-srgb", "rgb9e5ufloat", "rgb10a2uint", "rgb10a2unorm", "rg11b10ufloat", "rg32uint", "rg32sint", "rg32float", "rgba16uint", "rgba16sint", "rgba16float", "rgba32uint", "rgba32sint", "rgba32float", "stencil8", "depth16unorm", "depth24plus", "depth24plus-stencil8", "depth32float", "depth32float-stencil8", "bc1-rgba-unorm", "bc1-rgba-unorm-srgb", "bc2-rgba-unorm", "bc2-rgba-unorm-srgb", "bc3-rgba-unorm", "bc3-rgba-unorm-srgb", "bc4-r-unorm", "bc4-r-snorm", "bc5-rg-unorm", "bc5-rg-snorm", "bc6h-rgb-ufloat", "bc6h-rgb-float", "bc7-rgba-unorm", "bc7-rgba-unorm-srgb", "etc2-rgb8unorm", "etc2-rgb8unorm-srgb", "etc2-rgb8a1unorm", "etc2-rgb8a1unorm-srgb", "etc2-rgba8unorm", "etc2-rgba8unorm-srgb", "eac-r11unorm", "eac-r11snorm", "eac-rg11unorm", "eac-rg11snorm", "astc-4x4-unorm", "astc-4x4-unorm-srgb", "astc-5x4-unorm", "astc-5x4-unorm-srgb", "astc-5x5-unorm", "astc-5x5-unorm-srgb", "astc-6x5-unorm", "astc-6x5-unorm-srgb", "astc-6x6-unorm", "astc-6x6-unorm-srgb", "astc-8x5-unorm", "astc-8x5-unorm-srgb", "astc-8x6-unorm", "astc-8x6-unorm-srgb", "astc-8x8-unorm", "astc-8x8-unorm-srgb", "astc-10x5-unorm", "astc-10x5-unorm-srgb", "astc-10x6-unorm", "astc-10x6-unorm-srgb", "astc-10x8-unorm", "astc-10x8-unorm-srgb", "astc-10x10-unorm", "astc-10x10-unorm-srgb", "astc-12x10-unorm", "astc-12x10-unorm-srgb", "astc-12x12-unorm", "astc-12x12-unorm-srgb"];

    const __wbindgen_enum_GpuTextureSampleType = ["float", "unfilterable-float", "depth", "sint", "uint"];

    const __wbindgen_enum_GpuTextureViewDimension = ["1d", "2d", "2d-array", "cube", "cube-array", "3d"];

    const __wbindgen_enum_GpuVertexFormat = ["uint8", "uint8x2", "uint8x4", "sint8", "sint8x2", "sint8x4", "unorm8", "unorm8x2", "unorm8x4", "snorm8", "snorm8x2", "snorm8x4", "uint16", "uint16x2", "uint16x4", "sint16", "sint16x2", "sint16x4", "unorm16", "unorm16x2", "unorm16x4", "snorm16", "snorm16x2", "snorm16x4", "float16", "float16x2", "float16x4", "float32", "float32x2", "float32x3", "float32x4", "uint32", "uint32x2", "uint32x3", "uint32x4", "sint32", "sint32x2", "sint32x3", "sint32x4", "unorm10-10-10-2", "unorm8x4-bgra"];

    const __wbindgen_enum_GpuVertexStepMode = ["vertex", "instance"];

    const GpuDisplayFinalization = (typeof FinalizationRegistry === 'undefined')
        ? { register: () => {}, unregister: () => {} }
        : new FinalizationRegistry(ptr => wasm.__wbg_gpudisplay_free(ptr >>> 0, 1));

    class GpuDisplay {

        static __wrap(ptr) {
            ptr = ptr >>> 0;
            const obj = Object.create(GpuDisplay.prototype);
            obj.__wbg_ptr = ptr;
            GpuDisplayFinalization.register(obj, obj.__wbg_ptr, obj);
            return obj;
        }

        __destroy_into_raw() {
            const ptr = this.__wbg_ptr;
            this.__wbg_ptr = 0;
            GpuDisplayFinalization.unregister(this);
            return ptr;
        }

        free() {
            const ptr = this.__destroy_into_raw();
            wasm.__wbg_gpudisplay_free(ptr, 0);
        }
        /**
         * @param {GpuDrawing} drawing
         * @param {string} state
         * @returns {Float64Array}
         */
        begin_playback(drawing, state) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                _assertClass(drawing, GpuDrawing);
                const ptr0 = passStringToWasm0(state, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len0 = WASM_VECTOR_LEN;
                wasm.gpudisplay_begin_playback(retptr, this.__wbg_ptr, drawing.__wbg_ptr, ptr0, len0);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
                if (r3) {
                    throw takeObject(r2);
                }
                var v2 = getArrayF64FromWasm0(r0, r1).slice();
                wasm.__wbindgen_export4(r0, r1 * 8, 8);
                return v2;
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
    }
    if (Symbol.dispose) GpuDisplay.prototype[Symbol.dispose] = GpuDisplay.prototype.free;

    __exports.GpuDisplay = GpuDisplay;

    const GpuDrawingFinalization = (typeof FinalizationRegistry === 'undefined')
        ? { register: () => {}, unregister: () => {} }
        : new FinalizationRegistry(ptr => wasm.__wbg_gpudrawing_free(ptr >>> 0, 1));

    class GpuDrawing {

        static __wrap(ptr) {
            ptr = ptr >>> 0;
            const obj = Object.create(GpuDrawing.prototype);
            obj.__wbg_ptr = ptr;
            GpuDrawingFinalization.register(obj, obj.__wbg_ptr, obj);
            return obj;
        }

        __destroy_into_raw() {
            const ptr = this.__wbg_ptr;
            this.__wbg_ptr = 0;
            GpuDrawingFinalization.unregister(this);
            return ptr;
        }

        free() {
            const ptr = this.__destroy_into_raw();
            wasm.__wbg_gpudrawing_free(ptr, 0);
        }
        /**
         * Expand only the strokes requested by the selection tool. Indices refer
         * to the same immutable node table as metadata(), including after a reorder.
         * @param {Uint32Array} indices
         * @param {Function} checkpoint
         * @returns {Promise<Array<any>>}
         */
        dash_centers(indices, checkpoint) {
            const ptr0 = passArray32ToWasm0(indices, wasm.__wbindgen_export);
            const len0 = WASM_VECTOR_LEN;
            const ret = wasm.gpudrawing_dash_centers(this.__wbg_ptr, ptr0, len0, addHeapObject(checkpoint));
            return takeObject(ret);
        }
        /**
         * @param {string} json
         */
        set_layers(json) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                const ptr0 = passStringToWasm0(json, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len0 = WASM_VECTOR_LEN;
                wasm.gpudrawing_set_layers(retptr, this.__wbg_ptr, ptr0, len0);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                if (r1) {
                    throw takeObject(r0);
                }
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * The standard swatch of one texture, material or effect resource, used or not.
         * @param {string} id
         * @returns {GpuDrawing}
         */
        swatch_resource(id) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                const ptr0 = passStringToWasm0(id, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len0 = WASM_VECTOR_LEN;
                wasm.gpudrawing_swatch_resource(retptr, this.__wbg_ptr, ptr0, len0);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                if (r2) {
                    throw takeObject(r1);
                }
                return GpuDrawing.__wrap(r0);
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * @param {string} source
         */
        constructor(source) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                const ptr0 = passStringToWasm0(source, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len0 = WASM_VECTOR_LEN;
                wasm.gpudrawing_new(retptr, ptr0, len0);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                if (r2) {
                    throw takeObject(r1);
                }
                this.__wbg_ptr = r0 >>> 0;
                GpuDrawingFinalization.register(this, this.__wbg_ptr, this);
                return this;
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * @param {string} name
         * @param {Uint8Array} bytes
         * @returns {GpuDrawing}
         */
        static open(name, bytes) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                const ptr0 = passStringToWasm0(name, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len0 = WASM_VECTOR_LEN;
                const ptr1 = passArray8ToWasm0(bytes, wasm.__wbindgen_export);
                const len1 = WASM_VECTOR_LEN;
                wasm.gpudrawing_open(retptr, ptr0, len0, ptr1, len1);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                if (r2) {
                    throw takeObject(r1);
                }
                return GpuDrawing.__wrap(r0);
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * A brush sample sheet. The caller writes the `body` of a `width` × `height`
         * sheet in the paint namespace. Each brush texture named in `textures`, a JSON
         * array of resource IDs, is copied verbatim from this artwork with every module,
         * program and layout and its own assets, as the CLI swatch does, and the sheet
         * reads this package's files.
         * @param {number} width
         * @param {number} height
         * @param {string} body
         * @param {string} textures
         * @returns {GpuDrawing}
         */
        sample(width, height, body, textures) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                const ptr0 = passStringToWasm0(body, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len0 = WASM_VECTOR_LEN;
                const ptr1 = passStringToWasm0(textures, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len1 = WASM_VECTOR_LEN;
                wasm.gpudrawing_sample(retptr, this.__wbg_ptr, width, height, ptr0, len0, ptr1, len1);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                if (r2) {
                    throw takeObject(r1);
                }
                return GpuDrawing.__wrap(r0);
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * @param {string} address
         * @returns {GpuDrawing}
         */
        swatch(address) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                const ptr0 = passStringToWasm0(address, wasm.__wbindgen_export, wasm.__wbindgen_export2);
                const len0 = WASM_VECTOR_LEN;
                wasm.gpudrawing_swatch(retptr, this.__wbg_ptr, ptr0, len0);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                if (r2) {
                    throw takeObject(r1);
                }
                return GpuDrawing.__wrap(r0);
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * @returns {string}
         */
        metadata() {
            let deferred2_0;
            let deferred2_1;
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                wasm.gpudrawing_metadata(retptr, this.__wbg_ptr);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
                var ptr1 = r0;
                var len1 = r1;
                if (r3) {
                    ptr1 = 0; len1 = 0;
                    throw takeObject(r2);
                }
                deferred2_0 = ptr1;
                deferred2_1 = len1;
                return getStringFromWasm0(ptr1, len1);
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
                wasm.__wbindgen_export4(deferred2_0, deferred2_1, 1);
            }
        }
    }
    if (Symbol.dispose) GpuDrawing.prototype[Symbol.dispose] = GpuDrawing.prototype.free;

    __exports.GpuDrawing = GpuDrawing;

    const GpuEngineFinalization = (typeof FinalizationRegistry === 'undefined')
        ? { register: () => {}, unregister: () => {} }
        : new FinalizationRegistry(ptr => wasm.__wbg_gpuengine_free(ptr >>> 0, 1));

    class GpuEngine {

        static __wrap(ptr) {
            ptr = ptr >>> 0;
            const obj = Object.create(GpuEngine.prototype);
            obj.__wbg_ptr = ptr;
            GpuEngineFinalization.register(obj, obj.__wbg_ptr, obj);
            return obj;
        }

        __destroy_into_raw() {
            const ptr = this.__wbg_ptr;
            this.__wbg_ptr = 0;
            GpuEngineFinalization.unregister(this);
            return ptr;
        }

        free() {
            const ptr = this.__destroy_into_raw();
            wasm.__wbg_gpuengine_free(ptr, 0);
        }
        /**
         * @returns {Promise<GpuEngine>}
         */
        static open() {
            const ret = wasm.gpuengine_open();
            return takeObject(ret);
        }
        /**
         * The worker owns every borrowed object until this promise settles.
         * @param {GpuDrawing} drawing
         * @param {GpuDisplay} display
         * @param {number} width
         * @param {number} height
         * @param {Float64Array} matrix
         * @param {Uint32Array} rect
         * @param {Function} checkpoint
         * @param {boolean} background
         * @returns {Promise<void>}
         */
        render(drawing, display, width, height, matrix, rect, checkpoint, background) {
            _assertClass(drawing, GpuDrawing);
            _assertClass(display, GpuDisplay);
            const ptr0 = passArrayF64ToWasm0(matrix, wasm.__wbindgen_export);
            const len0 = WASM_VECTOR_LEN;
            const ptr1 = passArray32ToWasm0(rect, wasm.__wbindgen_export);
            const len1 = WASM_VECTOR_LEN;
            const ret = wasm.gpuengine_render(this.__wbg_ptr, drawing.__wbg_ptr, display.__wbg_ptr, width, height, ptr0, len0, ptr1, len1, addHeapObject(checkpoint), background);
            return takeObject(ret);
        }
        /**
         * @param {GpuDrawing} drawing
         * @param {number} scale
         * @param {Function | null} [checkpoint]
         * @returns {Promise<Uint8Array>}
         */
        export_png(drawing, scale, checkpoint) {
            _assertClass(drawing, GpuDrawing);
            const ret = wasm.gpuengine_export_png(this.__wbg_ptr, drawing.__wbg_ptr, scale, isLikeNone(checkpoint) ? 0 : addHeapObject(checkpoint));
            return takeObject(ret);
        }
        /**
         * @param {GpuDrawing} drawing
         * @param {GpuDisplay} display
         * @param {number} width
         * @param {number} height
         * @param {Float64Array} matrix
         * @param {number} index
         * @param {number} progress
         * @param {Function} checkpoint
         * @returns {Promise<Float64Array>}
         */
        play_frame(drawing, display, width, height, matrix, index, progress, checkpoint) {
            _assertClass(drawing, GpuDrawing);
            _assertClass(display, GpuDisplay);
            const ptr0 = passArrayF64ToWasm0(matrix, wasm.__wbindgen_export);
            const len0 = WASM_VECTOR_LEN;
            const ret = wasm.gpuengine_play_frame(this.__wbg_ptr, drawing.__wbg_ptr, display.__wbg_ptr, width, height, ptr0, len0, index, progress, addHeapObject(checkpoint));
            return takeObject(ret);
        }
        /**
         * @param {OffscreenCanvas} canvas
         * @returns {GpuDisplay}
         */
        attach_offscreen(canvas) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                wasm.gpuengine_attach_offscreen(retptr, this.__wbg_ptr, addHeapObject(canvas));
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                if (r2) {
                    throw takeObject(r1);
                }
                return GpuDisplay.__wrap(r0);
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * @param {HTMLCanvasElement} canvas
         * @returns {GpuDisplay}
         */
        attach(canvas) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                wasm.gpuengine_attach(retptr, this.__wbg_ptr, addHeapObject(canvas));
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
                if (r2) {
                    throw takeObject(r1);
                }
                return GpuDisplay.__wrap(r0);
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * @returns {boolean}
         */
        is_lost() {
            const ret = wasm.gpuengine_is_lost(this.__wbg_ptr);
            return ret !== 0;
        }
        /**
         * @param {GpuDrawing} drawing
         * @param {GpuDisplay} display
         * @param {Uint32Array} rect
         * @param {Float64Array} matrix
         */
        patch(drawing, display, rect, matrix) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                _assertClass(drawing, GpuDrawing);
                _assertClass(display, GpuDisplay);
                const ptr0 = passArray32ToWasm0(rect, wasm.__wbindgen_export);
                const len0 = WASM_VECTOR_LEN;
                const ptr1 = passArrayF64ToWasm0(matrix, wasm.__wbindgen_export);
                const len1 = WASM_VECTOR_LEN;
                wasm.gpuengine_patch(retptr, this.__wbg_ptr, drawing.__wbg_ptr, display.__wbg_ptr, ptr0, len0, ptr1, len1);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                if (r1) {
                    throw takeObject(r0);
                }
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
        /**
         * @param {GpuDrawing} drawing
         * @param {GpuDisplay} display
         * @param {number} width
         * @param {number} height
         * @param {Float64Array} matrix
         */
        present(drawing, display, width, height, matrix) {
            try {
                const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
                _assertClass(drawing, GpuDrawing);
                _assertClass(display, GpuDisplay);
                const ptr0 = passArrayF64ToWasm0(matrix, wasm.__wbindgen_export);
                const len0 = WASM_VECTOR_LEN;
                wasm.gpuengine_present(retptr, this.__wbg_ptr, drawing.__wbg_ptr, display.__wbg_ptr, width, height, ptr0, len0);
                var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
                var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
                if (r1) {
                    throw takeObject(r0);
                }
            } finally {
                wasm.__wbindgen_add_to_stack_pointer(16);
            }
        }
    }
    if (Symbol.dispose) GpuEngine.prototype[Symbol.dispose] = GpuEngine.prototype.free;

    __exports.GpuEngine = GpuEngine;

    const EXPECTED_RESPONSE_TYPES = new Set(['basic', 'cors', 'default']);

    async function __wbg_load(module, imports) {
        if (typeof Response === 'function' && module instanceof Response) {
            if (typeof WebAssembly.instantiateStreaming === 'function') {
                try {
                    return await WebAssembly.instantiateStreaming(module, imports);

                } catch (e) {
                    const validResponse = module.ok && EXPECTED_RESPONSE_TYPES.has(module.type);

                    if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                        console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                    } else {
                        throw e;
                    }
                }
            }

            const bytes = await module.arrayBuffer();
            return await WebAssembly.instantiate(bytes, imports);

        } else {
            const instance = await WebAssembly.instantiate(module, imports);

            if (instance instanceof WebAssembly.Instance) {
                return { instance, module };

            } else {
                return instance;
            }
        }
    }

    function __wbg_get_imports() {
        const imports = {};
        imports.wbg = {};
        imports.wbg.__wbg_Window_2b9b35492d4b2d63 = function(arg0) {
            const ret = getObject(arg0).Window;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_WorkerGlobalScope_b4fb13f0ba6527ab = function(arg0) {
            const ret = getObject(arg0).WorkerGlobalScope;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg___wbindgen_boolean_get_6d5a1ee65bab5f68 = function(arg0) {
            const v = getObject(arg0);
            const ret = typeof(v) === 'boolean' ? v : undefined;
            return isLikeNone(ret) ? 0xFFFFFF : ret ? 1 : 0;
        };
        imports.wbg.__wbg___wbindgen_debug_string_df47ffb5e35e6763 = function(arg0, arg1) {
            const ret = debugString(getObject(arg1));
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        };
        imports.wbg.__wbg___wbindgen_is_function_ee8a6c5833c90377 = function(arg0) {
            const ret = typeof(getObject(arg0)) === 'function';
            return ret;
        };
        imports.wbg.__wbg___wbindgen_is_null_5e69f72e906cc57c = function(arg0) {
            const ret = getObject(arg0) === null;
            return ret;
        };
        imports.wbg.__wbg___wbindgen_is_object_c818261d21f283a4 = function(arg0) {
            const val = getObject(arg0);
            const ret = typeof(val) === 'object' && val !== null;
            return ret;
        };
        imports.wbg.__wbg___wbindgen_is_undefined_2d472862bd29a478 = function(arg0) {
            const ret = getObject(arg0) === undefined;
            return ret;
        };
        imports.wbg.__wbg___wbindgen_throw_b855445ff6a94295 = function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        };
        imports.wbg.__wbg__wbg_cb_unref_2454a539ea5790d9 = function(arg0) {
            getObject(arg0)._wbg_cb_unref();
        };
        imports.wbg.__wbg_beginComputePass_2061bb5db1032a35 = function(arg0, arg1) {
            const ret = getObject(arg0).beginComputePass(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_beginRenderPass_f36cfdd5825e0c2e = function() { return handleError(function (arg0, arg1) {
            const ret = getObject(arg0).beginRenderPass(getObject(arg1));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_call_525440f72fbfc0ea = function() { return handleError(function (arg0, arg1, arg2) {
            const ret = getObject(arg0).call(getObject(arg1), getObject(arg2));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_call_e762c39fa8ea36bf = function() { return handleError(function (arg0, arg1) {
            const ret = getObject(arg0).call(getObject(arg1));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_configure_ad5aa321838c8e3b = function() { return handleError(function (arg0, arg1) {
            getObject(arg0).configure(getObject(arg1));
        }, arguments) };
        imports.wbg.__wbg_copyTextureToBuffer_beaf38ed0c92f265 = function() { return handleError(function (arg0, arg1, arg2, arg3) {
            getObject(arg0).copyTextureToBuffer(getObject(arg1), getObject(arg2), getObject(arg3));
        }, arguments) };
        imports.wbg.__wbg_copyTextureToTexture_d61a384c5788aaa1 = function() { return handleError(function (arg0, arg1, arg2, arg3) {
            getObject(arg0).copyTextureToTexture(getObject(arg1), getObject(arg2), getObject(arg3));
        }, arguments) };
        imports.wbg.__wbg_createBindGroupLayout_b87a1f26ed22bd5d = function() { return handleError(function (arg0, arg1) {
            const ret = getObject(arg0).createBindGroupLayout(getObject(arg1));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_createBindGroup_dfdadbbcf4dcae54 = function(arg0, arg1) {
            const ret = getObject(arg0).createBindGroup(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_createBuffer_fb1752eab5cb2a7f = function() { return handleError(function (arg0, arg1) {
            const ret = getObject(arg0).createBuffer(getObject(arg1));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_createCommandEncoder_92b1c283a0372974 = function(arg0, arg1) {
            const ret = getObject(arg0).createCommandEncoder(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_createComputePipeline_4cdc84e4d346bd71 = function(arg0, arg1) {
            const ret = getObject(arg0).createComputePipeline(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_createPipelineLayout_c97169a1a177450e = function(arg0, arg1) {
            const ret = getObject(arg0).createPipelineLayout(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_createRenderPipeline_ab453ccc40539bc0 = function() { return handleError(function (arg0, arg1) {
            const ret = getObject(arg0).createRenderPipeline(getObject(arg1));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_createSampler_fdf4c92b3a0a4810 = function(arg0, arg1) {
            const ret = getObject(arg0).createSampler(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_createShaderModule_159013272c1b4c4c = function(arg0, arg1) {
            const ret = getObject(arg0).createShaderModule(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_createTexture_092a9cf5106b1805 = function() { return handleError(function (arg0, arg1) {
            const ret = getObject(arg0).createTexture(getObject(arg1));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_createView_e743725c577bafe5 = function() { return handleError(function (arg0, arg1) {
            const ret = getObject(arg0).createView(getObject(arg1));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_destroy_4e9c163680c95621 = function(arg0) {
            getObject(arg0).destroy();
        };
        imports.wbg.__wbg_destroy_78bf61d3f1c312d2 = function(arg0) {
            getObject(arg0).destroy();
        };
        imports.wbg.__wbg_dispatchWorkgroups_89c6778d0518442a = function(arg0, arg1, arg2, arg3) {
            getObject(arg0).dispatchWorkgroups(arg1 >>> 0, arg2 >>> 0, arg3 >>> 0);
        };
        imports.wbg.__wbg_document_725ae06eb442a6db = function(arg0) {
            const ret = getObject(arg0).document;
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        };
        imports.wbg.__wbg_draw_e8c430e7254c6215 = function(arg0, arg1, arg2, arg3, arg4) {
            getObject(arg0).draw(arg1 >>> 0, arg2 >>> 0, arg3 >>> 0, arg4 >>> 0);
        };
        imports.wbg.__wbg_end_56b2d6d0610f9131 = function(arg0) {
            getObject(arg0).end();
        };
        imports.wbg.__wbg_end_7ad26f2083234d67 = function(arg0) {
            getObject(arg0).end();
        };
        imports.wbg.__wbg_error_142536f834546311 = function(arg0) {
            const ret = getObject(arg0).error;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_error_a7f8fbb0523dae15 = function(arg0) {
            console.error(getObject(arg0));
        };
        imports.wbg.__wbg_finish_ac8e8f8408208d93 = function(arg0) {
            const ret = getObject(arg0).finish();
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_finish_b79779da004ef346 = function(arg0, arg1) {
            const ret = getObject(arg0).finish(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_getBindGroupLayout_1e02e44b8e57d99f = function(arg0, arg1) {
            const ret = getObject(arg0).getBindGroupLayout(arg1 >>> 0);
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_getContext_0b80ccb9547db509 = function() { return handleError(function (arg0, arg1, arg2) {
            const ret = getObject(arg0).getContext(getStringFromWasm0(arg1, arg2));
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_getContext_d1c8d1b1701886ce = function() { return handleError(function (arg0, arg1, arg2) {
            const ret = getObject(arg0).getContext(getStringFromWasm0(arg1, arg2));
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_getCurrentTexture_3c8710ca6e0019fc = function() { return handleError(function (arg0) {
            const ret = getObject(arg0).getCurrentTexture();
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_getMappedRange_86d4a434bceeb7fc = function() { return handleError(function (arg0, arg1, arg2) {
            const ret = getObject(arg0).getMappedRange(arg1, arg2);
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_getPreferredCanvasFormat_0988752050c788b0 = function(arg0) {
            const ret = getObject(arg0).getPreferredCanvasFormat();
            return (__wbindgen_enum_GpuTextureFormat.indexOf(ret) + 1 || 96) - 1;
        };
        imports.wbg.__wbg_get_3069852592aa5a9c = function(arg0, arg1) {
            const ret = getObject(arg0)[arg1 >>> 0];
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        };
        imports.wbg.__wbg_gpu_051bdce6489ddf6a = function(arg0) {
            const ret = getObject(arg0).gpu;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_gpuengine_new = function(arg0) {
            const ret = GpuEngine.__wrap(arg0);
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_instanceof_GpuAdapter_aff4b0f95a6c1c3e = function(arg0) {
            let result;
            try {
                result = getObject(arg0) instanceof GPUAdapter;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        };
        imports.wbg.__wbg_instanceof_GpuCanvasContext_dc8dc7061b962990 = function(arg0) {
            let result;
            try {
                result = getObject(arg0) instanceof GPUCanvasContext;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        };
        imports.wbg.__wbg_instanceof_GpuOutOfMemoryError_c9077369f40e8df6 = function(arg0) {
            let result;
            try {
                result = getObject(arg0) instanceof GPUOutOfMemoryError;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        };
        imports.wbg.__wbg_instanceof_GpuValidationError_6f92e479d86616a6 = function(arg0) {
            let result;
            try {
                result = getObject(arg0) instanceof GPUValidationError;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        };
        imports.wbg.__wbg_instanceof_Object_10bb762262230c68 = function(arg0) {
            let result;
            try {
                result = getObject(arg0) instanceof Object;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        };
        imports.wbg.__wbg_instanceof_Window_4846dbb3de56c84c = function(arg0) {
            let result;
            try {
                result = getObject(arg0) instanceof Window;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        };
        imports.wbg.__wbg_label_c3a930571192f18e = function(arg0, arg1) {
            const ret = getObject(arg1).label;
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        };
        imports.wbg.__wbg_length_69bca3cb64fc8748 = function(arg0) {
            const ret = getObject(arg0).length;
            return ret;
        };
        imports.wbg.__wbg_limits_12dd06e895d48466 = function(arg0) {
            const ret = getObject(arg0).limits;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_limits_4c117fe92a378b1a = function(arg0) {
            const ret = getObject(arg0).limits;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_mapAsync_0d9cf9d11808b275 = function(arg0, arg1, arg2, arg3) {
            const ret = getObject(arg0).mapAsync(arg1 >>> 0, arg2, arg3);
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_maxBindGroups_060f2b40f8a292b1 = function(arg0) {
            const ret = getObject(arg0).maxBindGroups;
            return ret;
        };
        imports.wbg.__wbg_maxBindingsPerBindGroup_3e4b03bbed2da128 = function(arg0) {
            const ret = getObject(arg0).maxBindingsPerBindGroup;
            return ret;
        };
        imports.wbg.__wbg_maxBufferSize_deda0fa7852420cb = function(arg0) {
            const ret = getObject(arg0).maxBufferSize;
            return ret;
        };
        imports.wbg.__wbg_maxColorAttachmentBytesPerSample_4a4a0e04d76eaf2a = function(arg0) {
            const ret = getObject(arg0).maxColorAttachmentBytesPerSample;
            return ret;
        };
        imports.wbg.__wbg_maxColorAttachments_db4883eeb9e8aeae = function(arg0) {
            const ret = getObject(arg0).maxColorAttachments;
            return ret;
        };
        imports.wbg.__wbg_maxComputeInvocationsPerWorkgroup_d050c461ebc92998 = function(arg0) {
            const ret = getObject(arg0).maxComputeInvocationsPerWorkgroup;
            return ret;
        };
        imports.wbg.__wbg_maxComputeWorkgroupSizeX_48153a1b779879ad = function(arg0) {
            const ret = getObject(arg0).maxComputeWorkgroupSizeX;
            return ret;
        };
        imports.wbg.__wbg_maxComputeWorkgroupSizeY_7f73d3d16fdea180 = function(arg0) {
            const ret = getObject(arg0).maxComputeWorkgroupSizeY;
            return ret;
        };
        imports.wbg.__wbg_maxComputeWorkgroupSizeZ_9fcad0f0dfcffb05 = function(arg0) {
            const ret = getObject(arg0).maxComputeWorkgroupSizeZ;
            return ret;
        };
        imports.wbg.__wbg_maxComputeWorkgroupStorageSize_9fe29e00c7d166a6 = function(arg0) {
            const ret = getObject(arg0).maxComputeWorkgroupStorageSize;
            return ret;
        };
        imports.wbg.__wbg_maxComputeWorkgroupsPerDimension_f8321761bc8e8feb = function(arg0) {
            const ret = getObject(arg0).maxComputeWorkgroupsPerDimension;
            return ret;
        };
        imports.wbg.__wbg_maxDynamicStorageBuffersPerPipelineLayout_55e1416c376721db = function(arg0) {
            const ret = getObject(arg0).maxDynamicStorageBuffersPerPipelineLayout;
            return ret;
        };
        imports.wbg.__wbg_maxDynamicUniformBuffersPerPipelineLayout_17ff0903196c41a7 = function(arg0) {
            const ret = getObject(arg0).maxDynamicUniformBuffersPerPipelineLayout;
            return ret;
        };
        imports.wbg.__wbg_maxSampledTexturesPerShaderStage_59e5fc159e536f0d = function(arg0) {
            const ret = getObject(arg0).maxSampledTexturesPerShaderStage;
            return ret;
        };
        imports.wbg.__wbg_maxSamplersPerShaderStage_84f119909016576b = function(arg0) {
            const ret = getObject(arg0).maxSamplersPerShaderStage;
            return ret;
        };
        imports.wbg.__wbg_maxStorageBufferBindingSize_f9c3b3d285375ee0 = function(arg0) {
            const ret = getObject(arg0).maxStorageBufferBindingSize;
            return ret;
        };
        imports.wbg.__wbg_maxStorageBuffersPerShaderStage_f84b702138ac86a4 = function(arg0) {
            const ret = getObject(arg0).maxStorageBuffersPerShaderStage;
            return ret;
        };
        imports.wbg.__wbg_maxStorageTexturesPerShaderStage_226be46cbf594437 = function(arg0) {
            const ret = getObject(arg0).maxStorageTexturesPerShaderStage;
            return ret;
        };
        imports.wbg.__wbg_maxTextureArrayLayers_a8bf77269db7b94e = function(arg0) {
            const ret = getObject(arg0).maxTextureArrayLayers;
            return ret;
        };
        imports.wbg.__wbg_maxTextureDimension1D_8e69ba5596959195 = function(arg0) {
            const ret = getObject(arg0).maxTextureDimension1D;
            return ret;
        };
        imports.wbg.__wbg_maxTextureDimension2D_5a7a17047785cba5 = function(arg0) {
            const ret = getObject(arg0).maxTextureDimension2D;
            return ret;
        };
        imports.wbg.__wbg_maxTextureDimension3D_1ea793f1095d392a = function(arg0) {
            const ret = getObject(arg0).maxTextureDimension3D;
            return ret;
        };
        imports.wbg.__wbg_maxUniformBufferBindingSize_4b41f90d6914a995 = function(arg0) {
            const ret = getObject(arg0).maxUniformBufferBindingSize;
            return ret;
        };
        imports.wbg.__wbg_maxUniformBuffersPerShaderStage_c5db04bf022a0c83 = function(arg0) {
            const ret = getObject(arg0).maxUniformBuffersPerShaderStage;
            return ret;
        };
        imports.wbg.__wbg_maxVertexAttributes_e94e6c887b993b6c = function(arg0) {
            const ret = getObject(arg0).maxVertexAttributes;
            return ret;
        };
        imports.wbg.__wbg_maxVertexBufferArrayStride_92c15a2c2f0faf82 = function(arg0) {
            const ret = getObject(arg0).maxVertexBufferArrayStride;
            return ret;
        };
        imports.wbg.__wbg_maxVertexBuffers_db05674c76ef98c9 = function(arg0) {
            const ret = getObject(arg0).maxVertexBuffers;
            return ret;
        };
        imports.wbg.__wbg_message_bb4702d5b877f6db = function(arg0, arg1) {
            const ret = getObject(arg1).message;
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        };
        imports.wbg.__wbg_minStorageBufferOffsetAlignment_2c9fb697a4aedb8b = function(arg0) {
            const ret = getObject(arg0).minStorageBufferOffsetAlignment;
            return ret;
        };
        imports.wbg.__wbg_minUniformBufferOffsetAlignment_6357875312bfd2f0 = function(arg0) {
            const ret = getObject(arg0).minUniformBufferOffsetAlignment;
            return ret;
        };
        imports.wbg.__wbg_navigator_971384882e8ea23a = function(arg0) {
            const ret = getObject(arg0).navigator;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_navigator_ae06f1666ea7c968 = function(arg0) {
            const ret = getObject(arg0).navigator;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_new_1acc0b6eea89d040 = function() {
            const ret = new Object();
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_new_3c3d849046688a66 = function(arg0, arg1) {
            try {
                var state0 = {a: arg0, b: arg1};
                var cb0 = (arg0, arg1) => {
                    const a = state0.a;
                    state0.a = 0;
                    try {
                        return __wasm_bindgen_func_elem_4851(a, state0.b, arg0, arg1);
                    } finally {
                        state0.a = a;
                    }
                };
                const ret = new Promise(cb0);
                return addHeapObject(ret);
            } finally {
                state0.a = state0.b = 0;
            }
        };
        imports.wbg.__wbg_new_e17d9f43105b08be = function() {
            const ret = new Array();
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_new_no_args_ee98eee5275000a4 = function(arg0, arg1) {
            const ret = new Function(getStringFromWasm0(arg0, arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_new_with_byte_offset_and_length_46e3e6a5e9f9e89b = function(arg0, arg1, arg2) {
            const ret = new Uint8Array(getObject(arg0), arg1 >>> 0, arg2 >>> 0);
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_now_793306c526e2e3b6 = function() {
            const ret = Date.now();
            return ret;
        };
        imports.wbg.__wbg_popErrorScope_84f82ae47ac5821d = function(arg0) {
            const ret = getObject(arg0).popErrorScope();
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_prototypesetcall_2a6620b6922694b2 = function(arg0, arg1, arg2) {
            Uint8Array.prototype.set.call(getArrayU8FromWasm0(arg0, arg1), getObject(arg2));
        };
        imports.wbg.__wbg_pushErrorScope_362761ef41b4d8f9 = function(arg0, arg1) {
            getObject(arg0).pushErrorScope(__wbindgen_enum_GpuErrorFilter[arg1]);
        };
        imports.wbg.__wbg_push_df81a39d04db858c = function(arg0, arg1) {
            const ret = getObject(arg0).push(getObject(arg1));
            return ret;
        };
        imports.wbg.__wbg_querySelectorAll_e1a6c50956fdb6a2 = function() { return handleError(function (arg0, arg1, arg2) {
            const ret = getObject(arg0).querySelectorAll(getStringFromWasm0(arg1, arg2));
            return addHeapObject(ret);
        }, arguments) };
        imports.wbg.__wbg_queueMicrotask_34d692c25c47d05b = function(arg0) {
            const ret = getObject(arg0).queueMicrotask;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_queueMicrotask_9d76cacb20c84d58 = function(arg0) {
            queueMicrotask(getObject(arg0));
        };
        imports.wbg.__wbg_queue_1f589e8194b004a6 = function(arg0) {
            const ret = getObject(arg0).queue;
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_requestAdapter_51be7e8ee7d08b87 = function(arg0, arg1) {
            const ret = getObject(arg0).requestAdapter(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_requestDevice_338f0085866d40a2 = function(arg0, arg1) {
            const ret = getObject(arg0).requestDevice(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_resolve_caf97c30b83f7053 = function(arg0) {
            const ret = Promise.resolve(getObject(arg0));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_setBindGroup_306b5f43159153da = function() { return handleError(function (arg0, arg1, arg2, arg3, arg4, arg5, arg6) {
            getObject(arg0).setBindGroup(arg1 >>> 0, getObject(arg2), getArrayU32FromWasm0(arg3, arg4), arg5, arg6 >>> 0);
        }, arguments) };
        imports.wbg.__wbg_setBindGroup_43392eaf8ea524fa = function() { return handleError(function (arg0, arg1, arg2, arg3, arg4, arg5, arg6) {
            getObject(arg0).setBindGroup(arg1 >>> 0, getObject(arg2), getArrayU32FromWasm0(arg3, arg4), arg5, arg6 >>> 0);
        }, arguments) };
        imports.wbg.__wbg_setBindGroup_b90f6f79c7be4f96 = function(arg0, arg1, arg2) {
            getObject(arg0).setBindGroup(arg1 >>> 0, getObject(arg2));
        };
        imports.wbg.__wbg_setBindGroup_d3cd0c65d5718e66 = function(arg0, arg1, arg2) {
            getObject(arg0).setBindGroup(arg1 >>> 0, getObject(arg2));
        };
        imports.wbg.__wbg_setPipeline_e7c896fa93c7f292 = function(arg0, arg1) {
            getObject(arg0).setPipeline(getObject(arg1));
        };
        imports.wbg.__wbg_setPipeline_f44bbc63b7455235 = function(arg0, arg1) {
            getObject(arg0).setPipeline(getObject(arg1));
        };
        imports.wbg.__wbg_setViewport_7969bb1aebd9c210 = function(arg0, arg1, arg2, arg3, arg4, arg5, arg6) {
            getObject(arg0).setViewport(arg1, arg2, arg3, arg4, arg5, arg6);
        };
        imports.wbg.__wbg_set_46a5ad2992412cb5 = function(arg0, arg1, arg2) {
            getObject(arg0).set(getObject(arg1), arg2 >>> 0);
        };
        imports.wbg.__wbg_set_a_6ca4b80abcaa9bb0 = function(arg0, arg1) {
            getObject(arg0).a = arg1;
        };
        imports.wbg.__wbg_set_access_c17e0a436ed1d78e = function(arg0, arg1) {
            getObject(arg0).access = __wbindgen_enum_GpuStorageTextureAccess[arg1];
        };
        imports.wbg.__wbg_set_address_mode_u_9a2648489304b6c3 = function(arg0, arg1) {
            getObject(arg0).addressModeU = __wbindgen_enum_GpuAddressMode[arg1];
        };
        imports.wbg.__wbg_set_address_mode_v_911f607ff1319cf6 = function(arg0, arg1) {
            getObject(arg0).addressModeV = __wbindgen_enum_GpuAddressMode[arg1];
        };
        imports.wbg.__wbg_set_address_mode_w_b7c68665b89d5500 = function(arg0, arg1) {
            getObject(arg0).addressModeW = __wbindgen_enum_GpuAddressMode[arg1];
        };
        imports.wbg.__wbg_set_alpha_eb6e37beb08f6a6a = function(arg0, arg1) {
            getObject(arg0).alpha = getObject(arg1);
        };
        imports.wbg.__wbg_set_alpha_mode_2a9be051489d8bbd = function(arg0, arg1) {
            getObject(arg0).alphaMode = __wbindgen_enum_GpuCanvasAlphaMode[arg1];
        };
        imports.wbg.__wbg_set_alpha_to_coverage_enabled_1f594c6ef9ae4caa = function(arg0, arg1) {
            getObject(arg0).alphaToCoverageEnabled = arg1 !== 0;
        };
        imports.wbg.__wbg_set_array_layer_count_93d58eca9387b84c = function(arg0, arg1) {
            getObject(arg0).arrayLayerCount = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_array_stride_5ace211a6c31af55 = function(arg0, arg1) {
            getObject(arg0).arrayStride = arg1;
        };
        imports.wbg.__wbg_set_aspect_e3aa9cad44e6338f = function(arg0, arg1) {
            getObject(arg0).aspect = __wbindgen_enum_GpuTextureAspect[arg1];
        };
        imports.wbg.__wbg_set_attributes_8cfe8a349778ff6d = function(arg0, arg1) {
            getObject(arg0).attributes = getObject(arg1);
        };
        imports.wbg.__wbg_set_b_52915cc78721cadb = function(arg0, arg1) {
            getObject(arg0).b = arg1;
        };
        imports.wbg.__wbg_set_base_array_layer_798dcd012d28aafd = function(arg0, arg1) {
            getObject(arg0).baseArrayLayer = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_base_mip_level_ff05f0742029fbd7 = function(arg0, arg1) {
            getObject(arg0).baseMipLevel = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_beginning_of_pass_write_index_90fab5f12cddf335 = function(arg0, arg1) {
            getObject(arg0).beginningOfPassWriteIndex = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_beginning_of_pass_write_index_ad07a73147217513 = function(arg0, arg1) {
            getObject(arg0).beginningOfPassWriteIndex = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_bind_group_layouts_9eff5e187a1db39e = function(arg0, arg1) {
            getObject(arg0).bindGroupLayouts = getObject(arg1);
        };
        imports.wbg.__wbg_set_binding_3ada8a83c514d419 = function(arg0, arg1) {
            getObject(arg0).binding = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_binding_9a389db987313ca9 = function(arg0, arg1) {
            getObject(arg0).binding = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_blend_15fcdb6fca391aa3 = function(arg0, arg1) {
            getObject(arg0).blend = getObject(arg1);
        };
        imports.wbg.__wbg_set_buffer_1fbf10c9c273bb39 = function(arg0, arg1) {
            getObject(arg0).buffer = getObject(arg1);
        };
        imports.wbg.__wbg_set_buffer_581ee8422928bd0d = function(arg0, arg1) {
            getObject(arg0).buffer = getObject(arg1);
        };
        imports.wbg.__wbg_set_buffer_ac25c198252221bd = function(arg0, arg1) {
            getObject(arg0).buffer = getObject(arg1);
        };
        imports.wbg.__wbg_set_buffers_4515e14c72e1bc45 = function(arg0, arg1) {
            getObject(arg0).buffers = getObject(arg1);
        };
        imports.wbg.__wbg_set_bytes_per_row_dada68f168446660 = function(arg0, arg1) {
            getObject(arg0).bytesPerRow = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_c2abbebe8b9ebee1 = function() { return handleError(function (arg0, arg1, arg2) {
            const ret = Reflect.set(getObject(arg0), getObject(arg1), getObject(arg2));
            return ret;
        }, arguments) };
        imports.wbg.__wbg_set_clear_value_9fd25161e3ff7358 = function(arg0, arg1) {
            getObject(arg0).clearValue = getObject(arg1);
        };
        imports.wbg.__wbg_set_code_1d146372551ab97f = function(arg0, arg1, arg2) {
            getObject(arg0).code = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_color_63a788c8828014d8 = function(arg0, arg1) {
            getObject(arg0).color = getObject(arg1);
        };
        imports.wbg.__wbg_set_color_attachments_b56ec268556eb0af = function(arg0, arg1) {
            getObject(arg0).colorAttachments = getObject(arg1);
        };
        imports.wbg.__wbg_set_compare_986db63daac4c337 = function(arg0, arg1) {
            getObject(arg0).compare = __wbindgen_enum_GpuCompareFunction[arg1];
        };
        imports.wbg.__wbg_set_compare_b6bd133fd1c7206a = function(arg0, arg1) {
            getObject(arg0).compare = __wbindgen_enum_GpuCompareFunction[arg1];
        };
        imports.wbg.__wbg_set_compute_edb2d4dd43759577 = function(arg0, arg1) {
            getObject(arg0).compute = getObject(arg1);
        };
        imports.wbg.__wbg_set_count_6b3574238f446a02 = function(arg0, arg1) {
            getObject(arg0).count = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_cull_mode_f1cc439f208cf7d2 = function(arg0, arg1) {
            getObject(arg0).cullMode = __wbindgen_enum_GpuCullMode[arg1];
        };
        imports.wbg.__wbg_set_depth_bias_0c225de07a2372b1 = function(arg0, arg1) {
            getObject(arg0).depthBias = arg1;
        };
        imports.wbg.__wbg_set_depth_bias_clamp_bd34181bc74b8a65 = function(arg0, arg1) {
            getObject(arg0).depthBiasClamp = arg1;
        };
        imports.wbg.__wbg_set_depth_bias_slope_scale_d43ddce65f19c9be = function(arg0, arg1) {
            getObject(arg0).depthBiasSlopeScale = arg1;
        };
        imports.wbg.__wbg_set_depth_clear_value_eb76fedd34b20053 = function(arg0, arg1) {
            getObject(arg0).depthClearValue = arg1;
        };
        imports.wbg.__wbg_set_depth_compare_491947ed2f6065b9 = function(arg0, arg1) {
            getObject(arg0).depthCompare = __wbindgen_enum_GpuCompareFunction[arg1];
        };
        imports.wbg.__wbg_set_depth_fail_op_4983b01413b9f743 = function(arg0, arg1) {
            getObject(arg0).depthFailOp = __wbindgen_enum_GpuStencilOperation[arg1];
        };
        imports.wbg.__wbg_set_depth_load_op_c7deb718c4129a2c = function(arg0, arg1) {
            getObject(arg0).depthLoadOp = __wbindgen_enum_GpuLoadOp[arg1];
        };
        imports.wbg.__wbg_set_depth_or_array_layers_5686e74657700bc2 = function(arg0, arg1) {
            getObject(arg0).depthOrArrayLayers = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_depth_read_only_18602250b14fa638 = function(arg0, arg1) {
            getObject(arg0).depthReadOnly = arg1 !== 0;
        };
        imports.wbg.__wbg_set_depth_stencil_attachment_90d13c414095197d = function(arg0, arg1) {
            getObject(arg0).depthStencilAttachment = getObject(arg1);
        };
        imports.wbg.__wbg_set_depth_stencil_e6069a8b511d1004 = function(arg0, arg1) {
            getObject(arg0).depthStencil = getObject(arg1);
        };
        imports.wbg.__wbg_set_depth_store_op_55f84f2f9039c453 = function(arg0, arg1) {
            getObject(arg0).depthStoreOp = __wbindgen_enum_GpuStoreOp[arg1];
        };
        imports.wbg.__wbg_set_depth_write_enabled_e419ffe553654371 = function(arg0, arg1) {
            getObject(arg0).depthWriteEnabled = arg1 !== 0;
        };
        imports.wbg.__wbg_set_device_91facdf766d51abf = function(arg0, arg1) {
            getObject(arg0).device = getObject(arg1);
        };
        imports.wbg.__wbg_set_dimension_47ad758bb7805028 = function(arg0, arg1) {
            getObject(arg0).dimension = __wbindgen_enum_GpuTextureViewDimension[arg1];
        };
        imports.wbg.__wbg_set_dimension_500c3bec57e8ac12 = function(arg0, arg1) {
            getObject(arg0).dimension = __wbindgen_enum_GpuTextureDimension[arg1];
        };
        imports.wbg.__wbg_set_dst_factor_abdf4d85b8f742b5 = function(arg0, arg1) {
            getObject(arg0).dstFactor = __wbindgen_enum_GpuBlendFactor[arg1];
        };
        imports.wbg.__wbg_set_end_of_pass_write_index_82a42f6ec7d55754 = function(arg0, arg1) {
            getObject(arg0).endOfPassWriteIndex = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_end_of_pass_write_index_bd98b6c885176c21 = function(arg0, arg1) {
            getObject(arg0).endOfPassWriteIndex = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_entries_136baaaafb25087f = function(arg0, arg1) {
            getObject(arg0).entries = getObject(arg1);
        };
        imports.wbg.__wbg_set_entries_7c41d594195ebe78 = function(arg0, arg1) {
            getObject(arg0).entries = getObject(arg1);
        };
        imports.wbg.__wbg_set_entry_point_6f3d3792022065f4 = function(arg0, arg1, arg2) {
            getObject(arg0).entryPoint = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_entry_point_913e091cc9a07667 = function(arg0, arg1, arg2) {
            getObject(arg0).entryPoint = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_entry_point_96944272d50efb55 = function(arg0, arg1, arg2) {
            getObject(arg0).entryPoint = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_fail_op_fd94b46d0cd7c4f2 = function(arg0, arg1) {
            getObject(arg0).failOp = __wbindgen_enum_GpuStencilOperation[arg1];
        };
        imports.wbg.__wbg_set_format_29126ee763612515 = function(arg0, arg1) {
            getObject(arg0).format = __wbindgen_enum_GpuTextureFormat[arg1];
        };
        imports.wbg.__wbg_set_format_450c4be578985cb4 = function(arg0, arg1) {
            getObject(arg0).format = __wbindgen_enum_GpuVertexFormat[arg1];
        };
        imports.wbg.__wbg_set_format_582f639b8a79115c = function(arg0, arg1) {
            getObject(arg0).format = __wbindgen_enum_GpuTextureFormat[arg1];
        };
        imports.wbg.__wbg_set_format_6ac892268eeef402 = function(arg0, arg1) {
            getObject(arg0).format = __wbindgen_enum_GpuTextureFormat[arg1];
        };
        imports.wbg.__wbg_set_format_a622a57e42ae23e4 = function(arg0, arg1) {
            getObject(arg0).format = __wbindgen_enum_GpuTextureFormat[arg1];
        };
        imports.wbg.__wbg_set_format_bdfc7be2aa989382 = function(arg0, arg1) {
            getObject(arg0).format = __wbindgen_enum_GpuTextureFormat[arg1];
        };
        imports.wbg.__wbg_set_format_c3ba1e26468014ae = function(arg0, arg1) {
            getObject(arg0).format = __wbindgen_enum_GpuTextureFormat[arg1];
        };
        imports.wbg.__wbg_set_fragment_84f03cfa83c432b2 = function(arg0, arg1) {
            getObject(arg0).fragment = getObject(arg1);
        };
        imports.wbg.__wbg_set_front_face_1c87b2e21f85a97f = function(arg0, arg1) {
            getObject(arg0).frontFace = __wbindgen_enum_GpuFrontFace[arg1];
        };
        imports.wbg.__wbg_set_g_b94c63958617b86c = function(arg0, arg1) {
            getObject(arg0).g = arg1;
        };
        imports.wbg.__wbg_set_has_dynamic_offset_9dc29179158975e4 = function(arg0, arg1) {
            getObject(arg0).hasDynamicOffset = arg1 !== 0;
        };
        imports.wbg.__wbg_set_height_05e78c661a8e6366 = function(arg0, arg1) {
            getObject(arg0).height = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_height_080fa3e226a83750 = function(arg0, arg1) {
            getObject(arg0).height = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_height_89110f48f7fd0817 = function(arg0, arg1) {
            getObject(arg0).height = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_label_034d85243342ac5c = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_1e2e0069cbf2bd78 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_21544401e31cd317 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_2312a64e22934a2b = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_2ed86217d97ea3d5 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_3f988ca8291e319f = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_4e4cb7e7f8cc2b59 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_73d706a16d13a23c = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_81dd67dee9cd4287 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_8f9ebe053f8da7a0 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_a96e4bdaec7882ee = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_bfbd23fc748f8f94 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_d400966bd7759b26 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_e1499888d936ca3f = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_label_ecb2c1eab1d46433 = function(arg0, arg1, arg2) {
            getObject(arg0).label = getStringFromWasm0(arg1, arg2);
        };
        imports.wbg.__wbg_set_layout_0770a97fe3411616 = function(arg0, arg1) {
            getObject(arg0).layout = getObject(arg1);
        };
        imports.wbg.__wbg_set_layout_0e88cce0b3d76c31 = function(arg0, arg1) {
            getObject(arg0).layout = getObject(arg1);
        };
        imports.wbg.__wbg_set_layout_640caab7a290275b = function(arg0, arg1) {
            getObject(arg0).layout = getObject(arg1);
        };
        imports.wbg.__wbg_set_load_op_6725bf0c5b509ae7 = function(arg0, arg1) {
            getObject(arg0).loadOp = __wbindgen_enum_GpuLoadOp[arg1];
        };
        imports.wbg.__wbg_set_lod_max_clamp_3a51dd81fde72c8d = function(arg0, arg1) {
            getObject(arg0).lodMaxClamp = arg1;
        };
        imports.wbg.__wbg_set_lod_min_clamp_f48943c1f01e12f9 = function(arg0, arg1) {
            getObject(arg0).lodMinClamp = arg1;
        };
        imports.wbg.__wbg_set_mag_filter_5794fd33d3902192 = function(arg0, arg1) {
            getObject(arg0).magFilter = __wbindgen_enum_GpuFilterMode[arg1];
        };
        imports.wbg.__wbg_set_mapped_at_creation_e0c884a30f64323b = function(arg0, arg1) {
            getObject(arg0).mappedAtCreation = arg1 !== 0;
        };
        imports.wbg.__wbg_set_mask_9094d3e3f6f3a7dc = function(arg0, arg1) {
            getObject(arg0).mask = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_max_anisotropy_1377b74addad8758 = function(arg0, arg1) {
            getObject(arg0).maxAnisotropy = arg1;
        };
        imports.wbg.__wbg_set_min_binding_size_4a9f4d0d9ee579af = function(arg0, arg1) {
            getObject(arg0).minBindingSize = arg1;
        };
        imports.wbg.__wbg_set_min_filter_32dc39202a18cd7b = function(arg0, arg1) {
            getObject(arg0).minFilter = __wbindgen_enum_GpuFilterMode[arg1];
        };
        imports.wbg.__wbg_set_mip_level_992f82e991b163b8 = function(arg0, arg1) {
            getObject(arg0).mipLevel = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_mip_level_count_1d13855f7726190c = function(arg0, arg1) {
            getObject(arg0).mipLevelCount = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_mip_level_count_a5a0102e4248e5bb = function(arg0, arg1) {
            getObject(arg0).mipLevelCount = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_mipmap_filter_00493c30d94b571e = function(arg0, arg1) {
            getObject(arg0).mipmapFilter = __wbindgen_enum_GpuMipmapFilterMode[arg1];
        };
        imports.wbg.__wbg_set_module_3b5d2caf4d494fba = function(arg0, arg1) {
            getObject(arg0).module = getObject(arg1);
        };
        imports.wbg.__wbg_set_module_882651860e912779 = function(arg0, arg1) {
            getObject(arg0).module = getObject(arg1);
        };
        imports.wbg.__wbg_set_module_b46c4a937ee89c3b = function(arg0, arg1) {
            getObject(arg0).module = getObject(arg1);
        };
        imports.wbg.__wbg_set_multisample_0a38af2e310bacc6 = function(arg0, arg1) {
            getObject(arg0).multisample = getObject(arg1);
        };
        imports.wbg.__wbg_set_multisampled_f2de771b3ad62ff3 = function(arg0, arg1) {
            getObject(arg0).multisampled = arg1 !== 0;
        };
        imports.wbg.__wbg_set_offset_2f662a67531a826b = function(arg0, arg1) {
            getObject(arg0).offset = arg1;
        };
        imports.wbg.__wbg_set_offset_31c0a660f535c545 = function(arg0, arg1) {
            getObject(arg0).offset = arg1;
        };
        imports.wbg.__wbg_set_offset_a675629849c5f3b4 = function(arg0, arg1) {
            getObject(arg0).offset = arg1;
        };
        imports.wbg.__wbg_set_onuncapturederror_d9ff108b09bfe410 = function(arg0, arg1) {
            getObject(arg0).onuncapturederror = getObject(arg1);
        };
        imports.wbg.__wbg_set_operation_879618283d591339 = function(arg0, arg1) {
            getObject(arg0).operation = __wbindgen_enum_GpuBlendOperation[arg1];
        };
        imports.wbg.__wbg_set_origin_11de57058b4d23fb = function(arg0, arg1) {
            getObject(arg0).origin = getObject(arg1);
        };
        imports.wbg.__wbg_set_pass_op_238c7cbc20505ae9 = function(arg0, arg1) {
            getObject(arg0).passOp = __wbindgen_enum_GpuStencilOperation[arg1];
        };
        imports.wbg.__wbg_set_power_preference_f4cead100f48bab0 = function(arg0, arg1) {
            getObject(arg0).powerPreference = __wbindgen_enum_GpuPowerPreference[arg1];
        };
        imports.wbg.__wbg_set_primitive_01150af3e98fb372 = function(arg0, arg1) {
            getObject(arg0).primitive = getObject(arg1);
        };
        imports.wbg.__wbg_set_query_set_8441106911a3af36 = function(arg0, arg1) {
            getObject(arg0).querySet = getObject(arg1);
        };
        imports.wbg.__wbg_set_query_set_9921033bb33d882c = function(arg0, arg1) {
            getObject(arg0).querySet = getObject(arg1);
        };
        imports.wbg.__wbg_set_r_08c1678b22216ee0 = function(arg0, arg1) {
            getObject(arg0).r = arg1;
        };
        imports.wbg.__wbg_set_required_features_e9ee2e22feba0db3 = function(arg0, arg1) {
            getObject(arg0).requiredFeatures = getObject(arg1);
        };
        imports.wbg.__wbg_set_resolve_target_d00e2ef5a7388503 = function(arg0, arg1) {
            getObject(arg0).resolveTarget = getObject(arg1);
        };
        imports.wbg.__wbg_set_resource_5a4cc69a127b394e = function(arg0, arg1) {
            getObject(arg0).resource = getObject(arg1);
        };
        imports.wbg.__wbg_set_rows_per_image_678794ed5e8f43cd = function(arg0, arg1) {
            getObject(arg0).rowsPerImage = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_sample_count_c44a2a6eebe72dcc = function(arg0, arg1) {
            getObject(arg0).sampleCount = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_sample_type_89fd8e71274ee6c2 = function(arg0, arg1) {
            getObject(arg0).sampleType = __wbindgen_enum_GpuTextureSampleType[arg1];
        };
        imports.wbg.__wbg_set_sampler_ab33334fb83c5a17 = function(arg0, arg1) {
            getObject(arg0).sampler = getObject(arg1);
        };
        imports.wbg.__wbg_set_shader_location_b905e964144cc9ad = function(arg0, arg1) {
            getObject(arg0).shaderLocation = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_size_a877ed6f434871bd = function(arg0, arg1) {
            getObject(arg0).size = arg1;
        };
        imports.wbg.__wbg_set_size_b2cab7e432ec25dc = function(arg0, arg1) {
            getObject(arg0).size = arg1;
        };
        imports.wbg.__wbg_set_size_c167af29ed0f618c = function(arg0, arg1) {
            getObject(arg0).size = getObject(arg1);
        };
        imports.wbg.__wbg_set_src_factor_3bf35cc93f12e8c2 = function(arg0, arg1) {
            getObject(arg0).srcFactor = __wbindgen_enum_GpuBlendFactor[arg1];
        };
        imports.wbg.__wbg_set_stencil_back_6d0e3812c09eb489 = function(arg0, arg1) {
            getObject(arg0).stencilBack = getObject(arg1);
        };
        imports.wbg.__wbg_set_stencil_clear_value_53b51b80af22b8a4 = function(arg0, arg1) {
            getObject(arg0).stencilClearValue = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_stencil_front_223b59e436e04d2d = function(arg0, arg1) {
            getObject(arg0).stencilFront = getObject(arg1);
        };
        imports.wbg.__wbg_set_stencil_load_op_d88ff17c1f14f3b3 = function(arg0, arg1) {
            getObject(arg0).stencilLoadOp = __wbindgen_enum_GpuLoadOp[arg1];
        };
        imports.wbg.__wbg_set_stencil_read_mask_f7b2d22f2682c8f6 = function(arg0, arg1) {
            getObject(arg0).stencilReadMask = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_stencil_read_only_6fba8956bae14007 = function(arg0, arg1) {
            getObject(arg0).stencilReadOnly = arg1 !== 0;
        };
        imports.wbg.__wbg_set_stencil_store_op_9637a0cb039fc7bb = function(arg0, arg1) {
            getObject(arg0).stencilStoreOp = __wbindgen_enum_GpuStoreOp[arg1];
        };
        imports.wbg.__wbg_set_stencil_write_mask_fc2b202439c71444 = function(arg0, arg1) {
            getObject(arg0).stencilWriteMask = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_step_mode_953dbc499c2ea5db = function(arg0, arg1) {
            getObject(arg0).stepMode = __wbindgen_enum_GpuVertexStepMode[arg1];
        };
        imports.wbg.__wbg_set_storage_texture_0634dd6c87ac1132 = function(arg0, arg1) {
            getObject(arg0).storageTexture = getObject(arg1);
        };
        imports.wbg.__wbg_set_store_op_d6e36afb7a3bc15a = function(arg0, arg1) {
            getObject(arg0).storeOp = __wbindgen_enum_GpuStoreOp[arg1];
        };
        imports.wbg.__wbg_set_strip_index_format_6813dd6e867de4f2 = function(arg0, arg1) {
            getObject(arg0).stripIndexFormat = __wbindgen_enum_GpuIndexFormat[arg1];
        };
        imports.wbg.__wbg_set_targets_0ab03a33d2c15ccd = function(arg0, arg1) {
            getObject(arg0).targets = getObject(arg1);
        };
        imports.wbg.__wbg_set_texture_72c4d60403590233 = function(arg0, arg1) {
            getObject(arg0).texture = getObject(arg1);
        };
        imports.wbg.__wbg_set_texture_9dc3759e93cfbb84 = function(arg0, arg1) {
            getObject(arg0).texture = getObject(arg1);
        };
        imports.wbg.__wbg_set_timestamp_writes_736aa6c2c69ccaea = function(arg0, arg1) {
            getObject(arg0).timestampWrites = getObject(arg1);
        };
        imports.wbg.__wbg_set_timestamp_writes_be461aab39b4e744 = function(arg0, arg1) {
            getObject(arg0).timestampWrites = getObject(arg1);
        };
        imports.wbg.__wbg_set_topology_84962f44b37e8986 = function(arg0, arg1) {
            getObject(arg0).topology = __wbindgen_enum_GpuPrimitiveTopology[arg1];
        };
        imports.wbg.__wbg_set_type_4ff365ea9ad896aa = function(arg0, arg1) {
            getObject(arg0).type = __wbindgen_enum_GpuBufferBindingType[arg1];
        };
        imports.wbg.__wbg_set_type_b4b2fc6fbad39aeb = function(arg0, arg1) {
            getObject(arg0).type = __wbindgen_enum_GpuSamplerBindingType[arg1];
        };
        imports.wbg.__wbg_set_usage_3bf7bce356282919 = function(arg0, arg1) {
            getObject(arg0).usage = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_usage_48c9e7b82b575c9a = function(arg0, arg1) {
            getObject(arg0).usage = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_usage_a102e6844c6a65de = function(arg0, arg1) {
            getObject(arg0).usage = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_usage_ea5e5efc19daea09 = function(arg0, arg1) {
            getObject(arg0).usage = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_vertex_96327c405a801524 = function(arg0, arg1) {
            getObject(arg0).vertex = getObject(arg1);
        };
        imports.wbg.__wbg_set_view_2d2806aa6c5822ca = function(arg0, arg1) {
            getObject(arg0).view = getObject(arg1);
        };
        imports.wbg.__wbg_set_view_b7216eb00b7f584a = function(arg0, arg1) {
            getObject(arg0).view = getObject(arg1);
        };
        imports.wbg.__wbg_set_view_dimension_c6aedf84f79e2593 = function(arg0, arg1) {
            getObject(arg0).viewDimension = __wbindgen_enum_GpuTextureViewDimension[arg1];
        };
        imports.wbg.__wbg_set_view_dimension_ccb64a21a1495106 = function(arg0, arg1) {
            getObject(arg0).viewDimension = __wbindgen_enum_GpuTextureViewDimension[arg1];
        };
        imports.wbg.__wbg_set_view_formats_65a3ce6335913be2 = function(arg0, arg1) {
            getObject(arg0).viewFormats = getObject(arg1);
        };
        imports.wbg.__wbg_set_view_formats_d7be9eae49a0933b = function(arg0, arg1) {
            getObject(arg0).viewFormats = getObject(arg1);
        };
        imports.wbg.__wbg_set_visibility_3445d21752d17ded = function(arg0, arg1) {
            getObject(arg0).visibility = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_width_39f67bbfbb9437ba = function(arg0, arg1) {
            getObject(arg0).width = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_width_dcc02c61dd01cff6 = function(arg0, arg1) {
            getObject(arg0).width = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_width_ff3dae6ae4838a9e = function(arg0, arg1) {
            getObject(arg0).width = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_write_mask_b94f0c67654d5b00 = function(arg0, arg1) {
            getObject(arg0).writeMask = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_x_cb03e4f7e9c6b588 = function(arg0, arg1) {
            getObject(arg0).x = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_y_ca78b7606a8f2c0c = function(arg0, arg1) {
            getObject(arg0).y = arg1 >>> 0;
        };
        imports.wbg.__wbg_set_z_5389d800d9ef03b4 = function(arg0, arg1) {
            getObject(arg0).z = arg1 >>> 0;
        };
        imports.wbg.__wbg_static_accessor_GLOBAL_89e1d9ac6a1b250e = function() {
            const ret = typeof global === 'undefined' ? null : global;
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        };
        imports.wbg.__wbg_static_accessor_GLOBAL_THIS_8b530f326a9e48ac = function() {
            const ret = typeof globalThis === 'undefined' ? null : globalThis;
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        };
        imports.wbg.__wbg_static_accessor_SELF_6fdf4b64710cc91b = function() {
            const ret = typeof self === 'undefined' ? null : self;
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        };
        imports.wbg.__wbg_static_accessor_WINDOW_b45bfc5a37f6cfa2 = function() {
            const ret = typeof window === 'undefined' ? null : window;
            return isLikeNone(ret) ? 0 : addHeapObject(ret);
        };
        imports.wbg.__wbg_submit_522f9e0b9d7e22fd = function(arg0, arg1) {
            getObject(arg0).submit(getObject(arg1));
        };
        imports.wbg.__wbg_then_4f46f6544e6b4a28 = function(arg0, arg1) {
            const ret = getObject(arg0).then(getObject(arg1));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_then_70d05cf780a18d77 = function(arg0, arg1, arg2) {
            const ret = getObject(arg0).then(getObject(arg1), getObject(arg2));
            return addHeapObject(ret);
        };
        imports.wbg.__wbg_unmap_a7fc4fb3238304a4 = function(arg0) {
            getObject(arg0).unmap();
        };
        imports.wbg.__wbg_valueOf_5b8b5499bd5876b1 = function(arg0) {
            const ret = getObject(arg0).valueOf();
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_cast_2241b6af4c4b2941 = function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_cast_3af2c6d86564e8bb = function(arg0, arg1) {
            // Cast intrinsic for `Closure(Closure { dtor_idx: 781, function: Function { arguments: [NamedExternref("GPUUncapturedErrorEvent")], shim_idx: 782, ret: Unit, inner_ret: Some(Unit) }, mutable: true }) -> Externref`.
            const ret = makeMutClosure(arg0, arg1, wasm.__wasm_bindgen_func_elem_3535, __wasm_bindgen_func_elem_3801);
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_cast_77bc3e92745e9a35 = function(arg0, arg1) {
            var v0 = getArrayU8FromWasm0(arg0, arg1).slice();
            wasm.__wbindgen_export4(arg0, arg1 * 1, 1);
            // Cast intrinsic for `Vector(U8) -> Externref`.
            const ret = v0;
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_cast_821089a8d84bdf85 = function(arg0, arg1) {
            // Cast intrinsic for `Closure(Closure { dtor_idx: 785, function: Function { arguments: [Externref], shim_idx: 786, ret: Unit, inner_ret: Some(Unit) }, mutable: true }) -> Externref`.
            const ret = makeMutClosure(arg0, arg1, wasm.__wasm_bindgen_func_elem_3858, __wasm_bindgen_func_elem_3865);
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_cast_b63aeb0d85365734 = function(arg0, arg1) {
            var v0 = getArrayF64FromWasm0(arg0, arg1).slice();
            wasm.__wbindgen_export4(arg0, arg1 * 8, 8);
            // Cast intrinsic for `Vector(F64) -> Externref`.
            const ret = v0;
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_cast_cb9088102bce6b30 = function(arg0, arg1) {
            // Cast intrinsic for `Ref(Slice(U8)) -> NamedExternref("Uint8Array")`.
            const ret = getArrayU8FromWasm0(arg0, arg1);
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_cast_d6cd19b81560fd6e = function(arg0) {
            // Cast intrinsic for `F64 -> Externref`.
            const ret = arg0;
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_object_clone_ref = function(arg0) {
            const ret = getObject(arg0);
            return addHeapObject(ret);
        };
        imports.wbg.__wbindgen_object_drop_ref = function(arg0) {
            takeObject(arg0);
        };

        return imports;
    }

    function __wbg_finalize_init(instance, module) {
        wasm = instance.exports;
        __wbg_init.__wbindgen_wasm_module = module;
        cachedDataViewMemory0 = null;
        cachedFloat64ArrayMemory0 = null;
        cachedUint32ArrayMemory0 = null;
        cachedUint8ArrayMemory0 = null;


        wasm.__wbindgen_start();
        return wasm;
    }

    function initSync(module) {
        if (wasm !== undefined) return wasm;


        if (typeof module !== 'undefined') {
            if (Object.getPrototypeOf(module) === Object.prototype) {
                ({module} = module)
            } else {
                console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
            }
        }

        const imports = __wbg_get_imports();

        if (!(module instanceof WebAssembly.Module)) {
            module = new WebAssembly.Module(module);
        }

        const instance = new WebAssembly.Instance(module, imports);

        return __wbg_finalize_init(instance, module);
    }

    async function __wbg_init(module_or_path) {
        if (wasm !== undefined) return wasm;


        if (typeof module_or_path !== 'undefined') {
            if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
                ({module_or_path} = module_or_path)
            } else {
                console.warn('using deprecated parameters for the initialization function; pass a single object instead')
            }
        }

        if (typeof module_or_path === 'undefined' && typeof script_src !== 'undefined') {
            module_or_path = script_src.replace(/\.js$/, '_bg.wasm');
        }
        const imports = __wbg_get_imports();

        if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
            module_or_path = fetch(module_or_path);
        }

        const { instance, module } = await __wbg_load(await module_or_path, imports);

        return __wbg_finalize_init(instance, module);
    }

    wasm_bindgen = Object.assign(__wbg_init, { initSync }, __exports);

})();

return wasm_bindgen;
}
