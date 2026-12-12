import json

import httpx
import pytest

from app.main import app


@pytest.mark.asyncio
async def test_health_and_capabilities():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
        assert (await client.get('/healthz')).json()['status'] == 'ok'
        data = (await client.get('/api/capabilities')).json()
        assert 'python' in data['languages']
        assert data['corpus']['available'] is False


@pytest.mark.asyncio
async def test_preview_csv():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
        response = await client.post('/api/tests/preview', files={'file': ('cases.csv', b'input,output\n"2 3","5"\n', 'text/csv')})
        assert response.status_code == 200
        assert response.json()['accepted_rows'] == 1


@pytest.mark.asyncio
async def test_stream_requires_consent():
    metadata = {'title': 'Adder', 'statement': 'Given two integers, output their sum. Define all input and output clearly.', 'consent_external_processing': False}
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
        response = await client.post('/api/reviews/stream', data={'metadata': json.dumps(metadata)}, files={'file': ('cases.csv', b'input,output\n"2 3","5"\n', 'text/csv')})
        assert response.status_code == 422
