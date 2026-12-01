"""数据目录切换请求模型。"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, field_validator


class SelectDataDirectoryRequest(BaseModel):
    """浏览器提交的服务器端标注数据目录。"""

    model_config = ConfigDict(extra="forbid")

    path: str = Field(min_length=1, max_length=4096)
    directory_generation: int = Field(ge=0)

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("path 不能为空。")
        if any(ord(character) < 32 for character in value):
            raise ValueError("path 包含非法控制字符。")
        return value
