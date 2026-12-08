"""Shared test helpers. Fake test-only keys; never real credentials."""

from app.settings import Settings

TEST_SERVICE_KEY = "test-service-key-0123456789abcdef0123"  # gitleaks:allow


def make_settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "ai_service_api_key": TEST_SERVICE_KEY,
        "pinecone_api_key": "test-pinecone-key",  # gitleaks:allow
        "pinecone_index": "test-index",
        "groq_api_key": "test-groq-key",  # gitleaks:allow
        "groq_model": "test-model",
        # Tests pin the gate so they do not depend on the calibrated default (ADR-005).
        "similarity_threshold": 0.75,
        # Retries without waiting.
        "external_retry_delays_seconds": [0.0, 0.0, 0.0],
        "chat_retry_delays_seconds": [0.0, 0.0],
        "chat_retrieval_retry_delays_seconds": [0.0],
    }
    values.update(overrides)
    # _env_file=None: tests never read services/ai/.env.
    return Settings(_env_file=None, **values)
