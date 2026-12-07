"""Upload the eval contracts through the gateway (the real UC-05/UC-06 path) into a test workspace.

    python -m eval.ingest_contracts [--gateway http://127.0.0.1:5000]

Creates a @test.counselflow.local account (CLAUDE.md §7), uploads each PDF with the presigned PUT,
completes it, and waits for Ready. Writes eval/out/state.json. Remove everything afterwards with
`npm run cleanup:test-data -- --confirm`.
"""

import argparse
import secrets
import time
from pathlib import Path
from typing import Any

import httpx

from eval.common import CONTRACTS_DIR, OUT_DIR, load_contracts, write_json

WEB_ORIGIN = "http://localhost:3000"
READY_TIMEOUT_SECONDS = 900
# Five documents polled every 10 s stays well inside the gateway's 100 requests per 15 minutes.
POLL_SECONDS = 10.0


def ingest(gateway: str) -> dict[str, Any]:
    email = f"eval-{int(time.time())}@test.counselflow.local"
    password = secrets.token_urlsafe(24)
    headers = {"Origin": WEB_ORIGIN}
    with httpx.Client(base_url=f"{gateway}/api/v1", headers=headers, timeout=60) as api:
        api.post(
            "/auth/register",
            json={
                "fullName": "Eval Runner",
                "email": email,
                "password": password,
                "firmName": "Eval",
            },
        ).raise_for_status()
        login = api.post("/auth/login", json={"email": email, "password": password})
        login.raise_for_status()
        token = login.json()["accessToken"]
        workspace_id = login.json()["user"]["workspaceId"]
        auth = {"Authorization": f"Bearer {token}"}
        documents: dict[str, str] = {}
        for contract in load_contracts():
            data = (CONTRACTS_DIR / contract.file).read_bytes()
            created = api.post(
                "/documents/uploads",
                headers=auth,
                json={
                    "filename": contract.file,
                    "contentType": "application/pdf",
                    "sizeBytes": len(data),
                },
            )
            created.raise_for_status()
            upload = created.json()["upload"]
            httpx.put(
                upload["url"], content=data, headers=upload["headers"], timeout=300
            ).raise_for_status()
            document_id = created.json()["document"]["id"]
            api.post(f"/documents/{document_id}/complete", headers=auth).raise_for_status()
            documents[contract.id] = document_id
            print(f"{contract.id}: uploaded {len(data)} bytes as {document_id}")
        # Saved before waiting, so an interrupted run can still be evaluated and cleaned up.
        state = {"email": email, "workspaceId": workspace_id, "documents": documents}
        write_json(OUT_DIR / "state.json", state)
        started = time.monotonic()
        pending = dict(documents)
        while pending:
            if time.monotonic() - started > READY_TIMEOUT_SECONDS:
                raise TimeoutError(f"not ready: {sorted(pending)}")
            for contract_id, document_id in list(pending.items()):
                response = api.get(f"/documents/{document_id}", headers=auth)
                if response.status_code == httpx.codes.UNAUTHORIZED:
                    login = api.post("/auth/login", json={"email": email, "password": password})
                    auth = {"Authorization": f"Bearer {login.json()['accessToken']}"}
                    continue
                if response.status_code != httpx.codes.OK:
                    # e.g. the gateway's rate limit; keep waiting rather than abandoning the run.
                    print(f"{contract_id}: status check returned {response.status_code}")
                    continue
                doc = response.json()["document"]
                if doc["status"] == "ready":
                    print(
                        f"{contract_id}: Ready, {doc['pageCount']} pages, "
                        f"{doc['chunkCount']} chunks"
                    )
                    del pending[contract_id]
                elif doc["status"] == "failed":
                    raise RuntimeError(f"{contract_id} failed: {doc['failureReason']}")
            time.sleep(POLL_SECONDS)
    return state


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--gateway", default="http://127.0.0.1:5000")
    args = parser.parse_args()
    state = ingest(args.gateway)
    print(f"workspace {state['workspaceId']} -> {Path(OUT_DIR / 'state.json')}")


if __name__ == "__main__":
    main()
