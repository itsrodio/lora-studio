"""Standalone worker executed inside ai-toolkit's venv to compare checkpoints once."""

from __future__ import annotations

import contextlib
import gc
import json
import shutil
import sys
from pathlib import Path
from typing import Any

EVENT_PREFIX = "__LORA_COMPARE_EVENT__:"
MEDIA_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".mp4", ".webm", ".gif"}


def emit(payload: dict[str, Any]) -> None:
    print(f"{EVENT_PREFIX}{json.dumps(payload, ensure_ascii=False)}", flush=True)


def find_produced_media(item_dir: Path) -> Path | None:
    candidates = [p for p in item_dir.rglob("*") if p.is_file() and p.suffix.lower() in MEDIA_EXTS]
    if not candidates:
        return None
    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[0]


def load_process_config(yaml_path: Path) -> dict[str, Any]:
    import yaml

    raw = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    return raw["config"]["process"][0]


def main() -> int:
    if len(sys.argv) < 2:
        emit({"type": "fatal", "error": "Missing request JSON path argument."})
        return 2

    req_path = Path(sys.argv[1])
    req = json.loads(req_path.read_text(encoding="utf-8"))
    toolkit_dir = Path(req["ai_toolkit_dir"]).resolve()
    if str(toolkit_dir) not in sys.path:
        sys.path.insert(0, str(toolkit_dir))

    run_dir = Path(req["run_dir"]).resolve()
    run_dir.mkdir(parents=True, exist_ok=True)
    yaml_path = Path(req["config_yaml_path"]).resolve()
    is_video = bool(req.get("is_video", False))
    items: list[dict[str, Any]] = list(req.get("items", []))

    import torch
    from toolkit.config_modules import GenerateImageConfig, ModelConfig, NetworkConfig
    from toolkit.lora_special import LoRASpecialNetwork
    from toolkit.lycoris_special import LycorisSpecialNetwork
    from toolkit.sampler import get_sampler
    from toolkit.train_tools import get_torch_dtype
    from toolkit.util.get_model import get_model_class

    proc_cfg = load_process_config(yaml_path)
    model_dict = dict(proc_cfg.get("model") or {})
    train_dict = dict(proc_cfg.get("train") or {})
    sample_dict = dict(proc_cfg.get("sample") or {})
    network_dict = dict(proc_cfg.get("network") or {})
    device = str(proc_cfg.get("device") or "cuda:0")
    dtype_str = str(train_dict.get("dtype") or "bf16")
    torch_dtype = get_torch_dtype(dtype_str)

    model_config = ModelConfig(**model_dict)
    network_config = NetworkConfig(**network_dict) if network_dict else None

    ModelClass = get_model_class(model_config)
    if hasattr(ModelClass, "get_train_scheduler"):
        noise_scheduler = ModelClass.get_train_scheduler()
    else:
        arch = "sd"
        if getattr(model_config, "is_pixart", False):
            arch = "pixart"
        elif getattr(model_config, "is_flux", False):
            arch = "flux"
        elif getattr(model_config, "is_lumina2", False):
            arch = "lumina2"
        noise_scheduler = get_sampler(
            str(train_dict.get("noise_scheduler") or "ddpm"),
            {"prediction_type": "v_prediction" if model_config.is_v_pred else "epsilon"},
            arch=arch,
        )

    emit({"type": "status", "message": "Loading base model for checkpoint comparison..."})
    sd = ModelClass(
        device=device,
        model_config=model_config,
        dtype=dtype_str,
        noise_scheduler=noise_scheduler,
    )

    network = None
    try:
        with torch.no_grad():
            sd.load_model()
            if hasattr(sd, "pipeline") and sd.pipeline is not None:
                with contextlib.suppress(Exception):
                    sd.pipeline.to(device, torch_dtype)

            if network_config is not None:
                network_kwargs = dict(getattr(network_config, "network_kwargs", {}) or {})
                net_type = str(network_config.type).lower()
                NetworkClass = (
                    LycorisSpecialNetwork
                    if net_type in ("locon", "lycoris")
                    else LoRASpecialNetwork
                )
                if hasattr(sd, "target_lora_modules"):
                    network_kwargs["target_lin_modules"] = sd.target_lora_modules

                unet = sd.get_model_to_train()
                text_encoder = getattr(sd, "text_encoder", None)
                network = NetworkClass(
                    text_encoder=text_encoder,
                    unet=unet,
                    lora_dim=network_config.linear,
                    multiplier=1.0,
                    alpha=network_config.linear_alpha,
                    train_unet=True,
                    train_text_encoder=False,
                    conv_lora_dim=network_config.conv,
                    conv_alpha=network_config.conv_alpha,
                    is_sdxl=model_config.is_xl or model_config.is_ssd,
                    is_v2=model_config.is_v2,
                    is_v3=model_config.is_v3,
                    is_pixart=model_config.is_pixart,
                    is_auraflow=model_config.is_auraflow,
                    is_flux=model_config.is_flux,
                    is_lumina2=model_config.is_lumina2,
                    is_ssd=model_config.is_ssd,
                    is_vega=model_config.is_vega,
                    dropout=0.0,
                    use_text_encoder_1=model_config.use_text_encoder_1,
                    use_text_encoder_2=model_config.use_text_encoder_2,
                    network_config=network_config,
                    network_type=network_config.type,
                    transformer_only=network_config.transformer_only,
                    is_transformer=sd.is_transformer,
                    base_model=sd,
                    **network_kwargs,
                )
                network.force_to(torch.device(device), dtype=torch.float32)
                sd.network = network
                network._update_torch_multiplier()
                network.apply_to(text_encoder, unet, False, True)
                model_is_prequantized = (
                    any(getattr(m, "is_ostris_quantized", False) for m in unet.modules())
                    if unet is not None
                    else False
                )
                if model_config.quantize or model_config.layer_offloading or model_is_prequantized:
                    network.can_merge_in = False
                network.eval()

            sampler = str(req.get("sampler") or sample_dict.get("sampler") or "euler_a")
            width = int(req.get("width") or sample_dict.get("width") or 512)
            height = int(req.get("height") or sample_dict.get("height") or 512)
            sample_steps = int(req.get("sample_steps") or sample_dict.get("sample_steps") or 20)
            guidance_scale = float(
                req.get("guidance_scale")
                if req.get("guidance_scale") is not None
                else sample_dict.get("guidance_scale", 7.0)
            )
            num_frames = int(req.get("num_frames") or sample_dict.get("num_frames") or 41)
            fps = int(req.get("fps") or sample_dict.get("fps") or 16)
            neg_prompt = str(sample_dict.get("neg") or "")

            current_ckpt: str | None = "__UNSET__"
            for item in items:
                item_id = str(item["id"])
                is_base = bool(item.get("is_base", False))
                ckpt_path = item.get("checkpoint_path")
                target_key = "__BASE__" if is_base else str(ckpt_path or "")

                emit({"type": "item_start", "item_id": item_id})
                try:
                    if network is not None and target_key != current_ckpt:
                        if is_base:
                            network.is_active = False
                            if hasattr(network, "set_multiplier"):
                                network.set_multiplier(0.0)
                        else:
                            if not ckpt_path or not Path(ckpt_path).is_file():
                                raise FileNotFoundError(f"Checkpoint not found: {ckpt_path}")
                            network.load_weights(str(ckpt_path))
                            network.is_active = True
                            if hasattr(network, "set_multiplier"):
                                network.set_multiplier(1.0)
                            network.eval()
                        current_ckpt = target_key

                    item_dir = run_dir / f"_tmp_{item_id}"
                    item_dir.mkdir(parents=True, exist_ok=True)
                    ext = "mp4" if is_video else "png"
                    gen_kwargs: dict[str, Any] = {
                        "prompt": str(item["prompt"]).replace("--", "").strip(),
                        "width": width,
                        "height": height,
                        "negative_prompt": neg_prompt,
                        "seed": int(item["seed"]),
                        "guidance_scale": guidance_scale,
                        "num_inference_steps": sample_steps,
                        "network_multiplier": 0.0 if is_base else 1.0,
                        "output_path": str(item_dir / f"{item_id}.{ext}"),
                        "output_ext": ext,
                    }
                    if is_video:
                        gen_kwargs["num_frames"] = num_frames
                        gen_kwargs["fps"] = fps

                    gen_cfg = GenerateImageConfig(**gen_kwargs)
                    sd.generate_images([gen_cfg], sampler=sampler)

                    produced = find_produced_media(item_dir)
                    if produced is None:
                        raise RuntimeError("ai-toolkit finished generation without writing media.")
                    final_ext = produced.suffix.lower() or (".mp4" if is_video else ".png")
                    final_name = f"{item_id}{final_ext}"
                    final_path = run_dir / final_name
                    shutil.move(str(produced), str(final_path))
                    shutil.rmtree(item_dir, ignore_errors=True)

                    media_type = "video" if final_ext in {".mp4", ".webm"} else "image"
                    emit(
                        {
                            "type": "item_done",
                            "item_id": item_id,
                            "filename": final_name,
                            "media_type": media_type,
                        }
                    )
                except Exception as exc:
                    emit({"type": "item_error", "item_id": item_id, "error": str(exc)[:400]})
                finally:
                    if torch.cuda.is_available():
                        torch.cuda.empty_cache()

        emit({"type": "done"})
        return 0
    except Exception as exc:
        emit({"type": "fatal", "error": str(exc)[:600]})
        return 1
    finally:
        del network
        del sd
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()


if __name__ == "__main__":
    raise SystemExit(main())
