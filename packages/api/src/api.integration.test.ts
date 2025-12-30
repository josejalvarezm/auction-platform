import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';

describe('API Health Endpoints', () => {
  it('GET / returns API info', async () => {
    const response = await SELF.fetch('http://localhost/');
    expect(response.status).toBe(200);

    const json = await response.json();
    expect(json).toMatchObject({
      name: 'Auction Actors API',
      version: '1.0.0',
      status: 'healthy',
    });
  });

  it('GET /health returns ok status', async () => {
    const response = await SELF.fetch('http://localhost/health');
    expect(response.status).toBe(200);

    const json = (await response.json()) as { status: string; timestamp: string };
    expect(json.status).toBe('ok');
    expect(json.timestamp).toBeDefined();
  });
});

describe('Protected Endpoints', () => {
  it('GET /api/wallet without auth returns 401', async () => {
    const response = await SELF.fetch('http://localhost/api/wallet');
    expect(response.status).toBe(401);
  });

  it('GET /api/wallet with invalid token returns 401', async () => {
    const response = await SELF.fetch('http://localhost/api/wallet', {
      headers: { Authorization: 'Bearer invalid-token' },
    });
    expect(response.status).toBe(401);
  });
});

describe('CORS Headers', () => {
  it('OPTIONS request returns CORS headers', async () => {
    const response = await SELF.fetch('http://localhost/', {
      method: 'OPTIONS',
    });
    
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Methods')).toBeDefined();
  });
});
