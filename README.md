# Advanced Image Loader — v1.0.0

A compact ComfyUI custom node for loading images, planning resolutions, resizing, preserving masks, and optionally creating an image-to-image LATENT with a VAE. The custom information panel displays the original and planned image sizes and their approximate aspect ratios.

> **Author:** Gibster · **Version:** 1.0.0 · **License:** MIT · [GitHub repository](https://github.com/Gibsonlpgt/ComfyUI-Advanced-Image-Loader)

## Screenshots

**Classic Nodes — side-by-side preview and resolution panel**

![Classic Nodes split image preview and information panel](docs/images/classic-split-layout.webp)

**Nodes 2.0 — native image preview above the information panel**

![Nodes 2.0 native preview with information panel below](docs/images/nodes-2-native-preview.webp)

Screenshots show the interface during development; some may display pre-1.0 version labels. The published node reports v1.0.0.

## Features

- Choose an image with ComfyUI's native image picker.
- Select **Match Source**, a percentage **Preset** (50%, 75%, 100%, or 125%), or a **Custom** resolution.
- Set **Alignment** to None, 8, 16, 32, or 64 to snap the output dimensions.
- Choose **Stretch**, **Fit Inside (Pad)**, or **Fill / Crop** to control how the working image fits the output frame.
- Click **Match Original Ratio** to calculate matching custom dimensions from your chosen width.
- See source/output dimensions, approximate aspect ratios, pixel counts, and an aspect-ratio MATCH or adjustment indicator.
- Output the original image, resized image, resized transparency MASK, optional VAE-encoded LATENT, and dimension values.
- Preview and information panel in **Classic Nodes** and **Nodes 2.0** (layouts adapt to their different preview systems).

## Installation

### GitHub ZIP

1. Download the repository ZIP using **Code → Download ZIP**, or download the packaged installer ZIP from a release.
2. Extract the download under your ComfyUI `custom_nodes` directory. Rename the folder to `Advanced_Image_Loader` if necessary; `__init__.py`, `nodes.py`, and `js/advanced_image_loader.js` must be directly inside that folder.
3. Restart the ComfyUI server; then refresh the browser (Ctrl+F5 if necessary).
4. Add **Advanced Image Loader** from the **Advanced Image Loader** node category.

If you already have an experimental version installed, **replace** its existing `Advanced_Image_Loader` folder rather than installing a second copy.

### Git clone

Clone `https://github.com/Gibsonlpgt/ComfyUI-Advanced-Image-Loader.git` into `ComfyUI/custom_nodes/Advanced_Image_Loader`, then restart ComfyUI.

**Dependencies:** No additional Python packages beyond the normal ComfyUI environment are needed. Uses ComfyUI's existing PyTorch installation. No model download is required for image-only operation.

## Quick start

### Resize an image without AI generation

1. Load Advanced Image Loader, select an image, and choose a resolution mode/preset or custom dimensions.
2. Set the desired alignment and resize mode.
3. Connect **`processed_image` → Preview Image** or **Save Image** and queue the workflow.

`source_image` is always the original image, not the resized output. The built-in image preview inside the loader also shows the source image. The information panel displays the planned **output** size, which you can verify in downstream Preview Image.

### SDXL img2img example

Connect your checkpoint/VAE as follows:

```text
Load Checkpoint.VAE ──→ Advanced Image Loader.vae
Load Checkpoint.VAE ──→ VAE Decode.vae
Advanced Image Loader.latent ──→ KSampler.latent_image
KSampler.LATENT ──→ VAE Decode.samples
VAE Decode.IMAGE ──→ Preview Image / Save Image
```

Connect the model and positive/negative conditioning to KSampler as usual. Use a **denoise below 1.0** to preserve some source composition; lower values generally retain more of the source image.

An optional VAE connection is **required if you want to use `latent`**, but not for ordinary image or mask resizing. When VAE is disconnected, LATENT is unavailable; do not connect that output to a sampler without supplying a VAE.

## Inputs

| Input | Meaning |
| --- | --- |
| `image` | Selected image from the native ComfyUI image picker |
| `resolution_mode` | Match Source / Preset / Custom |
| `resolution_preset` | 50%, 75%, 100%, or 125% of original dimensions; used only in Preset mode |
| `alignment` | None / 8 / 16 / 32 / 64 pixel snapping |
| `resize_mode` | Stretch / Fit Inside (Pad) / Fill / Crop |
| `custom_width`, `custom_height` | Requested output dimensions in Custom mode |
| `vae` | Optional VAE for encoding `processed_image` into a LATENT |

## Outputs

| Output | Meaning |
| --- | --- |
| `source_image` | Original RGB IMAGE, unchanged |
| `processed_image` | Resized RGB IMAGE at requested/snap-aligned dimensions |
| `mask` | Resized transparency MASK; **0=opaque, 1=transparent** |
| `latent` | VAE-encoded `processed_image`, when VAE is connected |
| `output_width`, `output_height` | Computed output pixel dimensions |
| `source_width`, `source_height` | Original pixel dimensions |
| `resolution_preview` | Text summary describing the selected resolution |

## Resize and mask behaviour

- **Stretch:** Changes image dimensions directly; may change its aspect ratio.
- **Fit Inside (Pad):** Preserves proportions, fitting the entire image in the target frame with padding.
- **Fill / Crop:** Preserves proportions but crops the edges needed to fill the frame.
- Transparent PNG edges are processed using alpha-aware interpolation. The IMAGE output remains RGB, with transparency supplied through the separate MASK output; combine them in a downstream node when exporting an RGBA file.
- The mask corresponds to the **processed** image, not the original image.

## Alignment and VAE resolution

Most standard SDXL VAE workflows require output dimensions compatible with multiples of 8. For example, a 1464 × 2244 image may decode at 1464 × 2240 after a VAE round-trip. Set **Alignment = 8** to avoid that mismatch. Alignment may introduce a very small aspect-ratio difference, which the panel labels as a minor alignment adjustment where appropriate. The familiar ratio (e.g. ≈ 2:3) is a **display label only**; calculations use original pixel dimensions.

## Notes on Classic Nodes and Nodes 2.0

- **Classic Nodes:** image preview on the left and information panel on the right.
- **Nodes 2.0:** uses ComfyUI's native image preview with the information panel displayed beneath it.
- The frontend controls depend on ComfyUI's frontend APIs. Future ComfyUI frontend changes could affect positioning or the way the preview is rendered.
- Image selection, right-click actions, and mask editing are handled by ComfyUI itself.

## Troubleshooting

- **Resized preview still shows the original dimensions:** Check that Preview Image receives `processed_image`, not `source_image`.
- **Missing panel:** Restart ComfyUI, hard-refresh your browser, and verify the `js/advanced_image_loader.js` file was installed.
- **Image-only workflow reports missing VAE:** Check that the old experimental package isn't still loaded; the v1.0 VAE input is optional.
- **Sampler does not receive a valid LATENT:** Connect a model-compatible VAE to Advanced Image Loader.
- **New dimensions produce unexpected VAE output:** Try alignment 8, and ensure your chosen model supports the output dimensions and VRAM requirements.

## Credits and license

Created by **Gibster** as an independent ComfyUI project. Licensed under the [MIT License](LICENSE). Contributions and forks are welcome.
