import { MelipayamakProvider, parsePatterns } from './melipayamak.provider';

const creds = (patterns = 'purchase_paid=111\nwallet_withdrawal_rejected = 222') => ({
  username: 'user',
  password: 'pass',
  sender: '5000',
  otpBodyId: '999',
  patterns: parsePatterns(patterns),
});

function mockFetch(body: unknown) {
  const fn = jest.fn().mockResolvedValue({ ok: true, json: async () => body });
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

const sentForm = (fn: jest.Mock) => new URLSearchParams(fn.mock.calls[0][1].body);

describe('MelipayamakProvider', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('parses name=code lines and skips malformed ones', () => {
    const map = parsePatterns(' a=1 \n\nbad line\nb = 22\r\nc=x');
    expect([...map]).toEqual([['a', '1'], ['b', '22']]);
  });

  it('sends the non-empty tokens in slot order as the pattern arguments', async () => {
    const fn = mockFetch({ Value: '1234567890123456', RetStatus: 1 });
    const result = await new MelipayamakProvider(creds()).sendTemplate(
      '09120000000',
      'wallet_withdrawal_rejected',
      { token20: 'دلیل رد', token: '۵۰۰۰' },
    );
    expect(result).toEqual({ ok: true, providerMessageId: '1234567890123456' });
    expect(fn.mock.calls[0][0]).toMatch(/\/BaseServiceNumber$/);
    const form = sentForm(fn);
    expect(form.get('bodyId')).toBe('222');
    expect(form.get('text')).toBe('۵۰۰۰;دلیل رد');
    expect(form.get('to')).toBe('09120000000');
  });

  it('uses a numeric template as the pattern code (login code)', async () => {
    const fn = mockFetch({ Value: '1234567890123456', RetStatus: 1 });
    await new MelipayamakProvider(creds()).sendTemplate('0912', '999', { token: '12345' });
    expect(sentForm(fn).get('bodyId')).toBe('999');
  });

  it('fails without a request when the template has no pattern code', async () => {
    const fn = mockFetch({});
    const result = await new MelipayamakProvider(creds()).sendTemplate('0912', 'shipped', {});
    expect(result.ok).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it('reports a documented error code instead of treating it as a recId', async () => {
    mockFetch({ Value: '-4', RetStatus: 1 });
    const result = await new MelipayamakProvider(creds()).sendTemplate('0912', 'purchase_paid', { token: 'x' });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('-4');
  });

  it('simulates while the username or password is missing', async () => {
    const fn = mockFetch({});
    const result = await new MelipayamakProvider({ ...creds(), password: '' }).sendText('0912', 'hi');
    expect(result.simulated).toBe(true);
    expect(fn).not.toHaveBeenCalled();
  });
});
