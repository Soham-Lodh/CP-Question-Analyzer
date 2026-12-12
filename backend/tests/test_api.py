import json

from fastapi.testclient import TestClient

from app.main import app


def test_health_and_capabilities():
    with TestClient(app) as client:
        assert client.get('/healthz').json()['status'] == 'ok'
        data = client.get('/api/capabilities').json()
        assert 'python' in data['languages']
        assert data['corpus']['available'] is False


def test_preview_csv():
    with TestClient(app) as client:
        response = client.post('/api/tests/preview', files={'file': ('cases.csv', b'input,output\n"2 3","5"\n', 'text/csv')})
        assert response.status_code == 200
        assert response.json()['accepted_rows'] == 1


def test_stream_requires_consent():
    metadata = {'title': 'Adder', 'statement': 'Given two integers, output their sum. Define all input and output clearly.', 'consent_external_processing': False}
    with TestClient(app) as client:
        response = client.post('/api/reviews/stream', data={'metadata': json.dumps(metadata)}, files={'file': ('cases.csv', b'input,output\n"2 3","5"\n', 'text/csv')})
        assert response.status_code == 422
