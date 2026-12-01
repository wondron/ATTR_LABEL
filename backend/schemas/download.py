"""图像下载请求模型。"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from backend.core.constants import MAX_DOWNLOAD_IMAGES


class DownloadImagesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_ids: list[str] = Field(min_length=1, max_length=MAX_DOWNLOAD_IMAGES)
