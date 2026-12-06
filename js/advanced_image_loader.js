import { app } from "../../../scripts/app.js";
import { api } from "../../../scripts/api.js";

function snapToAlignment(value, alignment) {
    const step = alignment === "None" ? 1 : Math.max(1, Number(alignment) || 1);
    value = Math.max(1, Math.min(16384, Number(value) || 1));
    if (step <= 1) return Math.round(value);
    return Math.max(step, Math.min(16384, Math.round(value / step) * step));
}

function gcd(a, b) {
    a = Math.abs(Math.round(a));
    b = Math.abs(Math.round(b));
    while (b) [a, b] = [b, a % b];
    return a || 1;
}

// Display-only labels. Output sizing always uses exact source dimensions.
const COMMON_RATIOS = [
    [1, 1], [2, 3], [3, 2], [3, 4], [4, 3],
    [4, 5], [5, 4], [9, 16], [16, 9], [5, 7], [7, 5],
    [3, 5], [5, 3], [5, 8], [8, 5], [1, 2], [2, 1],
    [9, 21], [21, 9],
];
const ASPECT_LABEL_TOLERANCE = 0.03;
const ASPECT_MATCH_TOLERANCE = 0.001;
const ASPECT_MINOR_TOLERANCE = 0.005;

function ratioText(w, h) {
    if (!(w > 0 && h > 0)) return "—";
    const g = gcd(w, h);
    const x = Math.round(w / g);
    const y = Math.round(h / g);
    if (Math.max(x, y) <= 30) return `${x}:${y}`;
    const actual = w / h;
    let nearest = null;
    let bestError = Infinity;
    for (const [rw, rh] of COMMON_RATIOS) {
        const error = Math.abs(actual / (rw / rh) - 1);
        if (error < bestError) {
            bestError = error;
            nearest = [rw, rh];
        }
    }
    if (bestError <= ASPECT_LABEL_TOLERANCE) return `≈ ${nearest[0]}:${nearest[1]}`;
    return w < h ? `≈ 1:${(h / w).toFixed(2)}` : `≈ ${(w / h).toFixed(2)}:1`;
}

function aspectDifferenceRatio(w1, h1, w2, h2) {
    if (Math.min(w1, h1, w2, h2) <= 0) return 0;
    return Math.abs((w1 / h1) / (w2 / h2) - 1);
}

function aspectsMatch(w1, h1, w2, h2) {
    if (Math.min(w1, h1, w2, h2) <= 0) return false;
    return aspectDifferenceRatio(w1, h1, w2, h2) <= ASPECT_MATCH_TOLERANCE;
}

function getRatioStatus(w1, h1, w2, h2, alignment) {
    const diff = aspectDifferenceRatio(w1, h1, w2, h2);
    const diffPct = (diff * 100).toFixed(2);
    if (diff <= ASPECT_MATCH_TOLERANCE) {
        return { label: "MATCH", color: "#7CDE9A", detail: "" };
    }
    if (alignment !== "None" && diff <= ASPECT_MINOR_TOLERANCE) {
        return {
            label: "MINOR ALIGNMENT ADJUSTMENT",
            color: "#ffd36b",
            detail: `${diffPct}% difference due to snapping`,
        };
    }
    return {
        label: "CHANGED — review ratio",
        color: "#ff8787",
        detail: `${diffPct}% difference`,
    };
}

function correctedDimensions(source, requestedWidth, alignment) {
    if (!source) return null;
    requestedWidth = Math.max(1, Number(requestedWidth) || source.width);
    if (alignment === "None") {
        return {
            width: Math.round(requestedWidth),
            height: Math.max(1, Math.round(requestedWidth * source.height / source.width)),
        };
    }

    const step = Math.max(1, Number(alignment) || 1);
    const d = gcd(source.width, source.height);
    const rw = source.width / d;
    const rh = source.height / d;
    const kStep = step / gcd(step, gcd(rw, rh));
    const unitW = rw * kStep;
    const unitH = rh * kStep;
    const maxK = Math.floor(Math.min(16384 / unitW, 16384 / unitH));
    if (maxK < 1) return null;
    const k = Math.max(1, Math.min(maxK, Math.round(requestedWidth / unitW)));
    return { width: k * unitW, height: k * unitH };
}

function parseImageValue(v) {
    if (!v) return { filename: null, subfolder: "", type: "input" };
    if (typeof v === "string") {
        const normalized = v.replace(/\\/g, "/");
        const idx = normalized.lastIndexOf("/");
        if (idx >= 0) {
            return {
                filename: normalized.slice(idx + 1),
                subfolder: normalized.slice(0, idx),
                type: "input",
            };
        }
        return { filename: normalized, subfolder: "", type: "input" };
    }
    return {
        filename: v.filename || v.name || null,
        subfolder: v.subfolder || "",
        type: v.type || "input",
    };
}

async function loadDims(node) {
    const imageWidget = node.widgets?.find((w) => w.name === "image");
    if (!imageWidget || !imageWidget.value || imageWidget.value === "None") {
        node.ailSourceDims = null;
        node.ailSourceUrl = null;
        node.ailPreview = null;
        syncSplitDisplay(node);
        return;
    }
    const info = parseImageValue(imageWidget.value);
    if (!info.filename) return;

    const params = new URLSearchParams();
    params.set("filename", info.filename);
    params.set("type", info.type || "input");
    if (info.subfolder) params.set("subfolder", info.subfolder);

    const img = new Image();
    const url = api.apiURL(`/view?${params.toString()}`);

    await new Promise((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Image load failed"));
        img.src = url;
    }).catch(() => null);

    if (!img.width || !img.height) {
        node.ailSourceDims = null;
        node.ailSourceUrl = null;
        node.ailPreview = null;
        syncSplitDisplay(node);
        return;
    }

    node.ailSourceUrl = url;
    node.ailSourceDims = { width: img.width, height: img.height };
    updatePreview(node);
}

function getModeLabel(mode, preset) {
    if (mode === "Preset") return `Preset: ${preset}`;
    if (mode === "Custom") return "Custom";
    return "Match Source";
}

function updatePreview(node) {
    const widgets = node.widgets || [];
    const get = (name) => widgets.find((w) => w.name === name);
    const mode = get("resolution_mode")?.value ?? "Match Source";
    const preset = get("resolution_preset")?.value ?? "Original - 100% of source";
    const alignment = get("alignment")?.value ?? "None";
    const resizeMode = get("resize_mode")?.value ?? "Stretch";
    const customWidth = Number(get("custom_width")?.value ?? 1024);
    const customHeight = Number(get("custom_height")?.value ?? 1024);
    const src = node.ailSourceDims;

    if (!src) {
        node.ailPreview = {
            heading: "ADVANCED IMAGE LOADER v1.0.1",
            sourceText: "No image selected",
            sourceRatioText: "Original Ratio: —",
            outputRatioText: "Output Ratio: —",
            ratioStatus: null,
            modeText: "Select an image to begin",
            outputText: "—",
            pixelText: "",
            resizeText: "",
            footerText: "",
        };
        syncSplitDisplay(node);
        return;
    }

    let outW = src.width;
    let outH = src.height;

    if (mode === "Custom") {
        outW = customWidth;
        outH = customHeight;
    } else if (mode === "Preset") {
        const scales = {
            "Low - 50% of source": 0.50,
            "Medium - 75% of source": 0.75,
            "Original - 100% of source": 1.00,
            "High - 125% of source": 1.25,
        };
        const scale = scales[preset] ?? 1.0;
        outW = src.width * scale;
        outH = src.height * scale;
    }

    outW = snapToAlignment(outW, alignment);
    outH = snapToAlignment(outH, alignment);

    const ratioStatus = getRatioStatus(src.width, src.height, outW, outH, alignment);

    node.ailPreview = {
        heading: "ADVANCED IMAGE LOADER v1.0.1",
        sourceText: `Source: ${src.width} x ${src.height}`,
        sourceRatioText: `Original Ratio: ${ratioText(src.width, src.height)}`,
        outputRatioText: `Output Ratio: ${ratioText(outW, outH)}`,
        ratioStatus,
        modeText: `Mode: ${getModeLabel(mode, preset)} | Align: ${alignment}`,
        resizeText: `Resize: ${resizeMode}`,
        outputText: `${outW} x ${outH}`,
        outputWidth: outW,
        pixelText: `Pixels: ${(outW * outH).toLocaleString()}`,
        footerText: alignment === "None" ? "Exact dimensions allowed" : `Snapped to multiples of ${alignment}`,
    };

    const w = Math.max(node.size?.[0] || 0, 860);
    const h = Math.max(node.size?.[1] || 0, 740);
    node.setSize([w, h]);
    syncSplitDisplay(node);
}

function wrapCallback(node, widget) {
    const original = widget.callback;
    widget.callback = async function (...args) {
        if (original) {
            try {
                original.apply(this, args);
            } catch (e) {
                console.error(e);
            }
        }
        if (widget.name === "image") {
            await loadDims(node);
        } else {
            updatePreview(node);
        }
    };
}

// v1.0.0: One shared, bounded two-column display for Classic and Nodes 2.0.
// The image is rendered from the same ComfyUI /view URL as the image selector.
// This does not touch the image/mask/latent Python outputs.
function isNodes2Enabled() {
    return app.ui?.settings?.getSettingValue?.("Comfy.VueNodes.Enabled") === true;
}

const SPLIT_HEIGHT = 340;
const SPLIT_MIN_WIDTH = 860;
const SPLIT_GUTTER = 12;

function makeSplitDisplay() {
    const host = document.createElement("div");
    host.className = "ail-split-display";
    Object.assign(host.style, {
        display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
        alignItems: "center", gap: `${SPLIT_GUTTER}px`,
        width: "100%", height: `${SPLIT_HEIGHT}px`,
        minHeight: `${SPLIT_HEIGHT}px`,
        maxWidth: "100%", minWidth: "0", boxSizing: "border-box",
        padding: "10px 16px 12px", overflow: "hidden", pointerEvents: "none",
    });
    const left = document.createElement("div");
    Object.assign(left.style, {
        width: "100%", height: "100%", minWidth: "0", overflow: "hidden",
        display: "flex", flexDirection: "column",
        justifyContent: "center", alignItems: "center", gap: "5px",
        boxSizing: "border-box",
    });
    const image = document.createElement("img");
    Object.assign(image.style, {
        display: "none", maxWidth: "100%", maxHeight: "calc(100% - 18px)",
        width: "auto", height: "auto", objectFit: "contain", flex: "0 1 auto",
    });
    image.alt = "Source image preview";
    image.draggable = false;
    const caption = document.createElement("div");
    Object.assign(caption.style, {font: "11px/1.2 sans-serif", color: "#d2d8e0", textAlign: "center"});
    left.append(image,caption);

    // In Classic, the custom preview is a DOM widget over the canvas.
    // A pointer-transparent preview cannot itself receive external file drops.
    // Enable drops only over the left/image portion, without affecting the
    // information panel, canvas interactions, or Nodes 2.0's native preview.
    left.style.pointerEvents = "auto";
    left.style.cursor = "default";

    const right = document.createElement("div");
    Object.assign(right.style, {
        width: "100%", height: "100%", minWidth: "0", display: "flex",
        alignItems: "center", justifyContent: "center", overflow: "hidden",
        boxSizing: "border-box",
    });
    const panel = document.createElement("div");
    Object.assign(panel.style, {
        width: "260px", maxWidth: "100%", boxSizing: "border-box",
        border: "1px solid #66aeff", borderRadius: "10px",
        padding: "11px 12px", color: "#d2d8e0", background: "#121820",
        font: "11px/1.45 sans-serif", overflow: "hidden", pointerEvents: "none",
    });
    right.appendChild(panel);
    host.append(left,right);
    return {host,left,right,image,caption,panel};
}

// Upload dropped files through ComfyUI's standard input-image endpoint.
// Avoid forwarding the drop to the canvas, which may otherwise load a workflow.
function installClassicPreviewDrop(node) {
    const target = node.ailSplitDisplay?.left;
    if (!target || target.dataset.ailDropInstalled) return;
    target.dataset.ailDropInstalled = "1";
    const isImageFile = (file) => !!file &&
        (file.type?.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(file.name || ""));

    target.addEventListener("dragover", (event) => {
        if (isNodes2Enabled()) return;
        if (!Array.from(event.dataTransfer?.items || []).some(item => item.kind === "file")) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "copy";
    });
    target.addEventListener("drop", async (event) => {
        if (isNodes2Enabled()) return;
        const files = Array.from(event.dataTransfer?.files || []);
        if (!files.length || !isImageFile(files[0])) return; // Preserve core behaviour for other drops.
        event.preventDefault();
        event.stopPropagation();
        const imageWidget = node.widgets?.find(w => w.name === "image");
        if (!imageWidget) return;
        try {
            const body = new FormData();
            body.append("image", files[0]);
            body.append("type", "input");
            body.append("overwrite", "false");
            const response = await api.fetchApi("/upload/image", {method: "POST", body});
            if (!response.ok) throw new Error(`Upload failed: HTTP ${response.status}`);
            const result = await response.json();
            if (!result?.name) throw new Error("Image upload returned no filename");
            const name = result.subfolder ? `${result.subfolder}/${result.name}` : result.name;
            const choices = imageWidget.options?.values;
            if (Array.isArray(choices) && !choices.includes(name)) choices.push(name);
            imageWidget.value = name;
            imageWidget.callback?.(name);
            await loadDims(node);
            node.setDirtyCanvas?.(true, true);
        } catch (error) {
            console.error("Advanced Image Loader: preview image drop failed", error);
            window.alert?.(`Advanced Image Loader could not upload the image: ${error.message}`);
        }
    });
}

function hideBuiltInPreviewWidget(node) {
    // Core ComfyUI frontends may inject their own *display-only* image widget.
    // Hide just that widget, never the image picker, upload, or mask input.
    for (const widget of node.widgets || []) {
        if (widget === node.ailSplitWidget) continue;
        const ctor = widget?.constructor?.name || "";
        const name = String(widget?.name || "");
        const nativePreview = ctor === "ImagePreviewWidget" || name.startsWith("$$canvas-image-preview");
        if (!nativePreview) continue;
        widget.hidden = true;
        if (widget.options) {
            widget.options.surfaces = {canvas:"never", vueNode:"never", panel:"never"};
        }
        widget.computeSize = () => [0,0];
        widget.computeLayoutSize = () => ({minHeight:0,minWidth:0});
    }
}

function renderSplitDisplay(node) {
    const ui = node.ailSplitDisplay;
    if (!ui) return;
    hideBuiltInPreviewWidget(node);
    const src = node.ailSourceDims;
    const srcUrl = node.ailSourceUrl;
    if (src && srcUrl) {
        if (ui.image.getAttribute("src") !== srcUrl) ui.image.src = srcUrl;
        ui.image.style.display = "block";
        ui.caption.textContent = `${src.width} × ${src.height}`;
    } else {
        ui.image.style.display = "none";
        ui.image.removeAttribute("src");
        ui.caption.textContent = "Choose an image to preview";
    }

    const panel = ui.panel;
    panel.replaceChildren();
    const preview = node.ailPreview;
    if (!preview) return;
    const line = (value, opts = {}) => {
        const el = document.createElement("div");
        el.textContent = String(value ?? "");
        if (opts.color) el.style.color = opts.color;
        if (opts.bold) el.style.fontWeight = "700";
        if (opts.size) el.style.fontSize = opts.size;
        if (opts.marginTop) el.style.marginTop = opts.marginTop;
        panel.appendChild(el);
    };
    line(preview.heading, {color:"#8fc4ff",bold:true,size:"12px"});
    line(preview.sourceText, {color:"#f0f4f8",marginTop:"6px"});
    line(preview.sourceRatioText, {color:"#7CDE9A",bold:true});
    line(preview.modeText, {marginTop:"5px",size:"10px"});
    line(preview.resizeText, {size:"10px"});
    line("OUTPUT IMAGE", {color:"#d6e9ff",marginTop:"8px"});
    line(preview.outputText, {color:"#fff",bold:true,size:"23px"});
    const ratioColor = preview.ratioStatus?.color ?? "#d2d8e0";
    line(preview.outputRatioText, {color:ratioColor,bold:true});
    line(preview.ratioStatus?.label, {color:ratioColor,bold:true});
    if (preview.ratioStatus?.detail) line(preview.ratioStatus.detail, {size:"10px"});
    if (preview.pixelText) line(preview.pixelText, {size:"10px"});
    if (preview.footerText) line(preview.footerText, {size:"10px"});
}

// Nodes 2.0 owns its native image preview (and its editor/download controls).
// Unlike Classic, display only our information card and put it AFTER the
// native .lg-node-content image preview, not inside its Vue internals.
function applyDualModePresentation(node) {
    const ui = node.ailSplitDisplay;
    if (!ui) return;
    const vue = isNodes2Enabled();

    // The DOM widget stays mounted as a tiny anchor in Vue. In Classic it
    // remains the complete tested two-column 340px display.
    Object.assign(ui.host.style, vue
        ? {height:"1px",minHeight:"1px",maxHeight:"1px",padding:"0",overflow:"hidden",opacity:"0",pointerEvents:"none"}
        : {height:`${SPLIT_HEIGHT}px`,minHeight:`${SPLIT_HEIGHT}px`,maxHeight:"none",padding:"10px 16px 12px",overflow:"hidden",opacity:"1",pointerEvents:"none"}
    );

    if (!vue) {
        // Undo any native Vue-only flex adjustments when switching modes.
        if (node.ailVueNativePreview?.isConnected) {
            node.ailVueNativePreview.style.removeProperty("flex");
            node.ailVueNativePreview.style.removeProperty("flex-grow");
            node.ailVueNativePreview.style.removeProperty("flex-shrink");
        }
        node.ailVueNativePreview = null;
        if (node.ailVuePanel?.isConnected) node.ailVuePanel.remove();
        return;
    }

    // Avoid targeting every preview on the page. Resolve the Vue node
    // containing our own widget, then attach ONLY to its native content.
    const root = ui.host.closest(".lg-node") || ui.host.closest("[data-node-id]");
    const content = root?.querySelector(".lg-node-content");
    if (!content) return;

    // Nodes 2.0's native ImagePreview has flex-auto, which stretches its
    // wrapper to the available node height. Consequently a sibling information
    // card appended after it gets pushed to the very bottom. For THIS node,
    // allow the native preview to take only the space it actually needs.
    // We do not change the image, button or mask-editor DOM at all.
    const nativePreview = Array.from(content.children).find(child =>
        child !== node.ailVuePanel &&
        !child.classList?.contains("ail-v016-vue-info-after-native")
    );
    if (nativePreview) {
        nativePreview.style.setProperty("flex", "0 0 auto", "important");
        nativePreview.style.setProperty("flex-grow", "0", "important");
        node.ailVueNativePreview = nativePreview;
    }
    // Prevent the content container from distributing unused vertical height
    // between its own children. Remaining node height stays empty *below* both.
    content.style.setProperty("justify-content", "flex-start");

    if (!node.ailVuePanel) {
        const holder = document.createElement("div");
        holder.className = "ail-v016-vue-info-after-native";
        Object.assign(holder.style, {
            display:"flex",justifyContent:"center",alignItems:"center",
            alignSelf:"stretch",flex:"0 0 auto",width:"100%",boxSizing:"border-box",
            minHeight:"0",padding:"12px 18px 14px",pointerEvents:"none",
        });
        const card = document.createElement("div");
        holder.appendChild(card);
        node.ailVuePanel = holder;
        node.ailVueCard = card;
    }
    if (node.ailVuePanel.parentElement !== content || content.lastElementChild !== node.ailVuePanel) {
        content.appendChild(node.ailVuePanel);
    }
    // Keep the card centred even after toggles, resizes or Vue re-renders.
    node.ailVuePanel.style.justifyContent = "center";
    // Reuse the EXACT existing typography and colours from the tested panel.
    const original = ui.panel;
    const card = node.ailVueCard;
    card.replaceChildren(...Array.from(original.childNodes, c => c.cloneNode(true)));
    card.style.cssText = original.style.cssText;
    card.style.width = "260px";
    card.style.maxWidth = "100%";
}

function tryMountVuePanel(node) {
    // Vue mounts widgets asynchronously after node creation. Retries stop
    // once the correct per-node content area is available. No body-wide DOM
    // observers, polling loops, or global CSS selectors are needed.
    if (!isNodes2Enabled() || node.ailDisposed) return;
    for (const delay of [0, 100, 350, 900, 2000]) {
        const id = setTimeout(() => {
            if (node.ailDisposed || !isNodes2Enabled()) return;
            applyDualModePresentation(node);
        }, delay);
        (node.ailPanelTimers ||= []).push(id);
    }
}

function syncSplitDisplay(node) {
    renderSplitDisplay(node);
    applyDualModePresentation(node);
    node.setDirtyCanvas?.(true,true);
}

app.registerExtension({
    name: "Gibster.AdvancedImageLoader.v1_0_1",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "AdvancedImageLoader") return;

        const onNodeCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = onNodeCreated ? onNodeCreated.apply(this, arguments) : undefined;
            const MIN_WIDTH = 860;
            const MIN_HEIGHT = 740;

            const previousResize = this.onResize;
            this.onResize = function (...args) {
                if (previousResize) previousResize.apply(this, args);
                hideBuiltInPreviewWidget(this);
                applyDualModePresentation(this);
                if (this.size && this.size[0] < MIN_WIDTH) this.size[0] = MIN_WIDTH;
                if (this.size && this.size[1] < MIN_HEIGHT) this.size[1] = MIN_HEIGHT;
                this.setDirtyCanvas(true, true);
            };

            const previousComputeSize = this.computeSize;
            this.computeSize = function (...args) {
                const size = previousComputeSize ? previousComputeSize.apply(this, args) : [MIN_WIDTH, 740];
                size[0] = Math.max(MIN_WIDTH, size[0]);
                size[1] = Math.max(MIN_HEIGHT, size[1]);
                return size;
            };
            this.setSize([Math.max(MIN_WIDTH, this.size?.[0] || 0), Math.max(MIN_HEIGHT, this.size?.[1] || 0)]);

            this.addWidget("button", "Match Original Ratio", null, () => {
                if (!this.ailSourceDims) return;
                const get = (name) => this.widgets?.find((w) => w.name === name);
                const alignment = get("alignment")?.value ?? "None";
                const requestedWidth = Number(this.ailPreview?.outputWidth || this.ailSourceDims.width);
                const corrected = correctedDimensions(this.ailSourceDims, requestedWidth, alignment);
                if (!corrected) return;
                get("resolution_mode").value = "Custom";
                get("custom_width").value = corrected.width;
                get("custom_height").value = corrected.height;
                updatePreview(this);
            }, { serialize: false });

            // Display-only DOM widget uses the same 50/50 layout in both renderers.
            // It is intentionally placed after the standard controls.
            if (typeof this.addDOMWidget === "function") {
                this.ailSplitDisplay = makeSplitDisplay();
                installClassicPreviewDrop(this);
                this.ailSplitWidget = this.addDOMWidget(
                    "ail_split_preview_information", "ail_split_display", this.ailSplitDisplay.host,
                    {
                        serialize: false,
                        hideOnZoom: false,
                        getValue: () => "",
                        setValue: () => {},
                        getHeight: () => isNodes2Enabled() ? 1 : SPLIT_HEIGHT,
                        getMinHeight: () => isNodes2Enabled() ? 1 : SPLIT_HEIGHT,
                    }
                );
                if (this.ailSplitWidget) {
                    this.ailSplitWidget.serialize = false;
                    this.ailSplitWidget.serializeValue = () => undefined;
                    this.ailSplitWidget.computeSize = () => [0, isNodes2Enabled() ? 1 : SPLIT_HEIGHT];
                }
            }
            const settings = app.ui?.settings;
            if (settings?.addEventListener) {
                this.ailModeChange = () => {
                    syncSplitDisplay(this);
                    tryMountVuePanel(this);
                    this.setDirtyCanvas?.(true, true);
                };
                settings.addEventListener("Comfy.VueNodes.Enabled.change", this.ailModeChange);
            }
            const oldRemoved = this.onRemoved;
            this.onRemoved = function (...args) {
                this.ailDisposed = true;
                for (const timer of this.ailPanelTimers || []) clearTimeout(timer);
                this.ailVuePanel?.remove();
                if (this.ailVueNativePreview?.isConnected) {
                    this.ailVueNativePreview.style.removeProperty("flex");
                    this.ailVueNativePreview.style.removeProperty("flex-grow");
                }
                if (this.ailModeChange) app.ui?.settings?.removeEventListener?.("Comfy.VueNodes.Enabled.change", this.ailModeChange);
                if (oldRemoved) return oldRemoved.apply(this,args);
            };
            for (const w of this.widgets || []) {
                if (["image", "resolution_mode", "resolution_preset", "alignment", "resize_mode", "custom_width", "custom_height"].includes(w.name)) {
                    wrapCallback(this,w);
                }
            }
            hideBuiltInPreviewWidget(this);
            // Core preview widgets can be injected after node creation. Detect
            // them at draw time as well; no image data or picker state is changed.
            const previousDraw = this.onDrawForeground;
            this.onDrawForeground = function (ctx) {
                hideBuiltInPreviewWidget(this);
                if (previousDraw) previousDraw.apply(this,arguments);
            };
            syncSplitDisplay(this);
            tryMountVuePanel(this);
            setTimeout(() => loadDims(this), 30);
            return r;
        };
    },
});
