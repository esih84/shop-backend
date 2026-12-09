import { smsCampaignTag, tagStorefrontLinks } from './sms-links';

describe('tagStorefrontLinks', () => {
  const tag = 'sms-1a2b3c4d';

  it('tags links to the storefront', () => {
    expect(tagStorefrontLinks('تخفیف: https://petmeal.ir/product/x', 'petmeal.ir', tag)).toBe(
      'تخفیف: https://petmeal.ir/product/x?utm_source=sms&utm_campaign=sms-1a2b3c4d',
    );
  });

  it('tags a bare domain and keeps trailing punctuation outside the link', () => {
    expect(tagStorefrontLinks('سر بزنید petmeal.ir.', 'petmeal.ir', tag)).toBe(
      'سر بزنید petmeal.ir/?utm_source=sms&utm_campaign=sms-1a2b3c4d.',
    );
  });

  it('keeps an existing query string', () => {
    expect(
      tagStorefrontLinks('https://www.petmeal.ir/products?categorySlug=cat', 'petmeal.ir', tag),
    ).toBe(
      'https://www.petmeal.ir/products?categorySlug=cat&utm_source=sms&utm_campaign=sms-1a2b3c4d',
    );
  });

  it('leaves other sites, tagged links, short links and payment links alone', () => {
    const body =
      'https://torob.com/x https://petmeal.ir/?utm_source=ig https://petmeal.ir/l/abcde https://petmeal.ir/p/tok';
    expect(tagStorefrontLinks(body, 'petmeal.ir', tag)).toBe(body);
  });

  it('leaves email addresses alone', () => {
    expect(tagStorefrontLinks('info@petmeal.ir', 'petmeal.ir', tag)).toBe('info@petmeal.ir');
  });

  it('does nothing without a storefront host', () => {
    expect(tagStorefrontLinks('https://petmeal.ir', null, tag)).toBe('https://petmeal.ir');
  });

  it('builds a short tag from the campaign id', () => {
    expect(smsCampaignTag('1a2b3c4d-5e6f-7a8b-9c0d-112233445566')).toBe('sms-1a2b3c4d');
  });
});
