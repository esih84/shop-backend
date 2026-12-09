import {
  deviceOf,
  isBot,
  normalizeHost,
  resolveChannel,
} from './channel-resolver';

const INTERNAL = ['petmeal.ir', 'zarinpal.com', 'shaparak.ir'];

describe('resolveChannel', () => {
  it('trusts utm_source first', () => {
    expect(resolveChannel({ source: 'Instagram', referrerHost: 'torob.com' })).toBe('instagram');
    expect(resolveChannel({ source: 'sms' })).toBe('sms');
    expect(resolveChannel({ source: 'torob' })).toBe('torob');
  });

  it('sends an unknown utm_source to other_campaign', () => {
    expect(resolveChannel({ source: 'eitaa' })).toBe('other_campaign');
  });

  it('tells paid search from organic search by utm_medium', () => {
    expect(resolveChannel({ source: 'google', medium: 'cpc' })).toBe('google_ads');
    expect(resolveChannel({ source: 'google', medium: 'organic' })).toBe('organic_search');
  });

  it('credits a gclid to google_ads when there is no utm tag', () => {
    expect(resolveChannel({ hasGclid: true, referrerHost: 'www.google.com' })).toBe('google_ads');
  });

  it('classifies referrers', () => {
    expect(resolveChannel({ referrerHost: 'torob.com' })).toBe('torob');
    expect(resolveChannel({ referrerHost: 'www.torob.com' })).toBe('torob');
    expect(resolveChannel({ referrerHost: 'l.instagram.com' })).toBe('instagram');
    expect(resolveChannel({ referrerHost: 't.me' })).toBe('telegram');
    expect(resolveChannel({ referrerHost: 'www.google.co.uk' })).toBe('organic_search');
    expect(resolveChannel({ referrerHost: 'zarebin.ir' })).toBe('organic_search');
    expect(resolveChannel({ referrerHost: 'emalls.ir' })).toBe('referral');
  });

  it('ignores internal hosts and the payment gateway', () => {
    expect(resolveChannel({ referrerHost: 'petmeal.ir' }, INTERNAL)).toBe('direct');
    expect(resolveChannel({ referrerHost: 'www.zarinpal.com' }, INTERNAL)).toBe('direct');
    expect(resolveChannel({ referrerHost: 'bpm.shaparak.ir' }, INTERNAL)).toBe('direct');
  });

  it('uses the Instagram in-app browser hint when nothing else is known', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Instagram 300.0.0';
    expect(resolveChannel({ userAgent: ua })).toBe('instagram');
  });

  it('falls back to direct', () => {
    expect(resolveChannel({})).toBe('direct');
  });
});

describe('helpers', () => {
  it('normalizes hosts', () => {
    expect(normalizeHost('WWW.Torob.com:443')).toBe('torob.com');
    expect(normalizeHost('')).toBeNull();
  });

  it('spots bots', () => {
    expect(isBot('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe(true);
    expect(isBot('Mozilla/5.0 Chrome-Lighthouse')).toBe(true);
    expect(isBot(undefined)).toBe(true);
    expect(isBot('Mozilla/5.0 (Linux; Android 14) Chrome/126 Mobile Safari/537.36')).toBe(false);
  });

  it('detects the device class', () => {
    expect(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0)')).toBe('tablet');
    expect(deviceOf('Mozilla/5.0 (Linux; Android 14) Mobile')).toBe('mobile');
    expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('desktop');
  });
});
