"""ADK entry point. `adk web agent` and `adk run agent/network_audit` find root_agent here.

Track 1's root agent can import `network_audit_workflow` and add it as a sub-agent or a node.
"""
from .workflow import build_workflow

network_audit_workflow = build_workflow()
root_agent = network_audit_workflow
