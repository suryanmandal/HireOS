from fastapi.testclient import TestClient

from app.main import app


def test_health_endpoint() -> None:
    client = TestClient(app)
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "hireos-ai-service"
    assert body["primary_llm"] == "gpt-4o-mini"
    assert body["fallback_llm"] == "gemini-2.5-flash"
