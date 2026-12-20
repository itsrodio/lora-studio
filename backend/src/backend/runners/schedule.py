"""Shared checkpoint & preview schedule calculations across all training engines."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from backend.runners.schemas import TrainingConfig


@dataclass(frozen=True)
class CheckpointSchedule:
    save_every: int
    sample_every: int
    max_step_saves_to_keep: int
    planned_steps: list[int]


def resolve_checkpoint_schedule(config: TrainingConfig) -> CheckpointSchedule:
    """Compute effective save/sample intervals and retention so no checkpoint is pruned."""
    total_steps = max(1, int(config.steps))
    count = config.checkpoint_count

    if count is not None and count >= 1:
        if count == 1:
            save_every = total_steps
            planned_steps = [total_steps]
            max_step_saves_to_keep = 2
        else:
            save_every = max(10, round(total_steps / count))
            planned_steps = [s for s in range(save_every, total_steps, save_every)]
            if not planned_steps or planned_steps[-1] != total_steps:
                planned_steps.append(total_steps)
            max_step_saves_to_keep = max(2, min(50, max(len(planned_steps) + 1, count + 1)))
        sample_every = save_every
        return CheckpointSchedule(
            save_every=save_every,
            sample_every=sample_every,
            max_step_saves_to_keep=max_step_saves_to_keep,
            planned_steps=planned_steps,
        )

    save_every = max(10, int(config.save_every))
    sample_every = max(10, int(config.sample_every))
    planned_steps = [s for s in range(save_every, total_steps, save_every)]
    if not planned_steps or planned_steps[-1] != total_steps:
        planned_steps.append(total_steps)
    expected_saves = math.ceil(total_steps / save_every)
    max_step_saves_to_keep = max(4, min(50, expected_saves + 1))
    return CheckpointSchedule(
        save_every=save_every,
        sample_every=sample_every,
        max_step_saves_to_keep=max_step_saves_to_keep,
        planned_steps=planned_steps,
    )


__all__ = ["CheckpointSchedule", "resolve_checkpoint_schedule"]
