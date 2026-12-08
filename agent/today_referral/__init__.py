"""ADK package entry point exposing `root_agent` for `adk web` and Cloud Run."""

from . import agent
from .agent import build_root_agent, root_agent

__all__ = ["agent", "build_root_agent", "root_agent"]
