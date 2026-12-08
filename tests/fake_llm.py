"""A scripted stand-in for Gemini so the gemini-mode graph can be tested without an API key."""
from __future__ import annotations

import json
from typing import AsyncGenerator

from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.genai import types


CALLS: list[str] = []


def _text(t: str) -> LlmResponse:
    return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=t)]))


class FakeLlm(BaseLlm):
    model: str = "fake-gemini"


    async def generate_content_async(self, llm_request, stream: bool = False) -> AsyncGenerator[LlmResponse, None]:
        si = str(llm_request.config.system_instruction or "")
        last = llm_request.contents[-1] if llm_request.contents else None
        has_fr = bool(last and any(p.function_response for p in last.parts or []))
        CALLS.append(si[:40])
        if "You plan a Part C network audit" in si and "screening days" in str(llm_request.contents):
            yield _text(json.dumps({"intent": "screening", "question": "Where should screening days go?"}))
        elif "You plan a Part C network audit" in si:
            yield _text(json.dumps({"intent": "precheck", "question": "Would a bilingual evaluator at 016 fix it?",
                                    "proposal_node": "016", "proposal_fix_type": "eval_slots"}))
        elif "You gather network context" in si:
            if not has_fr:
                yield LlmResponse(content=types.Content(role="model", parts=[types.Part(
                    function_call=types.FunctionCall(name="get_agency_rates", args={}))]))
            else:
                yield _text("Agencies run 55 to 58 percent on time. limited_english_rate is all zero, so it is not used.")
        elif "You propose ONE fix" in si:
            if "try 1" in si:
                yield _text(json.dumps({"fix_type": "e_referral", "node_id": "SYN-PROV-NY-012",
                                        "rationale": "Coordinator 012 faxes children into a hub that bounces them."}))
            else:
                yield _text(json.dumps({"fix_type": "eval_slots", "node_id": "016", "rationale": "User proposal."}))
        elif "You write a caregiver action note" in si:
            # Deliberately drops the dates so the workflow's date check must fall back to the template.
            yield _text(json.dumps({"english": "Your child will be evaluated soon. Call the coordinator.",
                                    "spanish": "Su hijo o hija será evaluado pronto. Llame a la coordinación."}))
        else:
            yield _text("Switch coordinator 012 to e-referral: 7 of 7 late children clear the 45-day clock. "
                        "Extra slots at hub 016 clear none. Data are synthetic.")


class HangingContextLlm(FakeLlm):
    """Like FakeLlm, but the context agent never answers (simulates a stuck MCP server)."""

    async def generate_content_async(self, llm_request, stream: bool = False):
        import asyncio
        if "You gather network context" in str(llm_request.config.system_instruction or ""):
            await asyncio.sleep(3600)
        async for r in super().generate_content_async(llm_request, stream):
            yield r
