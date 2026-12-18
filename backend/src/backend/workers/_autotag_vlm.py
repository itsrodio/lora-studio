"""VLM inference backends (Florence-2, Qwen2.5-VL, JoyCaption) for autotag_worker."""

from __future__ import annotations

from typing import Any

from PIL import Image

try:
    from backend.workers._autotag_utils import (
        _build_vlm_prompt,
        _format_caption,
        _load_item_image,
    )
    from backend.workers._common import (
        best_4bit_compute_dtype,
        emit,
        from_pretrained_cached,
        patch_florence2_transformers_compat,
        select_torch_device,
        tie_florence2_weights,
        transformers_dtype_kwarg,
    )
except ImportError:
    from _autotag_utils import (  # type: ignore[no-redef]
        _build_vlm_prompt,
        _format_caption,
        _load_item_image,
    )
    from _common import (  # type: ignore[no-redef]
        best_4bit_compute_dtype,
        emit,
        from_pretrained_cached,
        patch_florence2_transformers_compat,
        select_torch_device,
        tie_florence2_weights,
        transformers_dtype_kwarg,
    )


def _run_florence2(items: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    import torch  # type: ignore[import-not-found]
    import transformers  # type: ignore[import-not-found]
    from transformers import AutoModelForCausalLM, AutoProcessor  # type: ignore[import-not-found]

    patch_florence2_transformers_compat()

    model_id = cfg.get("hf_model_id") or "microsoft/Florence-2-base"
    device = select_torch_device(torch)
    dtype = (
        torch.bfloat16
        if device != "cpu" and cfg.get("quantization") == "bf16"
        else (torch.float16 if device != "cpu" else torch.float32)
    )

    offline_first = bool(cfg.get("offline_first", True))
    emit({"type": "status", "message": f"Loading {model_id} on {device}..."})
    processor = from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
        trust_remote_code=True,
    )
    dtype_kw = transformers_dtype_kwarg(transformers)
    model = from_pretrained_cached(
        AutoModelForCausalLM,
        model_id,
        offline_first=offline_first,
        label="weights",
        **{dtype_kw: dtype},
        attn_implementation="eager",
        trust_remote_code=True,
    )
    tie_florence2_weights(model)
    model = model.to(device)
    model.eval()

    task = "<CAPTION>" if cfg.get("prompt_style") == "concise" else "<MORE_DETAILED_CAPTION>"
    total = len(items)
    emit({"type": "status", "message": f"Model loaded on {device}. Captioning 1/{total}..."})
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning image {idx}/{total}..."})
        image = _load_item_image(item)
        orig_size = image.size
        work = image.resize((768, 768), Image.Resampling.BICUBIC)
        inputs = processor(text=task, images=work, return_tensors="pt").to(device, dtype)
        with torch.inference_mode():
            generated_ids = model.generate(
                input_ids=inputs["input_ids"],
                pixel_values=inputs["pixel_values"],
                max_new_tokens=256,
                num_beams=3,
            )
        decoded = processor.batch_decode(generated_ids, skip_special_tokens=False)[0]
        parsed = processor.post_process_generation(decoded, task=task, image_size=orig_size)
        raw_caption = parsed.get(task, decoded) if isinstance(parsed, dict) else str(parsed)
        caption = _format_caption(
            str(raw_caption), cfg.get("trigger_word"), cfg.get("strip_phrases")
        )
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )


def _run_qwen25vl(
    items: list[dict[str, Any]],
    cfg: dict[str, Any],
    default_model_id: str = "Qwen/Qwen2.5-VL-7B-Instruct",
) -> None:
    import torch  # type: ignore[import-not-found]
    import transformers  # type: ignore[import-not-found]
    from transformers import (  # type: ignore[import-not-found]
        AutoProcessor,
        BitsAndBytesConfig,
        Qwen2_5_VLForConditionalGeneration,
    )

    model_id = cfg.get("hf_model_id") or default_model_id
    quant = cfg.get("quantization", "4bit")
    device = select_torch_device(torch)
    emit({"type": "status", "message": f"Loading {model_id} ({quant})..."})

    dtype_kw = transformers_dtype_kwarg(transformers)
    kwargs: dict[str, Any] = {}
    if quant == "4bit":
        kwargs["device_map"] = "auto"
        kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_compute_dtype=best_4bit_compute_dtype(torch),
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
        )
    else:
        if device != "mps":
            kwargs["device_map"] = "auto"
        if quant == "bf16":
            kwargs[dtype_kw] = torch.bfloat16
        elif quant == "fp16":
            kwargs[dtype_kw] = torch.float16

    offline_first = bool(cfg.get("offline_first", True))
    processor = from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
        max_pixels=768 * 768,
    )
    model = from_pretrained_cached(
        Qwen2_5_VLForConditionalGeneration,
        model_id,
        offline_first=offline_first,
        label="weights",
        **kwargs,
    )
    if device == "mps" and quant != "4bit":
        model = model.to(device)
    model.eval()

    style = cfg.get("prompt_style", "detailed")
    if style == "booru_tags":
        default_prompt = "List 12 to 20 concise comma-separated descriptive tags for this photo."
    elif style == "concise":
        default_prompt = "Write a single concise sentence describing this photo for LoRA training."
    else:
        default_prompt = (
            "Write a detailed, objective caption of this photo covering subject, pose, clothing, "
            "background, lighting, and camera framing for LoRA training."
        )
    prompt = _build_vlm_prompt(cfg, default_prompt)

    total = len(items)
    emit({"type": "status", "message": f"Model loaded on {model.device}. Captioning 1/{total}..."})
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning image {idx}/{total}..."})
        image = _load_item_image(item)
        image.thumbnail((768, 768), Image.Resampling.LANCZOS)
        messages = [
            {
                "role": "user",
                "content": [
                    {"type": "image", "image": image},
                    {"type": "text", "text": prompt},
                ],
            }
        ]
        text = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        inputs = processor(text=[text], images=[image], padding=True, return_tensors="pt").to(
            model.device
        )
        with torch.inference_mode():
            out_ids = model.generate(**inputs, max_new_tokens=160)
        trimmed = out_ids[:, inputs.input_ids.shape[1] :]
        raw_caption = processor.batch_decode(trimmed, skip_special_tokens=True)[0]
        caption = _format_caption(raw_caption, cfg.get("trigger_word"), cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )


def _run_joycaption(
    items: list[dict[str, Any]],
    cfg: dict[str, Any],
    default_model_id: str = "fancyfeast/llama-joycaption-alpha-two-hf-llava",
) -> None:
    import torch  # type: ignore[import-not-found]
    import transformers  # type: ignore[import-not-found]
    from transformers import (  # type: ignore[import-not-found]
        AutoProcessor,
        BitsAndBytesConfig,
        LlavaForConditionalGeneration,
    )

    model_id = cfg.get("hf_model_id") or default_model_id
    quant = cfg.get("quantization", "4bit")
    device = select_torch_device(torch)
    emit({"type": "status", "message": f"Loading {model_id} ({quant})..."})

    dtype_kw = transformers_dtype_kwarg(transformers)
    compute_dtype = best_4bit_compute_dtype(torch)
    kwargs: dict[str, Any] = {}
    if quant == "4bit":
        kwargs["device_map"] = "auto"
        kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_compute_dtype=compute_dtype,
            bnb_4bit_quant_type="nf4",
        )
    else:
        if device != "mps":
            kwargs["device_map"] = "auto"
        if quant == "bf16":
            kwargs[dtype_kw] = torch.bfloat16
        elif quant == "fp16":
            kwargs[dtype_kw] = torch.float16

    offline_first = bool(cfg.get("offline_first", True))
    processor = from_pretrained_cached(
        AutoProcessor,
        model_id,
        offline_first=offline_first,
        label="processor",
    )
    model = from_pretrained_cached(
        LlavaForConditionalGeneration,
        model_id,
        offline_first=offline_first,
        label="weights",
        **kwargs,
    )
    if device == "mps" and quant != "4bit":
        model = model.to(device)
    model.eval()

    style = cfg.get("prompt_style", "detailed")
    if style == "booru_tags":
        default_prompt = "Write a list of Booru-style tags for this image."
    elif style == "concise":
        default_prompt = (
            "Write a straightforward, concise caption for this image without filler phrases."
        )
    elif "beta-one" in str(model_id).lower():
        default_prompt = "Write a long descriptive caption for this image in a formal tone."
    else:
        default_prompt = "Write a descriptive caption for this image in a formal tone."

    prompt = _build_vlm_prompt(cfg, default_prompt)
    total = len(items)
    emit({"type": "status", "message": f"Model loaded on {model.device}. Captioning 1/{total}..."})
    for idx, item in enumerate(items, start=1):
        emit({"type": "status", "message": f"Captioning image {idx}/{total}..."})
        image = _load_item_image(item)
        convo = [
            {"role": "system", "content": "You are a helpful image captioner."},
            {
                "role": "user",
                "content": [
                    {"type": "image"},
                    {"type": "text", "text": prompt},
                ],
            },
        ]
        try:
            chat_text = processor.apply_chat_template(
                convo, tokenize=False, add_generation_prompt=True
            )
        except Exception:
            fallback_convo = [
                {"role": "system", "content": "You are a helpful image captioner."},
                {"role": "user", "content": f"<image>\n{prompt}"},
            ]
            chat_text = processor.tokenizer.apply_chat_template(
                fallback_convo, tokenize=False, add_generation_prompt=True
            )
        inputs = processor(text=[chat_text], images=[image], return_tensors="pt").to(model.device)
        if "pixel_values" in inputs and hasattr(model, "dtype"):
            inputs["pixel_values"] = inputs["pixel_values"].to(model.dtype)
        with torch.inference_mode():
            out_ids = model.generate(**inputs, max_new_tokens=200, do_sample=False)
        trimmed = out_ids[:, inputs["input_ids"].shape[1] :]
        raw_caption = processor.tokenizer.decode(trimmed[0], skip_special_tokens=True)
        caption = _format_caption(raw_caption, cfg.get("trigger_word"), cfg.get("strip_phrases"))
        emit(
            {
                "type": "item",
                "item_id": item["id"],
                "caption": caption,
                "processed": idx,
                "total": total,
            }
        )
