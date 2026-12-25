import { describe, expect, it } from 'vitest';
import { guessProductImage, productImage } from '../src/productImage';

const cases: [string, number, string | null, string?][] = [
  ['عصير', 500, 'juices'], ['عصائر', 500, 'juices'], ['عصاير مشكلة', 500, 'juices'], ['عصير راني', 750, 'juices'], ['مانجا', 500, 'juices', 'عصائر'],
  ['عصير طازج', 1500, null],
  ['باربيكان', 750, 'barbican'], ['بربيكان أناناس', 750, 'barbican'], ['Barbican', 500, 'barbican'], ['باربيكان', 500, 'barbican', 'عصائر'],
  ['بوم', 500, 'boom'], ['طاقة بوم', 500, 'boom'],
  ['مي', 350, 'water'], ['ماء', 250, 'water'], ['مياه نافي', 250, 'water'],
  ['شيبس', 500, 'chips-half'], ['شيبس', 250, 'chips-quarter'], ['شيبس أبو النص', 500, 'chips-half'], ['شبس بربع', 250, 'chips-quarter'],
  ['أبو النص', 500, 'chips-half', 'شيبس'], ['شيبس كبير', 1000, null],
  ['شوكولاتة', 250, 'chocolate-quarter'], ['شوكلاته ام ال15', 150, 'chocolate-15'], ['شكولاته', 150, 'chocolate-15'], ['شوكولاته ام الربع', 250, 'chocolate-quarter'],
  ['شوكولاتة', 750, null],
  ['زلفى', 250, 'zolfa'], ['Zolfa', 250, 'zolfa', 'شوكولاتة'], ['حليب بالشوكولاتة', 500, 'baladna'], ['بلدنا', 500, 'baladna'],
  ['نسكافيه', 1250, 'nescafe'], ['قهوة عميد', 500, 'coffee-amid'], ['قهوة', 500, 'coffee-amid'], ['قهوة تالين', 500, 'taleen'],
  ['أرجيلة', 3000, 'argileh'], ['اركيلة تفاحتين', 3000, 'argileh'], ['فحم ارجيلة', 250, null],
  ['بيبسي', 500, null], ['شاي مثلج', 500, null, 'مشروبات ساخنة'],
  ['شاي', 500, 'taleen'], ['كابتشينو', 750, 'taleen'], ['هوت شوكلت', 1000, 'taleen'], ['شوكولاتة ساخنة', 1000, 'taleen'], ['إسبريسو', 1000, 'taleen'], ['زنجبيل', 500, 'taleen', 'مشروبات ساخنة'],
  ['نسكافيه', 1250, 'nescafe', 'مشروبات ساخنة'], ['قهوة', 500, 'coffee-amid', 'مشروبات ساخنة'],
  ['إندومي', 500, null], ['ريد بول', 2000, null], ['اميركانو', 1000, null], ['بوملي', 500, null],
];

describe('product photos', () => {
  it.each(cases)('%s at %i → %s', (name, price, image, category = 'سناكس') => {
    expect(guessProductImage({ name, price, category })).toBe(image);
  });
  it('the owner\'s own pick wins over the name', () => {
    const p = { name: 'بيبسي', price: 500 };
    expect(productImage({ ...p, image: 'boom' })).toBe('boom');
    expect(productImage({ name: 'بوم', price: 500, image: '' })).toBeNull();
    expect(productImage({ name: 'بوم', price: 500, image: null })).toBe('boom');
  });
});
