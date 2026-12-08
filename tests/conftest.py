import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.setdefault("AUDIT_BACKEND", "local")
os.environ.setdefault("AUDIT_LLM_MODE", "offline")
if "AUDIT_DATA_DIR" not in os.environ and not (ROOT / "data").exists():
    os.environ["AUDIT_DATA_DIR"] = "/mnt/project-files/early-intervention-triage/data"
