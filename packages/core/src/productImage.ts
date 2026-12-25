/**
 * Which photo a cafeteria product gets, read from its name — and, for the ones sold by price
 * ("the half-dinar chips"), from its price in minor units. The owner can pick another by hand.
 */
export const PRODUCT_IMAGES = [
  'juices',
  'barbican',
  'boom',
  'water',
  'chips-quarter',
  'chips-half',
  'chocolate-15',
  'chocolate-quarter',
  'zolfa',
  'baladna',
  'nescafe',
  'coffee-amid',
  'taleen',
  'argileh',
] as const;
export type ProductImage = (typeof PRODUCT_IMAGES)[number];

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u064b-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .trim();

const BRANDS: [RegExp, ProductImage][] = [
  [/زو?لف[اي]|zolfa/, 'zolfa'],
  [/بلدنا|baladna|حليب.*شو?كو?لا/, 'baladna'],
  [/با?ربي?كان|barbican/, 'barbican'],
  [/(^| )(ال)?بوم( |$)|\bboom\b/, 'boom'],
  [/[اآ]?ر[جك]يل|شيشه|معسل|argh?il|hookah|shisha/, 'argileh'],
  [/نسكا?في|nescaf/, 'nescafe'],
  [/تالين|taleen/, 'taleen'],
  [/عميد|(^| )(ال)?قهوه|coffee|amid\b/, 'coffee-amid'],
  [/(^| )(ال)?(مي|ميه|ماء|مياه|موي|مويه)( |$)|water|نافي|navy/, 'water'],
  [/(^| )راني( |$)|\brani\b|كناري|canary|كيفا|kiva/, 'juices'],
];

/** Any other hot drink gets the Taleen cups. */
const HOT = /(^| )(ال)?(شاي|سحلب|زهورات|يانسون|بابونج|كرك|موكا|لاتيه)( |$)|كا?بو?تشي?نو|اسبري?سو|هوت|ساخن|سا?خنه|سخن|\b(tea|latte|mocha|hot)\b|cappuccino|espresso/;
const COLD = /ايس|مثلج|بارد|\b(iced?|cold)\b/;

const CHIPS = /شي?بس|chips|ابو (ال)?(نص|ربع)/;
const CHOCOLATE = /ش[يو]?كو?لا|chocolate/;
const JUICE = /عص(ي|اي|ائ)ر|juice/;

/** 150, 250 or 500 — said in the name ("ام الربع", "0.25"), else the price itself. */
function worth(name: string, price: number): number {
  if (/(^| )(ال|ب|بال)?نص(ف|يه)?( |$)|(^|[^\d.])0?\.50?( |$)/.test(name)) return 500;
  if (/(^| )(ال|ب|بال)?ربع|(^|[^\d.])0?\.25/.test(name)) return 250;
  if (/(^|[^\d.])15( |$)|(^|[^\d.])0?\.15/.test(name)) return 150;
  return price;
}

export function guessProductImage(p: { name: string; category?: string; price: number }): ProductImage | null {
  const name = plain(p.name);
  if (/فحم/.test(name)) return null;
  for (const [re, image] of BRANDS) if (re.test(name)) return image;
  if (!COLD.test(name) && (HOT.test(name) || HOT.test(plain(p.category ?? '')))) return 'taleen';
  // "ابو النص" in the chips category is chips, though its name does not say so.
  for (const text of [name, plain(p.category ?? '')]) {
    const w = worth(name, p.price);
    if (CHIPS.test(text)) return w === 500 ? 'chips-half' : w === 250 ? 'chips-quarter' : null;
    if (CHOCOLATE.test(text)) return w === 250 ? 'chocolate-quarter' : w === 150 ? 'chocolate-15' : null;
    if (JUICE.test(text)) return p.price === 500 ? 'juices' : null;
  }
  return null;
}

/** `image` as saved on the product: a photo picked by hand, '' for none, null to go by its name and price. */
export function productImage(p: { name: string; category?: string; price: number; image?: string | null }): ProductImage | null {
  if (p.image == null) return guessProductImage(p);
  return PRODUCT_IMAGES.find((i) => i === p.image) ?? null;
}
