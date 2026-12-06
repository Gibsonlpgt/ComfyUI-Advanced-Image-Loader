"""Advanced Image Loader: compact image loader, resolution planner, resizer, and optional VAE encoder.

Independent ComfyUI image-loading and resolution utility by Gibster.
"""

import math
from typing import Tuple

import torch
import torch.nn.functional as F

import nodes as comfy_nodes


class AdvancedImageLoader:
    CATEGORY = "Advanced Image Loader"
    FUNCTION = "load_and_prepare"
    OUTPUT_NODE = True
    RETURN_TYPES = ("IMAGE", "IMAGE", "MASK", "LATENT", "INT", "INT", "INT", "INT", "STRING")
    RETURN_NAMES = (
        "source_image",
        "processed_image",
        "mask",
        "latent",
        "output_width",
        "output_height",
        "source_width",
        "source_height",
        "resolution_preview",
    )
    DESCRIPTION = (
        "Loads an image using ComfyUI's native picker, calculates a target resolution, "
        "creates a resized working image, and VAE-encodes that processed image into a latent "
        "ready for img2img workflows. Includes aspect-ratio indicators and one-click ratio correction."
    )

    PRESET_SCALES = {
        "Low - 50% of source": 0.50,
        "Medium - 75% of source": 0.75,
        "Original - 100% of source": 1.00,
        "High - 125% of source": 1.25,
    }
    ALIGNMENTS = ["None", "8", "16", "32", "64"]
    RESIZE_MODES = ["Stretch", "Fit Inside (Pad)", "Fill / Crop"]

    @classmethod
    def INPUT_TYPES(cls):
        native = comfy_nodes.LoadImage.INPUT_TYPES()
        # Do not inherit native LoadImage's first-image auto-selection.
        # A new node must start without choosing someone's personal image.
        native_choices, native_options = native["required"]["image"]
        image_widget = (
            ["None", *[name for name in native_choices if name != "None"]],
            {**native_options, "default": "None"},
        )
        return {
            "required": {
                "image": image_widget,
                "resolution_mode": (
                    ["Match Source", "Preset", "Custom"],
                    {
                        "tooltip": (
                            "Match Source uses the picture's actual dimensions. "
                            "Preset scales those dimensions. Custom uses the two numbers below."
                        )
                    },
                ),
                "resolution_preset": (
                    list(cls.PRESET_SCALES),
                    {
                        "tooltip": (
                            "Used only when Resolution Mode is Preset. "
                            "Scaling preserves the picture's approximate aspect ratio."
                        )
                    },
                ),
                "alignment": (
                    cls.ALIGNMENTS,
                    {
                        "default": "None",
                        "tooltip": "Snap output width and height to multiples of the chosen alignment. Use 32 when your workflow requires 32-pixel alignment.",
                    },
                ),
                "resize_mode": (
                    cls.RESIZE_MODES,
                    {
                        "default": "Stretch",
                        "tooltip": "How the processed image should be adapted to the selected output width and height.",
                    },
                ),
                "custom_width": (
                    "INT",
                    {
                        "default": 1024,
                        "min": 1,
                        "max": 16384,
                        "step": 1,
                        "tooltip": "Used in Custom mode.",
                    },
                ),
                "custom_height": (
                    "INT",
                    {
                        "default": 1024,
                        "min": 1,
                        "max": 16384,
                        "step": 1,
                        "tooltip": "Used in Custom mode.",
                    },
                ),
            },
            "optional": {
                "vae": ("VAE", {"tooltip": "Optional. Connect a VAE to enable the LATENT output; images and masks work without one."}),
            },
        }

    # Familiar ratios are only DISPLAY labels. All calculations use source pixels.
    COMMON_ASPECT_RATIOS = (
        (1, 1), (2, 3), (3, 2), (3, 4), (4, 3),
        (4, 5), (5, 4), (9, 16), (16, 9), (5, 7), (7, 5),
        (3, 5), (5, 3), (5, 8), (8, 5), (1, 2), (2, 1),
        (9, 21), (21, 9),
    )
    ASPECT_LABEL_TOLERANCE = 0.03  # at most 3% relative deviation
    ASPECT_MATCH_TOLERANCE = 0.001  # within 0.1% counts as MATCH
    ASPECT_MINOR_TOLERANCE = 0.005  # within 0.5% can be treated as a minor alignment adjustment

    @classmethod
    def aspect_ratio_text(cls, width, height):
        width, height = int(width), int(height)
        if width <= 0 or height <= 0:
            return "—"
        factor = math.gcd(width, height)
        exact = (width // factor, height // factor)
        if max(exact) <= 30:
            return f"{exact[0]}:{exact[1]}"

        actual = width / height
        candidate = min(cls.COMMON_ASPECT_RATIOS, key=lambda pair: abs(actual / (pair[0] / pair[1]) - 1.0))
        error = abs(actual / (candidate[0] / candidate[1]) - 1.0)
        if error <= cls.ASPECT_LABEL_TOLERANCE:
            return f"≈ {candidate[0]}:{candidate[1]}"
        # A non-standard ratio should not be labelled as a familiar one.
        if width < height:
            return f"≈ 1:{height / width:.2f}"
        return f"≈ {width / height:.2f}:1"

    @classmethod
    def aspects_match(cls, width1, height1, width2, height2):
        if min(width1, height1, width2, height2) <= 0:
            return False
        return abs((width1 / height1) / (width2 / height2) - 1.0) <= cls.ASPECT_MATCH_TOLERANCE

    @classmethod
    def aspect_status_text(cls, width1, height1, width2, height2, alignment):
        """Describe actual ratio changes without warning on tiny alignment rounding."""
        if min(width1, height1, width2, height2) <= 0:
            return "UNAVAILABLE"
        difference = abs((width1 / height1) / (width2 / height2) - 1.0)
        if difference <= cls.ASPECT_MATCH_TOLERANCE:
            return "MATCH"
        percent = difference * 100.0
        if alignment != "None" and difference <= cls.ASPECT_MINOR_TOLERANCE:
            return f"MINOR ALIGNMENT ADJUSTMENT ({percent:.2f}% difference due to snapping)"
        return f"CHANGED — review ratio ({percent:.2f}% difference)"

    @staticmethod
    def snap_to_alignment(value: float, alignment: str) -> int:
        alignment_int = max(1, int(alignment)) if alignment != "None" else 1
        value = max(1, min(16384, float(value)))
        if alignment_int <= 1:
            return int(round(value))
        return int(max(alignment_int, min(16384, math.floor(value / alignment_int + 0.5) * alignment_int)))

    @classmethod
    def VALIDATE_INPUTS(cls, image, **kwargs):
        if not image or image == "None":
            return "Select an image before running Advanced Image Loader."
        return comfy_nodes.LoadImage.VALIDATE_INPUTS(image)

    @classmethod
    def IS_CHANGED(cls, image, **kwargs):
        return comfy_nodes.LoadImage.IS_CHANGED(image)

    @staticmethod
    def _resize_nchw(tensor_nchw: torch.Tensor, width: int, height: int, mode: str, pad_value: float = 0.0, mask: bool = False) -> torch.Tensor:
        src_h, src_w = tensor_nchw.shape[-2], tensor_nchw.shape[-1]
        interp = "nearest" if mask else "bilinear"

        if mode == "Stretch":
            if mask:
                return F.interpolate(tensor_nchw, size=(height, width), mode=interp)
            return F.interpolate(tensor_nchw, size=(height, width), mode=interp, align_corners=False)

        scale = min(width / src_w, height / src_h) if mode == "Fit Inside (Pad)" else max(width / src_w, height / src_h)
        new_w = max(1, int(round(src_w * scale)))
        new_h = max(1, int(round(src_h * scale)))

        if mask:
            resized = F.interpolate(tensor_nchw, size=(new_h, new_w), mode=interp)
        else:
            resized = F.interpolate(tensor_nchw, size=(new_h, new_w), mode=interp, align_corners=False)

        if mode == "Fit Inside (Pad)":
            out = torch.full((tensor_nchw.shape[0], tensor_nchw.shape[1], height, width), float(pad_value), dtype=resized.dtype, device=resized.device)
            top = max(0, (height - new_h) // 2)
            left = max(0, (width - new_w) // 2)
            out[:, :, top:top + new_h, left:left + new_w] = resized
            return out

        # Fill / Crop
        top = max(0, (new_h - height) // 2)
        left = max(0, (new_w - width) // 2)
        return resized[:, :, top:top + height, left:left + width]

    def _prepare_processed(self, image_tensor: torch.Tensor, mask: torch.Tensor, output_width: int, output_height: int, resize_mode: str) -> Tuple[torch.Tensor, torch.Tensor]:
        # IMAGE from the native loader is NHWC RGB, with transparency supplied as
        # an inverted alpha MASK: 0 = opaque, 1 = transparent.
        image_nchw = image_tensor.movedim(-1, 1)
        source_h, source_w = image_tensor.shape[1:3]

        if mask.dim() == 2:
            mask_bchw = mask.unsqueeze(0).unsqueeze(0)
        elif mask.dim() == 3:
            mask_bchw = mask.unsqueeze(1)
        else:
            mask_bchw = mask

        # ComfyUI's native LoadImage provides a 64x64 zero mask for RGB images
        # without alpha. Do not mistake that placeholder for source-size alpha.
        source_has_alpha = (
            mask_bchw.shape[-2:] == (source_h, source_w)
            and mask_bchw.shape[0] == image_nchw.shape[0]
        )

        if not source_has_alpha:
            processed_nchw = self._resize_nchw(
                image_nchw, output_width, output_height, resize_mode, pad_value=0.0
            )
            processed_mask = torch.zeros(
                (image_nchw.shape[0], output_height, output_width),
                device=image_nchw.device, dtype=image_nchw.dtype,
            )
            return processed_nchw.movedim(1, -1), processed_mask

        alpha = (1.0 - mask_bchw.to(dtype=image_nchw.dtype, device=image_nchw.device)).clamp(0, 1)
        # Correct transparent-edge colours with premultiplied-alpha interpolation.
        # Resize the alpha and premultiplied colour identically, then unpremultiply.
        premultiplied = image_nchw * alpha
        resized_premultiplied = self._resize_nchw(
            premultiplied, output_width, output_height, resize_mode, pad_value=0.0
        )
        resized_alpha = self._resize_nchw(
            alpha, output_width, output_height, resize_mode, pad_value=0.0
        ).clamp(0.0, 1.0)

        # Invisible pixels have no meaningful RGB; choose white so previews of
        # transparent PNGs remain legible. The separate mask retains transparency.
        safe_alpha = resized_alpha.clamp_min(1e-6)
        straight_colour = (resized_premultiplied / safe_alpha).clamp(0.0, 1.0)
        processed_nchw = torch.where(resized_alpha > 1e-6, straight_colour, torch.ones_like(straight_colour))
        processed_mask = (1.0 - resized_alpha).squeeze(1)

        return processed_nchw.movedim(1, -1), processed_mask

    def load_and_prepare(
        self,
        image,
        resolution_mode,
        resolution_preset,
        alignment,
        resize_mode,
        custom_width,
        custom_height,
        vae=None,
    ):
        if not image or image == "None":
            raise ValueError("Select an image before running Advanced Image Loader.")
        image_tensor, mask = comfy_nodes.LoadImage().load_image(image)
        source_height = int(image_tensor.shape[1])
        source_width = int(image_tensor.shape[2])

        if resolution_mode == "Custom":
            width, height = custom_width, custom_height
        elif resolution_mode == "Preset":
            scale = self.PRESET_SCALES[resolution_preset]
            width, height = source_width * scale, source_height * scale
        else:
            width, height = source_width, source_height

        output_width = self.snap_to_alignment(width, alignment)
        output_height = self.snap_to_alignment(height, alignment)
        processed_image, processed_mask = self._prepare_processed(image_tensor, mask, output_width, output_height, resize_mode)

        # Do not require a VAE for image-only workflows. An unconnected LATENT
        # output is None (not a fabricated zero latent); downstream latent
        # consumers still require a VAE to be connected here.
        latent = None
        if vae is not None:
            encoded = vae.encode(processed_image[:, :, :, :3])
            latent = {"samples": encoded}

        source_ratio = self.aspect_ratio_text(source_width, source_height)
        output_ratio = self.aspect_ratio_text(output_width, output_height)
        ratio_status = self.aspect_status_text(source_width, source_height, output_width, output_height, alignment)

        if resolution_mode == "Preset":
            mode_description = f"Preset: {resolution_preset}"
        elif resolution_mode == "Custom":
            mode_description = "Custom"
        else:
            mode_description = "Match Source"

        preview = (
            f"ADVANCED IMAGE LOADER v1.0.1\n"
            f"Source image: {source_width} x {source_height}\n"
            f"Original aspect ratio: {source_ratio} (width/height: {source_width / source_height:.4f})\n"
            f"Resolution mode: {mode_description}\n"
            f"Alignment: {alignment}\n"
            f"Resize mode: {resize_mode}\n"
            f"Output image: {output_width} x {output_height}\n"
            f"Output aspect ratio: {output_ratio} (width/height: {output_width / output_height:.4f})\n"
            f"Aspect status: {ratio_status}\n"
            f"Pixel count: {output_width * output_height:,}\n"
            + ("Latent created from processed image using the connected VAE."
             if vae is not None else "Latent unavailable: connect a VAE to enable it.")
        )

        return (
            image_tensor,
            processed_image,
            processed_mask,
            latent,
            output_width,
            output_height,
            source_width,
            source_height,
            preview,
        )


NODE_CLASS_MAPPINGS = {"AdvancedImageLoader": AdvancedImageLoader}
NODE_DISPLAY_NAME_MAPPINGS = {"AdvancedImageLoader": "Advanced Image Loader"}
