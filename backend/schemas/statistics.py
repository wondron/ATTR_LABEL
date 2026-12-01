"""统计请求模型。"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict


class StatisticsScopeRequest(BaseModel):
    """按浏览器筛选结果中的图片 ID 汇总已保存标注。"""

    model_config = ConfigDict(extra="forbid")

    image_ids: list[str]
